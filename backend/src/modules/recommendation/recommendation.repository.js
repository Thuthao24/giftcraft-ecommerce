const db = require('../../config/db');

async function findActiveBoxesUnderBudget(budgetMax, exec = db) {
  const [rows] = await exec.query(
    `SELECT id, name, price, max_capacity, image_url FROM products
     WHERE item_type = 'box' AND is_active = 1 AND stock > 0 AND price < ? ORDER BY price ASC`,
    [budgetMax]
  );
  return rows;
}

async function findActiveRules(exec = db) {
  const [rows] = await exec.query('SELECT * FROM recommendation_rules WHERE is_active = 1');
  return rows;
}

async function findActiveGiftProductsUnderBudget(budgetMax, exec = db) {
  const [rows] = await exec.query(
    `SELECT p.id, p.sku, p.name, p.price, p.stock, p.capacity_units, p.recipients, p.occasions, p.hobbies, p.image_url,
            c.name AS category_name
     FROM products p JOIN categories c ON p.category_id = c.id
     WHERE p.item_type = 'gift' AND p.is_active = 1 AND p.stock > 0 AND p.price <= ?`,
    [budgetMax]
  );
  return rows;
}

async function findAvailableCombosInBudget(budgetMin, budgetMax, exec = db) {
  const [rows] = await exec.query(
    `SELECT cb.*, (SELECT MIN(px.stock / cx.quantity) FROM combo_items cx JOIN products px ON cx.product_id = px.id WHERE cx.combo_id = cb.id) AS stock
     FROM combos cb
     WHERE cb.is_active = 1 AND cb.price <= ? AND cb.price >= ?
       AND EXISTS (SELECT 1 FROM combo_items ci0 WHERE ci0.combo_id = cb.id)
       AND NOT EXISTS (
         SELECT 1 FROM combo_items ci
         JOIN products p ON ci.product_id = p.id
         WHERE ci.combo_id = cb.id AND (p.is_active = 0 OR p.stock < ci.quantity)
       )`,
    [budgetMax, budgetMin]
  );
  return rows;
}

async function findAllRules(exec = db) {
  const [rows] = await exec.query('SELECT * FROM recommendation_rules ORDER BY id DESC');
  return rows;
}

async function findRuleById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM recommendation_rules WHERE id = ?', [id]);
  return rows[0] || null;
}

async function createRule(rule, exec = db) {
  const [resDb] = await exec.query(
    'INSERT INTO recommendation_rules (name, occasion_tag, recipient_tag, hobby_tag, boost_score, is_active) VALUES (?, ?, ?, ?, ?, ?)',
    [rule.name, rule.occasion_tag, rule.recipient_tag, rule.hobby_tag, rule.boost_score, rule.is_active]
  );
  return resDb.insertId;
}

async function updateRule(id, rule, exec = db) {
  await exec.query(
    'UPDATE recommendation_rules SET name = ?, occasion_tag = ?, recipient_tag = ?, hobby_tag = ?, boost_score = ?, is_active = ? WHERE id = ?',
    [rule.name, rule.occasion_tag, rule.recipient_tag, rule.hobby_tag, rule.boost_score, rule.is_active, id]
  );
}

async function deleteRule(id, exec = db) {
  const [resDb] = await exec.query('DELETE FROM recommendation_rules WHERE id = ?', [id]);
  return Number(resDb.affectedRows || 0);
}

module.exports = {
  findActiveBoxesUnderBudget,
  findActiveRules,
  findActiveGiftProductsUnderBudget,
  findAvailableCombosInBudget,
  findAllRules,
  findRuleById,
  createRule,
  updateRule,
  deleteRule,
};
