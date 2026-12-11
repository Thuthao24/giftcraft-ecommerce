const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, parseOptionalFiniteNumber, validateSafeUrl } = require('../../utils/sanitize');

const router = express.Router();

// AUD-04: Public columns NEVER expose internal cost_price or source_ref!
const PUBLIC_PRODUCT_COLS = `
  p.id, p.sku, p.category_id, p.name, p.description, p.item_type,
  p.price, p.stock, p.dimensions, p.material, p.color, p.weight_g, p.box_suggestion,
  p.capacity_units, p.max_capacity,
  p.recipients, p.occasions, p.hobbies, p.image_url, p.is_active, p.created_at
`;
const VALID_ITEM_TYPES = new Set(['gift', 'box', 'card', 'wrap']);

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
      `SELECT ${PUBLIC_PRODUCT_COLS}, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON p.category_id = c.id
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
      `SELECT ${PUBLIC_PRODUCT_COLS}, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON p.category_id = c.id
       WHERE p.id = ? AND p.is_active = 1`,
      [id]
    );
    if (!rows.length) {
      throw new AppError(404, 'Không tìm thấy sản phẩm hoặc sản phẩm đã ngừng kinh doanh.');
    }
    const [reviews] = await db.query(
      `SELECT r.id, r.rating, r.comment, r.admin_reply, r.created_at, u.full_name
       FROM reviews r JOIN users u ON r.user_id = u.id
       WHERE r.product_id = ? AND r.status = 'VISIBLE'
       ORDER BY r.created_at DESC`,
      [id]
    );
    res.json({ success: true, data: { ...rows[0], reviews } });
  } catch (err) {
    next(err);
  }
});

// UC16 & UC17: Admin list ALL products (including cost_price, source_ref & inactive products)
router.get('/admin/products', requireAuth, requireRole('admin'), async (req, res, next) => {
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
      data: rows,
      pagination: { total, page: pg, limit: lim, total_pages: Math.ceil(total / lim) },
    });
  } catch (err) {
    next(err);
  }
});

// UC17: Admin view inventory movement audit trail (AUD-10)
router.get('/admin/inventory-logs', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const lim = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 50), 1), 200);
    const [rows] = await db.query(
      `SELECT il.*, p.sku, p.name AS product_name, u.full_name AS actor_name
       FROM inventory_logs il
       JOIN products p ON il.product_id = p.id
       LEFT JOIN users u ON il.actor_id = u.id
       ORDER BY il.id DESC
       LIMIT ${lim}`
    );
    res.json({ success: true, data: rows });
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

// UC17: Admin create product (AUD-12 validation)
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
    const safeImageUrl = validateSafeUrl(image_url, 'Ảnh sản phẩm');

    const [result] = await db.query(
      `INSERT INTO products (sku, category_id, name, description, item_type, cost_price, price, stock, dimensions, material, color, weight_g, box_suggestion, capacity_units, max_capacity, recipients, occasions, hobbies, image_url, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [String(sku).trim(), categoryIdNum, String(name).trim(), description, item_type, Number(cost_price), Number(price), Number(stock), dimensions, material, color, Number(weight_g || 0), box_suggestion, Number(capacity_units), Number(max_capacity), recipients, occasions, hobbies, safeImageUrl]
    );
    const [created] = await db.query('SELECT * FROM products WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, message: 'Thêm sản phẩm thành công.', data: created[0] });
  } catch (err) {
    next(err);
  }
});

// UC16 & UC17: Admin update product / box capacity / card-wrap fee
router.put('/admin/products/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID sản phẩm');
    const [existing] = await db.query('SELECT * FROM products WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Sản phẩm không tồn tại.');

    const cur = existing[0];
    const nextPrice = req.body.price !== undefined ? Number(req.body.price) : cur.price;
    const nextCost = req.body.cost_price !== undefined ? Number(req.body.cost_price) : cur.cost_price;
    const nextStock = req.body.stock !== undefined ? Number(req.body.stock) : cur.stock;
    const nextType = req.body.item_type ?? cur.item_type;
    const nextCapUnits = req.body.capacity_units !== undefined ? Number(req.body.capacity_units) : cur.capacity_units;
    const nextMaxCap = req.body.max_capacity !== undefined ? Number(req.body.max_capacity) : cur.max_capacity;
    const nextCategoryId = req.body.category_id !== undefined ? parsePositiveInt(req.body.category_id, 'Danh mục sản phẩm') : cur.category_id;
    const nextImageUrl = req.body.image_url !== undefined ? validateSafeUrl(req.body.image_url, 'Ảnh sản phẩm') : cur.image_url;

    if (
      !Number.isFinite(nextPrice) || nextPrice < 0 ||
      !Number.isFinite(nextCost) || nextCost < 0 ||
      !Number.isFinite(nextStock) || nextStock < 0 ||
      !Number.isFinite(nextCapUnits) || nextCapUnits < 0 ||
      !Number.isFinite(nextMaxCap) || nextMaxCap < 0
    ) {
      throw new AppError(400, 'Giá bán, giá vốn, tồn kho và sức chứa phải >= 0.');
    }
    if (!VALID_ITEM_TYPES.has(String(nextType))) {
      throw new AppError(400, 'Loại sản phẩm (item_type) không hợp lệ.');
    }

    await db.query(
      `UPDATE products SET
        name = ?, description = ?, category_id = ?, item_type = ?, cost_price = ?, price = ?,
        stock = ?, dimensions = ?, material = ?, color = ?, weight_g = ?, box_suggestion = ?,
        capacity_units = ?, max_capacity = ?,
        recipients = ?, occasions = ?, hobbies = ?, image_url = ?, is_active = ?
       WHERE id = ?`,
      [
        req.body.name ?? cur.name,
        req.body.description ?? cur.description,
        nextCategoryId,
        nextType,
        nextCost,
        nextPrice,
        nextStock,
        req.body.dimensions ?? cur.dimensions,
        req.body.material ?? cur.material ?? '',
        req.body.color ?? cur.color ?? '',
        req.body.weight_g !== undefined ? Number(req.body.weight_g) : Number(cur.weight_g || 0),
        req.body.box_suggestion ?? cur.box_suggestion ?? '',
        nextCapUnits,
        nextMaxCap,
        req.body.recipients ?? cur.recipients,
        req.body.occasions ?? cur.occasions,
        req.body.hobbies ?? cur.hobbies,
        nextImageUrl,
        req.body.is_active !== undefined ? Number(req.body.is_active) : cur.is_active,
        id,
      ]
    );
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
