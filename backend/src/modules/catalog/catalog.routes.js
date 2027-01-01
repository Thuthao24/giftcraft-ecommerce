const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, parseOptionalFiniteNumber, validateSafeUrl, escapeCsvCell, vnDayToSqlUtc } = require('../../utils/sanitize');

const logger = require('../../utils/logger');
const { sendBackInStockEmail } = require('../../utils/mailer');

const router = express.Router();

// FIX-17: storefront numbers only ever count real (non-simulated) orders
const PRODUCT_STATS_COLS = `
  COALESCE(rs.avg_rating, 0) AS avg_rating, COALESCE(rs.review_count, 0) AS review_count, COALESCE(ss.sold_count, 0) AS sold_count
`;
const PRODUCT_STATS_JOIN = `
  LEFT JOIN (
    SELECT r.product_id, ROUND(AVG(r.rating), 1) AS avg_rating, COUNT(*) AS review_count
    FROM reviews r JOIN orders ro ON r.order_id = ro.id
    WHERE r.status = 'VISIBLE' AND ro.is_simulated = 0
    GROUP BY r.product_id
  ) rs ON rs.product_id = p.id
  LEFT JOIN (
    SELECT sold.product_id, SUM(sold.qty) AS sold_count FROM (
      SELECT oi.product_id, oi.quantity AS qty
      FROM order_items oi JOIN orders o ON oi.order_id = o.id
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0
      UNION ALL
      SELECT bi.product_id, bi.quantity * gb.quantity AS qty
      FROM order_gift_box_items bi JOIN order_gift_boxes gb ON bi.order_gift_box_id = gb.id JOIN orders o ON gb.order_id = o.id
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0
      UNION ALL
      SELECT ci.product_id, ci.quantity * oc.quantity AS qty
      FROM order_combo_items ci JOIN order_combos oc ON ci.order_combo_id = oc.id JOIN orders o ON oc.order_id = o.id
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0
    ) sold GROUP BY sold.product_id
  ) ss ON ss.product_id = p.id
`;

// Best-effort: call without awaiting after stock goes 0 -> positive. Unsent alerts stay pending for the next restock.
async function notifyBackInStock(productId) {
  try {
    const [products] = await db.query('SELECT id, name, price, stock, is_active FROM products WHERE id = ?', [productId]);
    if (!products.length || !Number(products[0].is_active) || Number(products[0].stock) < 1) return;
    const [alerts] = await db.query('SELECT id, email FROM stock_alerts WHERE product_id = ? AND notified_at IS NULL LIMIT 200', [productId]);
    for (const alert of alerts) {
      const sent = await sendBackInStockEmail({ to: alert.email, product: products[0] });
      if (sent.delivered || sent.mode === 'test_outbox') {
        await db.query('UPDATE stock_alerts SET notified_at = NOW() WHERE id = ?', [alert.id]);
      }
    }
  } catch (err) {
    logger.warn('Không gửi được thông báo có hàng lại.', { productId, error: err.message });
  }
}

// AUD-04: Public columns NEVER expose internal cost_price, source_ref, or low_stock_threshold!
const PUBLIC_PRODUCT_COLS = `
  p.id, p.sku, p.category_id, p.name, p.description, p.item_type,
  p.price, p.stock, p.dimensions, p.material, p.color, p.weight_g, p.box_suggestion,
  p.capacity_units, p.max_capacity,
  p.recipients, p.occasions, p.hobbies, p.image_url, p.gallery_images_json, p.is_active, p.created_at
`;
const VALID_ITEM_TYPES = new Set(['gift', 'box', 'card', 'wrap']);
const PACKAGING_ITEM_TYPES = new Set(['box', 'card', 'wrap']);

function parseLowStockThreshold(value, fallbackValue) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallbackValue;
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0 || num > 100000) {
    throw new AppError(400, 'Ngưỡng cảnh báo tồn kho thấp (low_stock_threshold) phải là số nguyên >= 0.');
  }
  return num;
}

