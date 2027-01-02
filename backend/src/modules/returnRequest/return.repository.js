const db = require('../../config/db');

async function lockUserOrderForReturn(orderId, userId, exec = db) {
  const [rows] = await exec.query(
    'SELECT * FROM orders WHERE id = ? AND user_id = ? FOR UPDATE',
    [orderId, userId]
  );
  return rows[0] || null;
}

async function lockOrderById(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
  return rows[0] || null;
}

async function findActiveByOrderId(orderId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id FROM return_requests WHERE order_id = ? AND status IN ('PENDING', 'APPROVED', 'REFUNDED', 'REPLACED')",
    [orderId]
  );
  return rows;
}

async function countByOrderId(orderId, exec = db) {
  const [rows] = await exec.query('SELECT COUNT(*) AS n FROM return_requests WHERE order_id = ?', [orderId]);
  return Number(rows[0]?.n || 0);
}

async function findProductNameById(productId, exec = db) {
  const [rows] = await exec.query('SELECT name FROM products WHERE id = ?', [productId]);
  return rows[0] || null;
}

async function findProductNameAndCostById(productId, exec = db) {
  const [rows] = await exec.query('SELECT name, cost_price FROM products WHERE id = ?', [productId]);
  return rows[0] || null;
}

async function createReturnRequest(data, exec = db) {
  const [res] = await exec.query(
    `INSERT INTO return_requests (order_id, user_id, request_type, reason, faulty_items_json, evidence_url, evidence_urls_json, desired_resolution, bank_name, bank_account, bank_holder, status, refund_amount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
    [
      data.orderId,
      data.userId,
      data.requestType,
      data.reason,
      data.faultyItemsJson,
      data.evidenceUrl,
      data.evidenceUrlsJson,
      data.desiredResolution,
      data.bankName,
      data.bankAccount,
      data.bankHolder,
      data.refundAmount,
    ]
  );
  return res.insertId;
}

async function updateOrderStatus(orderId, status, exec = db) {
  await exec.query('UPDATE orders SET status = ? WHERE id = ?', [status, orderId]);
}

async function insertOrderStatusHistory({ orderId, status, locationNote, changedBy }, exec = db) {
  await exec.query(
    'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
    [orderId, status, locationNote, changedBy]
  );
}

async function findByUserId(userId, exec = db) {
  const [rows] = await exec.query(
    `SELECT rr.*, o.order_code FROM return_requests rr
     JOIN orders o ON rr.order_id = o.id
     WHERE rr.user_id = ? ORDER BY rr.id DESC`,
    [userId]
  );
  return rows;
}

async function updateBankDetails({ id, userId, bankName, bankAccount, bankHolder }, exec = db) {
  const [res] = await exec.query(
    `UPDATE return_requests SET bank_name = ?, bank_account = ?, bank_holder = ?
     WHERE id = ? AND user_id = ? AND status IN ('PENDING', 'APPROVED')`,
    [bankName, bankAccount, bankHolder, id, userId]
  );
  return res.affectedRows;
}

async function findOrderItemsPricing(orderId, exec = db) {
  const [rows] = await exec.query('SELECT product_id, unit_price, quantity FROM order_items WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderGiftBoxes(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderGiftBoxItemsPricing(orderGiftBoxId, exec = db) {
  const [rows] = await exec.query(
    'SELECT product_id, unit_price, quantity FROM order_gift_box_items WHERE order_gift_box_id = ?',
    [orderGiftBoxId]
  );
  return rows;
}

async function findOrderCombosPricing(orderId, exec = db) {
  const [rows] = await exec.query('SELECT id, unit_price, quantity FROM order_combos WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderComboItemsPricing(orderComboId, exec = db) {
  const [rows] = await exec.query(
    'SELECT product_id, unit_price, quantity FROM order_combo_items WHERE order_combo_id = ?',
    [orderComboId]
  );
  return rows;
}

async function listAdminReturnRequests(includeSimulated, exec = db) {
  const whereSql = includeSimulated ? '' : 'WHERE o.is_simulated = 0';
  const [rows] = await exec.query(
    `SELECT rr.*, o.order_code, o.total_amount, o.subtotal, o.discount_amount, o.payment_method, o.payment_status, o.refund_status, o.is_simulated,
            o.replacement_for_order_id, u.full_name, u.email, u.phone, ro.order_code AS replacement_order_code, ro.status AS replacement_order_status,
            ro.return_stock_pending AS replacement_return_pending
     FROM return_requests rr
     JOIN orders o ON rr.order_id = o.id
     JOIN users u ON rr.user_id = u.id
     LEFT JOIN orders ro ON rr.replacement_order_id = ro.id
     ${whereSql}
     ORDER BY rr.id DESC`
  );
  return rows;
}

async function addProductStock(productId, qty, exec = db) {
  await exec.query('UPDATE products SET stock = stock + ? WHERE id = ?', [qty, productId]);
}

async function insertInventoryLog({ productId, changeQty, reason, refOrderId, actorId }, exec = db) {
  await exec.query(
    'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
    [productId, changeQty, reason, refOrderId, actorId]
  );
}

async function markOrderStockRestored(orderId, exec = db) {
  await exec.query('UPDATE orders SET stock_restored = 1 WHERE id = ?', [orderId]);
}

async function lockById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM return_requests WHERE id = ? FOR UPDATE', [id]);
  return rows[0] || null;
}

async function findReplacementOrderStatus(replacementOrderId, exec = db) {
  const [rows] = await exec.query('SELECT status, return_stock_pending FROM orders WHERE id = ?', [replacementOrderId || 0]);
  return rows[0] || null;
}

async function createReplacementOrder(data, exec = db) {
  const [res] = await exec.query(
    `INSERT INTO orders (
      order_code, user_id, status, payment_method, payment_status, shipping_method_id, shipping_method_name,
      recipient_name, recipient_phone, shipping_address, hide_price, delivery_hub, delivery_date, delivery_time_slot,
      is_gift_for_other, sender_name, sender_phone, delivery_note, is_simulated, replacement_for_order_id
    ) VALUES (?, ?, 'CONFIRMED', ?, 'PAID', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.orderCode,
      data.userId,
      data.paymentMethod,
      data.shippingMethodId,
      data.shippingMethodName,
      data.recipientName,
      data.recipientPhone,
      data.shippingAddress,
      data.hidePrice,
      data.deliveryHub,
      data.deliveryDate,
      data.deliveryTimeSlot,
      data.isGiftForOther,
      data.senderName,
      data.senderPhone,
      data.deliveryNote,
      data.isSimulated,
      data.replacementForOrderId,
    ]
  );
  return res.insertId;
}

