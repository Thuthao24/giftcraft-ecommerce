const db = require('../../config/db');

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
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0 AND o.replacement_for_order_id IS NULL
      UNION ALL
      SELECT bi.product_id, bi.quantity * gb.quantity AS qty
      FROM order_gift_box_items bi JOIN order_gift_boxes gb ON bi.order_gift_box_id = gb.id JOIN orders o ON gb.order_id = o.id
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0 AND o.replacement_for_order_id IS NULL
      UNION ALL
      SELECT ci.product_id, ci.quantity * oc.quantity AS qty
      FROM order_combo_items ci JOIN order_combos oc ON ci.order_combo_id = oc.id JOIN orders o ON oc.order_id = o.id
      WHERE o.status = 'COMPLETED' AND o.is_simulated = 0 AND o.replacement_for_order_id IS NULL
    ) sold GROUP BY sold.product_id
  ) ss ON ss.product_id = p.id
`;

// AUD-04: Public columns NEVER expose internal cost_price, source_ref, or low_stock_threshold!
const PUBLIC_PRODUCT_COLS = `
  p.id, p.sku, p.category_id, p.name, p.description, p.item_type,
  p.price, p.stock, p.dimensions, p.material, p.color, p.weight_g, p.box_suggestion,
  p.capacity_units, p.max_capacity,
  p.recipients, p.occasions, p.hobbies, p.image_url, p.gallery_images_json, p.is_active, p.created_at
`;

const PUBLIC_ORDER_MAP = {
  price_asc: 'p.price ASC',
  price_desc: 'p.price DESC',
  name_asc: 'p.name ASC',
  newest: 'p.id ASC',
  newest_created: 'p.id DESC',
  best_selling: 'sold_count DESC, avg_rating DESC, p.id ASC',
  top_rated: 'avg_rating DESC, review_count DESC, p.id ASC',
};

function buildInventoryLogWhere({ productId, direction, fromUtc, toUtc }) {
  const conds = [];
  const params = [];

  if (productId !== null && productId !== undefined) {
    conds.push('il.product_id = ?');
    params.push(productId);
  }
  if (direction === 'in') {
    conds.push('il.change_qty > 0');
  } else if (direction === 'out') {
    conds.push('il.change_qty < 0');
  }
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

async function findProductForStockAlert(productId, exec = db) {
  const [rows] = await exec.query('SELECT id, name, price, stock, is_active FROM products WHERE id = ?', [productId]);
  return rows[0] || null;
}

async function findPendingStockAlerts(productId, limit = 200, exec = db) {
  const lim = Math.min(Math.max(Math.trunc(Number(limit) || 200), 1), 1000);
  const [rows] = await exec.query(
    `SELECT id, email FROM stock_alerts WHERE product_id = ? AND notified_at IS NULL LIMIT ${lim}`,
    [productId]
  );
  return rows;
}

async function markStockAlertNotified(alertId, exec = db) {
  await exec.query('UPDATE stock_alerts SET notified_at = NOW() WHERE id = ?', [alertId]);
}

async function listCategoriesWithActiveCount(exec = db) {
  const [rows] = await exec.query(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS product_count
     FROM categories c ORDER BY c.id ASC`
  );
  return rows;
}