function normalizeGalleryImagesJson(input) {
  if (input === null || input === '') return null;
  let arr = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    try {
      arr = JSON.parse(trimmed);
    } catch (_) {
      throw new AppError(400, 'gallery_images_json phải là mảng JSON các đường dẫn ảnh hợp lệ.');
    }
  }
  if (!Array.isArray(arr)) {
    throw new AppError(400, 'gallery_images_json phải là danh sách (mảng) đường dẫn ảnh.');
  }
  const cleaned = [];
  for (const url of arr.slice(0, 12)) {
    const safe = validateSafeUrl(url, 'Ảnh thư viện sản phẩm');
    if (safe) cleaned.push(safe);
  }
  return cleaned.length ? JSON.stringify(cleaned) : null;
}

function buildInventoryLogFilter(query = {}) {
  const conds = [];
  const params = [];

  if (query.product_id !== undefined && String(query.product_id).trim() !== '') {
    const pid = parsePositiveInt(query.product_id, 'ID sản phẩm');
    conds.push('il.product_id = ?');
    params.push(pid);
  }
  const direction = String(query.direction || '').trim().toLowerCase();
  if (direction === 'in') {
    conds.push('il.change_qty > 0');
  } else if (direction === 'out') {
    conds.push('il.change_qty < 0');
  } else if (direction !== '') {
    throw new AppError(400, 'Bộ lọc direction chỉ nhận in hoặc out.');
  }
  const fromUtc = vnDayToSqlUtc(query.from);
  const toUtc = vnDayToSqlUtc(query.to, true);
  if (fromUtc) {
    conds.push('il.created_at >= ?');
    params.push(fromUtc);
  }
  if (toUtc) {
    conds.push('il.created_at <= ?');
    params.push(toUtc);
  }

  return {
    whereSql: conds.length ? `WHERE ${conds.join(' AND ')}` : '',
    params,
  };
}

