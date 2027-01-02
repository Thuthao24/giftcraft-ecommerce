const db = require('../../config/db');

const PUBLIC_PRODUCT_COLS = `
  id, sku, category_id, name, description, item_type,
  price, stock, dimensions, material, color, weight_g, box_suggestion,
  capacity_units, max_capacity,
  recipients, occasions, hobbies, image_url, is_active
`;

async function findActiveProductByIdAndType(id, itemType, exec = db) {
  const [rows] = await exec.query(
    'SELECT * FROM products WHERE id = ? AND item_type = ? AND is_active = 1',
    [Number(id), itemType]
  );
  return rows[0] || null;
}

async function findComboFreeCard(comboCardProductId, quantity, exec = db) {
  const [rows] = await exec.query(
    `SELECT * FROM products WHERE item_type = 'card' AND is_active = 1 AND stock >= ?
     ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, price ASC, id ASC LIMIT 1`,
    [quantity, comboCardProductId || 0]
  );
  return rows[0] || null;
}

async function findCardProductById(id, exec = db) {
  const [rows] = await exec.query("SELECT id FROM products WHERE id = ? AND item_type = 'card'", [id]);
  return rows[0] || null;
}

async function listPublicBoxes(exec = db) {
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'box' AND is_active = 1 ORDER BY max_capacity ASC`
  );
  return rows;
}

async function listPublicCards(exec = db) {
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'card' AND is_active = 1 ORDER BY price ASC`
  );
  return rows;
}

async function listPublicWraps(exec = db) {
  const [rows] = await exec.query(
    `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'wrap' AND is_active = 1 ORDER BY price ASC`
  );
  return rows;
}

async function listPublicGiftsWithCategory(exec = db) {
  const [rows] = await exec.query(
    `SELECT p.id, p.sku, p.category_id, p.name, p.description, p.item_type,
            p.price, p.stock, p.dimensions, p.material, p.color, p.weight_g, p.box_suggestion,
            p.capacity_units, p.max_capacity,
            p.recipients, p.occasions, p.hobbies, p.image_url, p.is_active,
            c.name AS category_name, c.slug AS category_slug
     FROM products p JOIN categories c ON p.category_id = c.id
     WHERE p.item_type = 'gift' AND p.is_active = 1 ORDER BY p.category_id, p.id`
  );
  return rows;
}

async function listActiveCombos(exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos WHERE is_active = 1 ORDER BY id ASC');
  return rows;
}

async function listAllCombosDesc(exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos ORDER BY id DESC');
  return rows;
}

async function findActiveComboById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [id]);
  return rows[0] || null;
}

async function findComboById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos WHERE id = ?', [id]);
  return rows[0] || null;
}

async function findExistingProductIds(productIds, exec = db) {
  if (!productIds.length) return [];
  const placeholders = productIds.map(() => '?').join(', ');
  const [rows] = await exec.query(`SELECT id FROM products WHERE id IN (${placeholders})`, productIds);
  return rows;
}

async function listAllComboItemsPublic(exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.combo_id, ci.product_id, ci.quantity, p.sku, p.name, p.price, p.stock, p.is_active, p.image_url, p.item_type
     FROM combo_items ci JOIN products p ON ci.product_id = p.id`
  );
  return rows;
}

async function listAllComboItemsAdmin(exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.combo_id, ci.product_id, ci.quantity, p.sku, p.name, p.price, p.cost_price, p.stock, p.is_active, p.image_url, p.item_type
     FROM combo_items ci JOIN products p ON ci.product_id = p.id`
  );
  return rows;
}

async function listComboItemsDetailed(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.combo_id, ci.product_id, ci.quantity, p.sku, p.name, p.description, p.price, p.stock, p.is_active, p.image_url,
            p.item_type, p.dimensions, p.material, p.capacity_units
     FROM combo_items ci JOIN products p ON ci.product_id = p.id WHERE ci.combo_id = ? ORDER BY ci.id ASC`,
    [comboId]
  );
  return rows;
}

async function listComboItemsAdminByComboId(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.combo_id, ci.product_id, ci.quantity, p.sku, p.name, p.price, p.cost_price, p.stock, p.is_active, p.image_url, p.item_type
     FROM combo_items ci JOIN products p ON ci.product_id = p.id
     WHERE ci.combo_id = ?`,
    [comboId]
  );
  return rows;
}

async function listVisibleComboReviews(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT r.id, r.rating, r.packaging_rating, r.comment, r.image_url, r.image_urls_json, r.admin_reply, r.created_at, u.full_name, p.name AS product_name
     FROM reviews r JOIN users u ON r.user_id = u.id JOIN orders o ON r.order_id = o.id JOIN products p ON r.product_id = p.id
     WHERE r.combo_id = ? AND r.status = 'VISIBLE' AND o.is_simulated = 0
     ORDER BY r.id DESC LIMIT 30`,
    [comboId]
  );
  return rows;
}

async function insertCombo(
  { code, name, description, price, recipients, occasions, hobbies, imageUrl, cardProductId },
  exec = db
) {
  const [result] = await exec.query(
    'INSERT INTO combos (code, name, description, price, recipients, occasions, hobbies, image_url, card_product_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
    [code, name, description, price, recipients, occasions, hobbies, imageUrl, cardProductId]
  );
  return result.insertId;
}

async function insertComboItem(comboId, productId, quantity, exec = db) {
  await exec.query('INSERT INTO combo_items (combo_id, product_id, quantity) VALUES (?, ?, ?)', [
    comboId,
    productId,
    quantity,
  ]);
}

async function updateCombo(
  id,
  { name, description, price, occasions, recipients, hobbies, imageUrl, cardProductId, isActive },
  exec = db
) {
  await exec.query(
    'UPDATE combos SET name = ?, description = ?, price = ?, occasions = ?, recipients = ?, hobbies = ?, image_url = ?, card_product_id = ?, is_active = ? WHERE id = ?',
    [name, description, price, occasions, recipients, hobbies, imageUrl, cardProductId, isActive, id]
  );
}

async function deleteComboItemsByComboId(comboId, exec = db) {
  await exec.query('DELETE FROM combo_items WHERE combo_id = ?', [comboId]);
}

module.exports = {
  findActiveProductByIdAndType,
  findComboFreeCard,
  findCardProductById,
  listPublicBoxes,
  listPublicCards,
  listPublicWraps,
  listPublicGiftsWithCategory,
  listActiveCombos,
  listAllCombosDesc,
  findActiveComboById,
  findComboById,
  findExistingProductIds,
  listAllComboItemsPublic,
  listAllComboItemsAdmin,
  listComboItemsDetailed,
  listComboItemsAdminByComboId,
  listVisibleComboReviews,
  insertCombo,
  insertComboItem,
  updateCombo,
  deleteComboItemsByComboId,
};