async function queryPublicProducts(filters, { sort = 'newest', limit = 24, offset = 0 }, exec = db) {
  const conditions = ['p.is_active = 1'];
  const params = [];

  if (filters.hasIdsFilter) {
    conditions.push(filters.ids.length ? `p.id IN (${filters.ids.map(() => '?').join(', ')})` : '1 = 0');
    params.push(...filters.ids);
  }
  if (filters.q) {
    conditions.push('(LOWER(p.name) LIKE ? OR LOWER(p.description) LIKE ? OR LOWER(p.sku) LIKE ?)');
    const kw = `%${filters.q}%`;
    params.push(kw, kw, kw);
  }
  if (filters.category) {
    conditions.push('c.slug = ?');
    params.push(filters.category);
  }
  if (filters.itemType) {
    conditions.push('p.item_type = ?');
    params.push(filters.itemType);
  }
  if (filters.minPrice !== null && filters.minPrice !== undefined) {
    conditions.push('p.price >= ?');
    params.push(filters.minPrice);
  }
  if (filters.maxPrice !== null && filters.maxPrice !== undefined) {
    conditions.push('p.price <= ?');
    params.push(filters.maxPrice);
  }
  if (filters.occasion) {
    conditions.push('LOWER(p.occasions) LIKE ?');
    params.push(`%${filters.occasion}%`);
  }
  if (filters.recipient) {
    conditions.push('LOWER(p.recipients) LIKE ?');
    params.push(`%${filters.recipient}%`);
  }
  if (filters.hobby) {
    conditions.push('LOWER(p.hobbies) LIKE ?');
    params.push(`%${filters.hobby}%`);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const orderBy = PUBLIC_ORDER_MAP[sort] || 'p.id ASC';

  const [countRows] = await exec.query(
    `SELECT COUNT(*) AS total FROM products p JOIN categories c ON p.category_id = c.id ${where}`,
    params
  );
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON p.category_id = c.id
     ${PRODUCT_STATS_JOIN}
     ${where}
     ORDER BY ${orderBy}
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  return { total: Number(countRows[0].total), rows };
}

async function findPublicProductById(id, exec = db) {
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON p.category_id = c.id
     ${PRODUCT_STATS_JOIN}
     WHERE p.id = ? AND p.is_active = 1`,
    [id]
  );
  return rows[0] || null;
}

async function listVisibleProductReviews(productId, exec = db) {
  const [rows] = await exec.query(
    `SELECT r.id, r.rating, r.packaging_rating, r.comment, r.image_url, r.image_urls_json, r.admin_reply, r.created_at, u.full_name
     FROM reviews r JOIN users u ON r.user_id = u.id JOIN orders o ON r.order_id = o.id
     WHERE r.product_id = ? AND r.status = 'VISIBLE' AND o.is_simulated = 0
     ORDER BY r.created_at DESC`,
    [productId]
  );
  return rows;
}

async function listRelatedActiveProducts(categoryId, itemType, excludeId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS}, ${PRODUCT_STATS_COLS}
     FROM products p ${PRODUCT_STATS_JOIN}
     WHERE p.category_id = ? AND p.item_type = ? AND p.id <> ? AND p.is_active = 1 AND p.stock > 0
     ORDER BY sold_count DESC, p.id ASC LIMIT 4`,
    [categoryId, itemType, excludeId]
  );
  return rows;
}

async function listFrequentlyPairedProducts(productId, exec = db) {
  const [rows] = await exec.query(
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
    [productId]
  );
  return rows;
}

async function listLatestTestimonials(exec = db) {
  const [rows] = await exec.query(
    `SELECT r.id, r.rating, r.comment, r.image_url, r.created_at, u.full_name, p.id AS product_id, p.name AS product_name
     FROM reviews r JOIN users u ON r.user_id = u.id JOIN orders o ON r.order_id = o.id JOIN products p ON r.product_id = p.id
     WHERE r.status = 'VISIBLE' AND r.rating = 5 AND r.comment <> '' AND o.is_simulated = 0
     ORDER BY r.id DESC LIMIT 6`
  );
  return rows;
}

async function findActiveProductStock(id, exec = db) {
  const [rows] = await exec.query('SELECT stock FROM products WHERE id = ? AND is_active = 1', [id]);
  return rows[0] || null;
}

async function upsertStockAlert(productId, email, exec = db) {
  await exec.query('INSERT IGNORE INTO stock_alerts (product_id, email) VALUES (?, ?)', [productId, email]);
  await exec.query('UPDATE stock_alerts SET notified_at = NULL WHERE product_id = ? AND email = ?', [productId, email]);
}