// UC04: List categories
router.get('/categories', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS product_count
       FROM categories c ORDER BY c.id ASC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC04 & UC05: Public list, search & multi-filter products (AUD-03 & AUD-04 Fixed: STRICT is_active=1, NO cost_price leak, safe integer LIMIT/OFFSET)
router.get('/products', async (req, res, next) => {
  try {
    const {
      q,
      category,
      item_type,
      min_price,
      max_price,
      occasion,
      recipient,
      hobby,
      sort = 'newest',
      page = 1,
      limit = 24,
    } = req.query;

    const conditions = ['p.is_active = 1'];
    const params = [];

    if (req.query.ids !== undefined) {
      // FIX-17: wishlist lookup
      const ids = String(req.query.ids).split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
      conditions.push(ids.length ? `p.id IN (${ids.map(() => '?').join(', ')})` : '1 = 0');
      params.push(...ids);
    }
    if (q) {
      conditions.push('(LOWER(p.name) LIKE ? OR LOWER(p.description) LIKE ? OR LOWER(p.sku) LIKE ?)');
      const kw = `%${String(q).trim().toLowerCase()}%`;
      params.push(kw, kw, kw);
    }
    if (category) {
      conditions.push('c.slug = ?');
      params.push(String(category));
    }
    if (item_type) {
      conditions.push('p.item_type = ?');
      params.push(String(item_type));
    }
    const minPrice = parseOptionalFiniteNumber(min_price, { min: 0, fieldLabel: 'Giá tối thiểu' });
    if (minPrice !== null) {
      conditions.push('p.price >= ?');
      params.push(minPrice);
    }
    const maxPrice = parseOptionalFiniteNumber(max_price, { min: 0, fieldLabel: 'Giá tối đa' });
    if (maxPrice !== null) {
      conditions.push('p.price <= ?');
      params.push(maxPrice);
    }
    if (occasion) {
      conditions.push('LOWER(p.occasions) LIKE ?');
      params.push(`%${String(occasion).toLowerCase()}%`);
    }
    if (recipient) {
      conditions.push('LOWER(p.recipients) LIKE ?');
      params.push(`%${String(recipient).toLowerCase()}%`);
    }
    if (hobby) {
      conditions.push('LOWER(p.hobbies) LIKE ?');
      params.push(`%${String(hobby).toLowerCase()}%`);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const orderMap = {
      price_asc: 'p.price ASC',
      price_desc: 'p.price DESC',
      name_asc: 'p.name ASC',
      newest: 'p.id ASC',
      newest_created: 'p.id DESC',
      best_selling: 'sold_count DESC, avg_rating DESC, p.id ASC',
      top_rated: 'avg_rating DESC, review_count DESC, p.id ASC',
    };
    const orderBy = orderMap[sort] || 'p.id ASC';
    const lim = Math.min(Math.max(Math.trunc(Number(limit) || 24), 1), 100);
    const pg = Math.max(Math.trunc(Number(page) || 1), 1);
    const offset = (pg - 1) * lim;

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM products p JOIN categories c ON p.category_id = c.id ${where}`,
      params
    );
    const [rows] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON p.category_id = c.id
       ${PRODUCT_STATS_JOIN}
       ${where}
       ORDER BY ${orderBy}
       LIMIT ${lim} OFFSET ${offset}`,
      params
    );

    res.json({
      success: true,
      data: rows,
      pagination: {
        total: Number(countRows[0].total),
        page: pg,
        limit: lim,
        total_pages: Math.ceil(Number(countRows[0].total) / lim),
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC04: Public product detail (AUD-04 Fixed: blocks inactive products -> 404 & omits cost_price/source_ref)
router.get('/products/:id', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const [rows] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON p.category_id = c.id
       ${PRODUCT_STATS_JOIN}
       WHERE p.id = ? AND p.is_active = 1`,
      [id]
    );
    if (!rows.length) {
      throw new AppError(404, 'Không tìm thấy sản phẩm hoặc sản phẩm đã ngừng kinh doanh.');
    }
    const [reviews] = await db.query(
      `SELECT r.id, r.rating, r.packaging_rating, r.comment, r.image_url, r.admin_reply, r.created_at, u.full_name
       FROM reviews r JOIN users u ON r.user_id = u.id JOIN orders o ON r.order_id = o.id
       WHERE r.product_id = ? AND r.status = 'VISIBLE' AND o.is_simulated = 0
       ORDER BY r.created_at DESC`,
      [id]
    );
    const [related] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}
       FROM products p ${PRODUCT_STATS_JOIN}
       WHERE p.category_id = ? AND p.item_type = ? AND p.id <> ? AND p.is_active = 1 AND p.stock > 0
       ORDER BY sold_count DESC, p.id ASC LIMIT 4`,
      [rows[0].category_id, rows[0].item_type, id]
    );
    const [paired] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}
       FROM products p ${PRODUCT_STATS_JOIN}
       JOIN (
         SELECT other.product_id, COUNT(*) AS times
         FROM combo_items mine
         JOIN combo_items other ON other.combo_id = mine.combo_id AND other.product_id <> mine.product_id
         JOIN combos cb ON cb.id = mine.combo_id AND cb.is_active = 1
         WHERE mine.product_id = ?
         GROUP BY other.product_id
       ) fp ON fp.product_id = p.id
       WHERE p.item_type = 'gift' AND p.is_active = 1 AND p.stock > 0
       ORDER BY fp.times DESC, p.id ASC LIMIT 4`,
      [id]
    );
    res.json({ success: true, data: { ...rows[0], reviews, related_products: related, frequently_paired: paired } });
  } catch (err) {
    next(err);
  }
});

// FIX-16: latest 5-star real reviews for the home page (buyer name is abbreviated)
router.get('/testimonials', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT r.id, r.rating, r.comment, r.image_url, r.created_at, u.full_name, p.id AS product_id, p.name AS product_name
       FROM reviews r JOIN users u ON r.user_id = u.id JOIN orders o ON r.order_id = o.id JOIN products p ON r.product_id = p.id
       WHERE r.status = 'VISIBLE' AND r.rating = 5 AND r.comment <> '' AND o.is_simulated = 0
       ORDER BY r.id DESC LIMIT 6`
    );
    res.json({
      success: true,
      data: rows.map(({ full_name, ...r }) => {
        const parts = String(full_name || 'Khách hàng').trim().split(/\s+/);
        return { ...r, customer_name: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// FIX-17: "Báo tôi khi có hàng lại"
router.post('/products/:id/stock-alert', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const email = String(req.body.email || '').trim().toLowerCase();
    if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }
    const [rows] = await db.query('SELECT stock FROM products WHERE id = ? AND is_active = 1', [id]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy sản phẩm.');
    if (Number(rows[0].stock) > 0) throw new AppError(400, 'Sản phẩm này đang còn hàng, bạn có thể đặt mua ngay.');
    await db.query('INSERT IGNORE INTO stock_alerts (product_id, email) VALUES (?, ?)', [id, email]);
    await db.query('UPDATE stock_alerts SET notified_at = NULL WHERE product_id = ? AND email = ?', [id, email]);
    res.status(201).json({ success: true, message: 'GiftCraft sẽ gửi email cho bạn khi món này có hàng trở lại.' });
  } catch (err) {
    next(err);
  }
});

// UC16 & UC17: Admin list ALL products (including cost_price, source_ref & inactive products)
router.get('/admin/products', requireAuth, requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { q, item_type, category, page = 1, limit = 100 } = req.query;
    const conds = [];
    const params = [];
    if (q) {
      conds.push('(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ?)');
      const kw = `%${String(q).trim().toLowerCase()}%`;
      params.push(kw, kw);
    }
    if (item_type) {
      conds.push('p.item_type = ?');
      params.push(String(item_type));
    }
    if (category) {
      conds.push('c.slug = ?');
      params.push(String(category));
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const lim = Math.min(Math.max(Math.trunc(Number(limit) || 100), 1), 200);
    const pg = Math.max(Math.trunc(Number(page) || 1), 1);
    const offset = (pg - 1) * lim;

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM products p JOIN categories c ON p.category_id = c.id ${where}`,
      params
    );
    const [rows] = await db.query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON p.category_id = c.id
       ${where}
       ORDER BY p.id ASC
       LIMIT ${lim} OFFSET ${offset}`,
      params
    );
    const total = Number(countRows[0].total || 0);
    res.json({
      success: true,
      data: req.user.role === 'admin' ? rows : rows.map(({ cost_price, source_ref, ...safe }) => safe),
      pagination: { total, page: pg, limit: lim, total_pages: Math.ceil(total / lim) },
    });
  } catch (err) {
    next(err);
  }
});

// UC17: Admin view inventory movement audit trail (FIX-11: product_id, direction, from/to filters & pagination)
router.get('/admin/inventory-logs', requireAuth, requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { whereSql, params } = buildInventoryLogFilter(req.query);
    const lim = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 50), 1), 200);
    const pg = Math.max(Math.trunc(Number(req.query.page) || 1), 1);
    const offset = (pg - 1) * lim;

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM inventory_logs il ${whereSql}`,
      params
    );
    const [rows] = await db.query(
      `SELECT il.*, p.sku, p.name AS product_name, u.full_name AS actor_name, o.order_code AS ref_order_code
       FROM inventory_logs il
       JOIN products p ON il.product_id = p.id
       LEFT JOIN users u ON il.actor_id = u.id
       LEFT JOIN orders o ON il.ref_order_id = o.id
       ${whereSql}
       ORDER BY il.id DESC
       LIMIT ${lim} OFFSET ${offset}`,
      params
    );
    const total = Number(countRows[0].total || 0);
    res.json({
      success: true,
      data: rows,
      pagination: {
        total,
        page: pg,
        limit: lim,
        total_pages: Math.ceil(total / lim),
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC17 / FIX-11: Admin export filtered inventory movement audit logs to CSV
router.get('/admin/inventory-logs/export-csv', requireAuth, requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { whereSql, params } = buildInventoryLogFilter(req.query);
    const [rows] = await db.query(
      `SELECT il.id, il.created_at, p.sku, p.name AS product_name, il.change_qty, il.reason,
              o.order_code AS ref_order_code, u.full_name AS actor_name
       FROM inventory_logs il
       JOIN products p ON il.product_id = p.id
       LEFT JOIN users u ON il.actor_id = u.id
       LEFT JOIN orders o ON il.ref_order_id = o.id
       ${whereSql}
       ORDER BY il.id DESC
       LIMIT 5000`,
      params
    );
    const header = 'LogID,CreatedAt,SKU,ProductName,Direction,ChangeQty,Reason,RefOrderCode,ActorName';
    const lines = rows.map((r) =>
      [
        r.id,
        r.created_at || '',
        r.sku || '',
        r.product_name || '',
        Number(r.change_qty) >= 0 ? 'IN' : 'OUT',
        r.change_qty,
        r.reason || '',
        r.ref_order_code || '',
        r.actor_name || 'Hệ thống',
      ]
        .map((v) => escapeCsvCell(v))
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="giftcraft-inventory-logs.csv"');
    res.send('\uFEFF' + [header, ...lines].join('\n'));
  } catch (err) {
    next(err);
  }
});

// UC17: Admin create category
router.post('/admin/categories', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const description = String(req.body.description || '').trim();
    if (!name || !slug) throw new AppError(400, 'Tên và slug danh mục là bắt buộc.');
    const [resDb] = await db.query(
      'INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)',
      [slug, name, description]
    );
    res.status(201).json({ success: true, message: 'Tạo danh mục thành công.', data: { id: resDb.insertId, slug, name, description } });
  } catch (err) {
    next(err);
  }
});

// UC17: Admin create product (AUD-12 & FIX-11 full attributes: low_stock_threshold, gallery_images_json)
router.post('/admin/products', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const {
      sku,
      category_id,
      name,
      description = '',
      item_type = 'gift',
      cost_price = 0,
      price,
      stock = 0,
      low_stock_threshold,
      dimensions = '',
      material = '',
      color = '',
      weight_g = 0,
      box_suggestion = '',
      capacity_units = 1,
      max_capacity = 0,
      recipients = '',
      occasions = '',
      hobbies = '',
      image_url = '',
      gallery_images_json,
    } = req.body;

    if (!sku || !category_id || !name || price === undefined || !Number.isFinite(Number(price)) || Number(price) < 0 || !Number.isFinite(Number(stock)) || Number(stock) < 0) {
      throw new AppError(400, 'Thông tin sản phẩm (SKU, danh mục, tên, giá >= 0, tồn kho >= 0) không hợp lệ.');
    }
    const categoryIdNum = parsePositiveInt(category_id, 'Danh mục sản phẩm');
    if (!VALID_ITEM_TYPES.has(String(item_type))) {
      throw new AppError(400, 'Loại sản phẩm (item_type) chỉ nhận: gift, box, card, wrap.');
    }
    if (
      !Number.isFinite(Number(cost_price)) || Number(cost_price) < 0 ||
      !Number.isFinite(Number(capacity_units)) || Number(capacity_units) < 0 ||
      !Number.isFinite(Number(max_capacity)) || Number(max_capacity) < 0 ||
      !Number.isFinite(Number(weight_g)) || Number(weight_g) < 0
    ) {
      throw new AppError(400, 'Giá vốn, trọng lượng, đơn vị sức chứa và sức chứa tối đa không được âm.');
    }
    const defaultThreshold = PACKAGING_ITEM_TYPES.has(String(item_type)) ? 15 : 5;
    const lowStockThresholdNum = parseLowStockThreshold(low_stock_threshold, defaultThreshold);
    const safeImageUrl = validateSafeUrl(image_url, 'Ảnh sản phẩm');
    const safeGalleryJson = gallery_images_json !== undefined ? normalizeGalleryImagesJson(gallery_images_json) : null;

    const [result] = await db.query(
      `INSERT INTO products (sku, category_id, name, description, item_type, cost_price, price, stock, low_stock_threshold, dimensions, material, color, weight_g, box_suggestion, capacity_units, max_capacity, recipients, occasions, hobbies, image_url, gallery_images_json, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [String(sku).trim(), categoryIdNum, String(name).trim(), description, item_type, Number(cost_price), Number(price), Number(stock), lowStockThresholdNum, dimensions, material, color, Number(weight_g || 0), box_suggestion, Number(capacity_units), Number(max_capacity), recipients, occasions, hobbies, safeImageUrl, safeGalleryJson]
    );
    const [created] = await db.query('SELECT * FROM products WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, message: 'Thêm sản phẩm thành công.', data: created[0] });
  } catch (err) {
    next(err);
  }
});

// UC16 & UC17: Admin update product / box capacity / card-wrap fee / low_stock_threshold / gallery_images_json
router.put('/admin/products/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const [existing] = await db.query('SELECT * FROM products WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Sản phẩm không tồn tại.');

    const cur = existing[0];
    const nextPrice = req.body.price !== undefined ? Number(req.body.price) : cur.price;
    const nextCost = req.body.cost_price !== undefined ? Number(req.body.cost_price) : cur.cost_price;
    const nextStock = req.body.stock !== undefined ? Number(req.body.stock) : cur.stock;
    const nextWeightG = req.body.weight_g !== undefined ? Number(req.body.weight_g) : Number(cur.weight_g || 0);
    const nextType = req.body.item_type ?? cur.item_type;
    const nextCapUnits = req.body.capacity_units !== undefined ? Number(req.body.capacity_units) : cur.capacity_units;
    const nextMaxCap = req.body.max_capacity !== undefined ? Number(req.body.max_capacity) : cur.max_capacity;
    const nextCategoryId = req.body.category_id !== undefined ? parsePositiveInt(req.body.category_id, 'Danh mục sản phẩm') : cur.category_id;
    const nextImageUrl = req.body.image_url !== undefined ? validateSafeUrl(req.body.image_url, 'Ảnh sản phẩm') : cur.image_url;
    const nextLowStockThreshold = parseLowStockThreshold(
      req.body.low_stock_threshold,
      Number(cur.low_stock_threshold ?? (PACKAGING_ITEM_TYPES.has(String(nextType)) ? 15 : 5))
    );
    const nextGalleryJson =
      req.body.gallery_images_json !== undefined
        ? normalizeGalleryImagesJson(req.body.gallery_images_json)
        : cur.gallery_images_json ?? null;

    if (
      !Number.isFinite(nextPrice) || nextPrice < 0 ||
      !Number.isFinite(nextCost) || nextCost < 0 ||
      !Number.isFinite(nextStock) || nextStock < 0 ||
      !Number.isFinite(nextWeightG) || nextWeightG < 0 ||
      !Number.isFinite(nextCapUnits) || nextCapUnits < 0 ||
      !Number.isFinite(nextMaxCap) || nextMaxCap < 0
    ) {
      throw new AppError(400, 'Giá bán, giá vốn, tồn kho, trọng lượng và sức chứa phải >= 0.');
    }
    if (!VALID_ITEM_TYPES.has(String(nextType))) {
      throw new AppError(400, 'Loại sản phẩm (item_type) không hợp lệ.');
    }

    const stockDelta = nextStock - Number(cur.stock);
    await db.withTransaction(async (tx) => {
      await tx.query(
      `UPDATE products SET
        name = ?, description = ?, category_id = ?, item_type = ?, cost_price = ?, price = ?,
        stock = stock + ?, low_stock_threshold = ?, dimensions = ?, material = ?, color = ?, weight_g = ?, box_suggestion = ?,
        capacity_units = ?, max_capacity = ?,
        recipients = ?, occasions = ?, hobbies = ?, image_url = ?, gallery_images_json = ?, is_active = ?
       WHERE id = ?`,
      [
        req.body.name ?? cur.name,
        req.body.description ?? cur.description,
        nextCategoryId,
        nextType,
        nextCost,
        nextPrice,
        stockDelta,
        nextLowStockThreshold,
        req.body.dimensions ?? cur.dimensions,
        req.body.material ?? cur.material ?? '',
        req.body.color ?? cur.color ?? '',
        nextWeightG,
        req.body.box_suggestion ?? cur.box_suggestion ?? '',
        nextCapUnits,
        nextMaxCap,
        req.body.recipients ?? cur.recipients,
        req.body.occasions ?? cur.occasions,
        req.body.hobbies ?? cur.hobbies,
        nextImageUrl,
        nextGalleryJson,
        req.body.is_active !== undefined ? Number(req.body.is_active) : cur.is_active,
        id,
      ]
      );
      if (stockDelta !== 0) {
        await tx.query('INSERT INTO inventory_logs (product_id, change_qty, reason, actor_id) VALUES (?, ?, ?, ?)', [
          id,
          stockDelta,
          'Sửa tồn kho trong form sản phẩm',
          req.user.id,
        ]);
      }
    });
    if (Number(cur.stock) === 0 && nextStock > 0) notifyBackInStock(id);
    const [updated] = await db.query('SELECT * FROM products WHERE id = ?', [id]);
    res.json({ success: true, message: 'Cập nhật sản phẩm thành công.', data: updated[0] });
  } catch (err) {
    next(err);
  }
});

