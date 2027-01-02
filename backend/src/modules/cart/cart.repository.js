const db = require('../../config/db');

const CART_ROW_SELECT = `
  p.name AS product_name, p.price AS product_price, p.stock AS product_stock, p.image_url AS product_image, p.is_active AS product_active,
  cb.code AS combo_code, cb.name AS combo_name, cb.price AS combo_price, cb.image_url AS combo_image, cb.is_active AS combo_active
`;

async function findCartIdByUserId(userId, { lockForUpdate = false } = {}, exec = db) {
  const sql = lockForUpdate
    ? 'SELECT id FROM carts WHERE user_id = ? FOR UPDATE'
    : 'SELECT id FROM carts WHERE user_id = ?';
  const [rows] = await exec.query(sql, [userId]);
  return rows[0]?.id ?? null;
}

async function ensureCartRow(userId, exec = db) {
  await exec.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [userId]);
}

async function findComboItemsWithProducts(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.product_id, ci.quantity, p.name, p.stock, p.is_active, p.price
     FROM combo_items ci
     JOIN products p ON ci.product_id = p.id
     WHERE ci.combo_id = ?`,
    [Number(comboId)]
  );
  return rows;
}

async function findProductsByIds(ids, exec = db) {
  if (!ids.length) return [];
  const [rows] = await exec.query(
    `SELECT id, name, price, image_url, stock, is_active FROM products WHERE id IN (${ids.map(() => '?').join(', ')})`,
    ids
  );
  return rows;
}

async function findUpgradeProductsByIds(ids, exec = db) {
  if (!ids.length) return [];
  const [rows] = await exec.query(
    `SELECT id, name, price, image_url, stock, is_active, item_type FROM products
     WHERE item_type IN ('card', 'wrap') AND id IN (${ids.map(() => '?').join(', ')}) ORDER BY id ASC`,
    ids
  );
  return rows;
}

async function listCartRowsWithDetails(cartId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.*, ${CART_ROW_SELECT}
     FROM cart_items ci
     LEFT JOIN products p ON ci.product_id = p.id
     LEFT JOIN combos cb ON ci.combo_id = cb.id
     WHERE ci.cart_id = ?
     ORDER BY ci.id ASC`,
    [cartId]
  );
  return rows;
}

async function findGuestProductCartRow(productId, exec = db) {
  const [rows] = await exec.query(
    `SELECT p.id AS product_id, ${CART_ROW_SELECT} FROM products p LEFT JOIN combos cb ON cb.id = NULL WHERE p.id = ?`,
    [productId]
  );
  return rows[0] || null;
}

async function findGuestComboCartRow(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT cb.id AS combo_id, ${CART_ROW_SELECT} FROM combos cb LEFT JOIN products p ON p.id = NULL WHERE cb.id = ?`,
    [comboId]
  );
  return rows[0] || null;
}

async function deleteCartItemById(id, exec = db) {
  await exec.query('DELETE FROM cart_items WHERE id = ?', [id]);
}

async function deleteCartItemByIdAndCartId(id, cartId, exec = db) {
  await exec.query('DELETE FROM cart_items WHERE id = ? AND cart_id = ?', [id, cartId]);
}

async function deleteAllCartItemsByCartId(cartId, exec = db) {
  await exec.query('DELETE FROM cart_items WHERE cart_id = ?', [cartId]);
}

async function updateCartItemQuantity(id, quantity, exec = db) {
  await exec.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [quantity, id]);
}

async function updateCartItemUpgrades(id, upgradesJsonValue, exec = db) {
  await exec.query('UPDATE cart_items SET upgrades_json = ? WHERE id = ?', [upgradesJsonValue, id]);
}

async function updateCartItemComboConfig(id, cardMessage, upgradesJsonValue, exec = db) {
  await exec.query('UPDATE cart_items SET card_message = ?, upgrades_json = ? WHERE id = ?', [
    cardMessage,
    upgradesJsonValue,
    id,
  ]);
}

async function updateCartItemCustomBox(id, boxConfigJson, quantity, exec = db) {
  await exec.query('UPDATE cart_items SET box_config_json = ?, quantity = ? WHERE id = ?', [
    boxConfigJson,
    quantity,
    id,
  ]);
}

async function findActiveProductById(productId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM products WHERE id = ? AND is_active = 1', [productId]);
  return rows[0] || null;
}

async function findProductStockInfoById(productId, exec = db) {
  const [rows] = await exec.query('SELECT stock, name, is_active FROM products WHERE id = ?', [productId]);
  return rows[0] || null;
}

async function findActiveComboById(comboId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [comboId]);
  return rows[0] || null;
}

async function findComboStatusById(comboId, exec = db) {
  const [rows] = await exec.query('SELECT id, name, is_active FROM combos WHERE id = ?', [comboId]);
  return rows[0] || null;
}

async function findProductCartItem(cartId, productId, exec = db) {
  const [rows] = await exec.query(
    "SELECT * FROM cart_items WHERE cart_id = ? AND item_kind = 'product' AND product_id = ?",
    [cartId, productId]
  );
  return rows[0] || null;
}

async function findCartItemByIdAndCartId(id, cartId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM cart_items WHERE id = ? AND cart_id = ?', [id, cartId]);
  return rows[0] || null;
}

async function insertProductCartItem(cartId, productId, quantity, exec = db) {
  const [result] = await exec.query(
    "INSERT INTO cart_items (cart_id, item_kind, product_id, quantity) VALUES (?, 'product', ?, ?)",
    [cartId, productId, quantity]
  );
  return result.insertId;
}

async function insertComboCartItem(cartId, comboId, quantity, cardMessage, upgradesJsonValue, exec = db) {
  const [result] = await exec.query(
    "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message, upgrades_json) VALUES (?, 'combo', ?, ?, ?, ?)",
    [cartId, comboId, quantity, cardMessage, upgradesJsonValue]
  );
  return result.insertId;
}

async function insertCustomBoxCartItem(cartId, quantity, boxConfigJson, exec = db) {
  const [result] = await exec.query(
    `INSERT INTO cart_items (cart_id, item_kind, product_id, quantity, box_config_json)
     VALUES (?, 'custom_box', NULL, ?, ?)`,
    [cartId, quantity, boxConfigJson]
  );
  return result.insertId;
}

module.exports = {
  findCartIdByUserId,
  ensureCartRow,
  findComboItemsWithProducts,
  findProductsByIds,
  findUpgradeProductsByIds,
  listCartRowsWithDetails,
  findGuestProductCartRow,
  findGuestComboCartRow,
  deleteCartItemById,
  deleteCartItemByIdAndCartId,
  deleteAllCartItemsByCartId,
  updateCartItemQuantity,
  updateCartItemUpgrades,
  updateCartItemComboConfig,
  updateCartItemCustomBox,
  findActiveProductById,
  findProductStockInfoById,
  findActiveComboById,
  findComboStatusById,
  findProductCartItem,
  findCartItemByIdAndCartId,
  insertProductCartItem,
  insertComboCartItem,
  insertCustomBoxCartItem,
};