async function queryAdminProducts(filters, { limit = 100, offset = 0 }, exec = db) {
  const conds = [];
  const params = [];
  if (filters.q) {
    conds.push('(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ?)');
    const kw = `%${filters.q}%`;
    params.push(kw, kw);
  }
  if (filters.itemType) {
    conds.push('p.item_type = ?');
    params.push(filters.itemType);
  }
  if (filters.category) {
    conds.push('c.slug = ?');
    params.push(filters.category);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  const [countRows] = await exec.query(
    `SELECT COUNT(*) AS total FROM products p JOIN categories c ON p.category_id = c.id ${where}`,
    params
  );
  const [rows] = await exec.query(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     JOIN categories c ON p.category_id = c.id
     ${where}
     ORDER BY p.id ASC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  return { total: Number(countRows[0].total || 0), rows };
}

async function queryInventoryLogs(filters, { limit = 50, offset = 0 }, exec = db) {
  const { whereSql, params } = buildInventoryLogWhere(filters);
  const [countRows] = await exec.query(`SELECT COUNT(*) AS total FROM inventory_logs il ${whereSql}`, params);
  const [rows] = await exec.query(
    `SELECT il.*, p.sku, p.name AS product_name, u.full_name AS actor_name, o.order_code AS ref_order_code
     FROM inventory_logs il
     JOIN products p ON il.product_id = p.id
     LEFT JOIN users u ON il.actor_id = u.id
     LEFT JOIN orders o ON il.ref_order_id = o.id
     ${whereSql}
     ORDER BY il.id DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  return { total: Number(countRows[0].total || 0), rows };
}

async function listInventoryLogsForExport(filters, exec = db) {
  const { whereSql, params } = buildInventoryLogWhere(filters);
  const [rows] = await exec.query(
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
  return rows;
}

async function insertCategory({ slug, name, description }, exec = db) {
  const [result] = await exec.query('INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)', [
    slug,
    name,
    description,
  ]);
  return result.insertId;
}

async function insertProduct(p, exec = db) {
  const [result] = await exec.query(
    `INSERT INTO products (sku, category_id, name, description, item_type, cost_price, price, stock, low_stock_threshold, dimensions, material, color, weight_g, box_suggestion, capacity_units, max_capacity, recipients, occasions, hobbies, image_url, gallery_images_json, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      p.sku,
      p.category_id,
      p.name,
      p.description,
      p.item_type,
      p.cost_price,
      p.price,
      p.stock,
      p.low_stock_threshold,
      p.dimensions,
      p.material,
      p.color,
      p.weight_g,
      p.box_suggestion,
      p.capacity_units,
      p.max_capacity,
      p.recipients,
      p.occasions,
      p.hobbies,
      p.image_url,
      p.gallery_images_json,
    ]
  );
  return result.insertId;
}

async function findProductById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM products WHERE id = ?', [id]);
  return rows[0] || null;
}

async function findProductSummaryById(id, exec = db) {
  const [rows] = await exec.query('SELECT id, sku, name, is_active FROM products WHERE id = ?', [id]);
  return rows[0] || null;
}

async function findProductStockForUpdate(id, exec = db) {
  const [rows] = await exec.query('SELECT id, name, stock FROM products WHERE id = ? FOR UPDATE', [id]);
  return rows[0] || null;
}

async function updateProductWithStockDelta(id, p, exec = db) {
  await exec.query(
    `UPDATE products SET
      name = ?, description = ?, category_id = ?, item_type = ?, cost_price = ?, price = ?,
      stock = stock + ?, low_stock_threshold = ?, dimensions = ?, material = ?, color = ?, weight_g = ?, box_suggestion = ?,
      capacity_units = ?, max_capacity = ?,
      recipients = ?, occasions = ?, hobbies = ?, image_url = ?, gallery_images_json = ?, is_active = ?
     WHERE id = ?`,
    [
      p.name,
      p.description,
      p.category_id,
      p.item_type,
      p.cost_price,
      p.price,
      p.stockDelta,
      p.low_stock_threshold,
      p.dimensions,
      p.material,
      p.color,
      p.weight_g,
      p.box_suggestion,
      p.capacity_units,
      p.max_capacity,
      p.recipients,
      p.occasions,
      p.hobbies,
      p.image_url,
      p.gallery_images_json,
      p.is_active,
      id,
    ]
  );
}

async function updateProductStock(id, newStock, exec = db) {
  await exec.query('UPDATE products SET stock = ? WHERE id = ?', [newStock, id]);
}

async function insertInventoryLog({ productId, changeQty, reason, actorId }, exec = db) {
  await exec.query('INSERT INTO inventory_logs (product_id, change_qty, reason, actor_id) VALUES (?, ?, ?, ?)', [
    productId,
    changeQty,
    reason,
    actorId,
  ]);
}

async function deactivateProduct(id, exec = db) {
  await exec.query('UPDATE products SET is_active = 0 WHERE id = ?', [id]);
}

module.exports = {
  findProductForStockAlert,
  findPendingStockAlerts,
  markStockAlertNotified,
  listCategoriesWithActiveCount,
  queryPublicProducts,
  findPublicProductById,
  listVisibleProductReviews,
  listRelatedActiveProducts,
  listFrequentlyPairedProducts,
  listLatestTestimonials,
  findActiveProductStock,
  upsertStockAlert,
  queryAdminProducts,
  queryInventoryLogs,
  listInventoryLogsForExport,
  insertCategory,
  insertProduct,
  findProductById,
  findProductSummaryById,
  findProductStockForUpdate,
  updateProductWithStockDelta,
  updateProductStock,
  insertInventoryLog,
  deactivateProduct,
};