// UC17: Admin restock / adjust inventory with audit log
router.post('/admin/products/:id/restock', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const delta = Number(req.body.quantity || 0);
    const reason = String(req.body.reason || 'Nhập kho quản trị').trim();
    if (!Number.isInteger(delta) || delta === 0) {
      throw new AppError(400, 'Số lượng nhập/điều chỉnh phải là số nguyên khác 0.');
    }

    const updated = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT id, name, stock FROM products WHERE id = ? FOR UPDATE', [id]);
      if (!rows.length) throw new AppError(404, 'Không tìm thấy sản phẩm.');
      const newStock = Number(rows[0].stock) + delta;
      if (newStock < 0) throw new AppError(400, 'Tồn kho sau điều chỉnh không được âm.');
      await tx.query('UPDATE products SET stock = ? WHERE id = ?', [newStock, id]);
      await tx.query(
        'INSERT INTO inventory_logs (product_id, change_qty, reason, actor_id) VALUES (?, ?, ?, ?)',
        [id, delta, reason, req.user.id]
      );
      return { id, name: rows[0].name, previous_stock: rows[0].stock, stock: newStock };
    });

    if (Number(updated.previous_stock) === 0 && updated.stock > 0) notifyBackInStock(id);
    res.json({ success: true, message: 'Cập nhật tồn kho thành công.', data: updated });
  } catch (err) {
    next(err);
  }
});

// UC17: Admin soft-delete (deactivate) product
router.delete('/admin/products/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const [resDb] = await db.query('UPDATE products SET is_active = 0 WHERE id = ?', [id]);
    if (!resDb.affectedRows) throw new AppError(404, 'Sản phẩm không tồn tại.');
    res.json({ success: true, message: 'Đã ngừng kinh doanh sản phẩm.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