async function insertReplacementOrderItem({ orderId, productId, productName, unitCostPrice, quantity }, exec = db) {
  await exec.query(
    'INSERT INTO order_items (order_id, product_id, product_name, unit_price, unit_cost_price, quantity, line_total) VALUES (?, ?, ?, 0, ?, ?, 0)',
    [orderId, productId, productName, unitCostPrice, quantity]
  );
}

async function markReplaced({ id, replacementOrderId, adminNote, restocked, restockedItemsJson }, exec = db) {
  await exec.query(
    "UPDATE return_requests SET status = 'REPLACED', replacement_order_id = ?, refund_amount = 0, admin_note = ?, restocked = ?, restocked_items_json = ? WHERE id = ?",
    [replacementOrderId, adminNote, restocked, restockedItemsJson, id]
  );
}

async function findPaymentStatusesByOrderId(orderId, exec = db) {
  const [rows] = await exec.query('SELECT status FROM payments WHERE order_id = ?', [orderId]);
  return rows;
}

async function markOrderFullRefunded({ orderId, refundStatus, refundAmount, refundReference }, exec = db) {
  await exec.query(
    `UPDATE orders
     SET status = 'REFUNDED', payment_status = 'REFUNDED', refund_status = ?, refund_amount_actual = refund_amount_actual + ?, refund_reference = ?
     WHERE id = ?`,
    [refundStatus, refundAmount, refundReference, orderId]
  );
}

async function markPaymentsReturnRefunded(orderId, paidTwice, exec = db) {
  await exec.query(
    `UPDATE payments SET status = 'REFUNDED', response_code = 'RETURN_REFUND'
     WHERE order_id = ? AND status IN (${paidTwice ? "'SUCCESS'" : "'SUCCESS', 'PENDING_REFUND'"})`,
    [orderId]
  );
}

async function markOrderPartialRefunded({ orderId, refundAmount, refundReference }, exec = db) {
  await exec.query(
    `UPDATE orders
     SET status = 'COMPLETED', partial_refund_amount = ?, refund_reference = ?,
         refund_status = CASE WHEN refund_status = 'PENDING_REFUND' THEN refund_status ELSE 'PARTIAL_REFUNDED' END
     WHERE id = ?`,
    [refundAmount, refundReference, orderId]
  );
}

async function updateReturnRequestDecision(
  { id, status, resolution, refundAmount, adminNote, restocked, refundReference, restockedItemsJson },
  exec = db
) {
  await exec.query(
    'UPDATE return_requests SET status = ?, resolution = ?, refund_amount = ?, admin_note = ?, restocked = ?, refund_reference = ?, restocked_items_json = ? WHERE id = ?',
    [status, resolution, refundAmount, adminNote, restocked, refundReference, restockedItemsJson, id]
  );
}

module.exports = {
  lockUserOrderForReturn,
  lockOrderById,
  findActiveByOrderId,
  countByOrderId,
  findProductNameById,
  findProductNameAndCostById,
  createReturnRequest,
  updateOrderStatus,
  insertOrderStatusHistory,
  findByUserId,
  updateBankDetails,
  findOrderItemsPricing,
  findOrderGiftBoxes,
  findOrderGiftBoxItemsPricing,
  findOrderCombosPricing,
  findOrderComboItemsPricing,
  listAdminReturnRequests,
  addProductStock,
  insertInventoryLog,
  markOrderStockRestored,
  lockById,
  findReplacementOrderStatus,
  createReplacementOrder,
  insertReplacementOrderItem,
  markReplaced,
  findPaymentStatusesByOrderId,
  markOrderFullRefunded,
  markPaymentsReturnRefunded,
  markOrderPartialRefunded,
  updateReturnRequestDecision,
};
