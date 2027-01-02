const db = require('../../config/db');

async function findOrderAndProductForAlert(orderId, productId, exec = db) {
  const [rows] = await exec.query(
    'SELECT o.order_code, p.name FROM orders o JOIN products p ON p.id = ? WHERE o.id = ?',
    [productId, orderId]
  );
  return rows[0] || null;
}

async function findCompletedOrderForCustomer(orderId, userId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id FROM orders WHERE id = ? AND user_id = ? AND status = 'COMPLETED' AND replacement_for_order_id IS NULL",
    [orderId, userId]
  );
  return rows[0] || null;
}

async function findProductInOrderSingle(orderId, productId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id FROM order_items WHERE order_id = ? AND product_id = ?',
    [orderId, productId]
  );
  return rows[0] || null;
}

async function findProductInOrderBox(orderId, productId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ogbi.id FROM order_gift_box_items ogbi
     JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
     WHERE ogb.order_id = ? AND ogbi.product_id = ?`,
    [orderId, productId]
  );
  return rows[0] || null;
}

async function findProductInOrderComboSnapshot(orderId, productId, exec = db) {
  const [rows] = await exec.query(
    `SELECT oci.id, oc.combo_id FROM order_combo_items oci
     JOIN order_combos oc ON oci.order_combo_id = oc.id
     WHERE oc.order_id = ? AND oci.product_id = ?`,
    [orderId, productId]
  );
  return rows[0] || null;
}

async function findProductInOrderComboLegacy(orderId, productId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.id, oc.combo_id FROM order_combos oc
     JOIN combo_items ci ON oc.combo_id = ci.combo_id
     WHERE oc.order_id = ? AND ci.product_id = ?`,
    [orderId, productId]
  );
  return rows[0] || null;
}

async function findExistingReview(userId, orderId, productId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id FROM reviews WHERE user_id = ? AND order_id = ? AND product_id = ?',
    [userId, orderId, productId]
  );
  return rows[0] || null;
}

async function createReview(
  { userId, orderId, productId, comboId, rating, packagingRating, comment, imageUrl, imageUrlsJson },
  exec = db
) {
  const [resDb] = await exec.query(
    `INSERT INTO reviews (user_id, order_id, product_id, combo_id, rating, packaging_rating, comment, image_url, image_urls_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'VISIBLE')`,
    [userId, orderId, productId, comboId, rating, packagingRating, comment, imageUrl, imageUrlsJson]
  );
  return resDb.insertId;
}

async function findReviewByIdAndUser(id, userId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM reviews WHERE id = ? AND user_id = ?', [id, userId]);
  return rows[0] || null;
}

async function updateCustomerReviewOnce(id, input, exec = db) {
  const [upd] = await exec.query(
    `UPDATE reviews SET rating = ?, packaging_rating = ?, comment = ?, image_url = ?, image_urls_json = ?, edit_count = edit_count + 1, updated_at = NOW()
     WHERE id = ? AND edit_count = 0`,
    [input.rating, input.packaging_rating, input.comment, input.image_url, input.image_urls_json, id]
  );
  return Number(upd.affectedRows || 0);
}

async function findAdminReviews({ includeSimulated, rating, maxRating, unreplied, limit, offset }, exec = db) {
  const conds = [];
  const params = [];
  if (!includeSimulated) conds.push('o.is_simulated = 0');
  if (rating !== null) {
    conds.push('r.rating = ?');
    params.push(rating);
  }
  if (maxRating !== null) {
    conds.push('r.rating <= ?');
    params.push(maxRating);
  }
  if (unreplied) conds.push("(r.admin_reply IS NULL OR r.admin_reply = '')");

  const fromSql = `FROM reviews r
     JOIN users u ON r.user_id = u.id
     JOIN products p ON r.product_id = p.id
     JOIN orders o ON r.order_id = o.id
     ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}`;

  const [countRows] = await exec.query(`SELECT COUNT(*) AS total ${fromSql}`, params);
  const [rows] = await exec.query(
    `SELECT r.*, u.full_name, p.name AS product_name, o.order_code, o.is_simulated
     ${fromSql} ORDER BY r.id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  return {
    rows,
    total: Number(countRows[0].total),
  };
}

async function findReviewById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM reviews WHERE id = ?', [id]);
  return rows[0] || null;
}

async function updateAdminReview(id, { status, admin_reply }, exec = db) {
  await exec.query('UPDATE reviews SET status = ?, admin_reply = ? WHERE id = ?', [status, admin_reply, id]);
}

async function findReviewSummaryById(id, exec = db) {
  const [rows] = await exec.query('SELECT rating, comment FROM reviews WHERE id = ?', [id]);
  return rows[0] || null;
}

async function deleteReviewById(id, exec = db) {
  await exec.query('DELETE FROM reviews WHERE id = ?', [id]);
}

module.exports = {
  findOrderAndProductForAlert,
  findCompletedOrderForCustomer,
  findProductInOrderSingle,
  findProductInOrderBox,
  findProductInOrderComboSnapshot,
  findProductInOrderComboLegacy,
  findExistingReview,
  createReview,
  findReviewByIdAndUser,
  updateCustomerReviewOnce,
  findAdminReviews,
  findReviewById,
  updateAdminReview,
  findReviewSummaryById,
  deleteReviewById,
};
