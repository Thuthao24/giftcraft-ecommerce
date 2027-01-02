const db = require('../../config/db');

async function findByTxnRefForUpdate(txnRef, exec = db) {
  const [rows] = await exec.query('SELECT * FROM payments WHERE txn_ref = ? FOR UPDATE', [txnRef]);
  return rows[0] || null;
}

async function findOtherSuccessByOrderId(orderId, excludePaymentId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id FROM payments WHERE order_id = ? AND id <> ? AND status = 'SUCCESS'",
    [orderId, excludePaymentId]
  );
  return rows;
}

async function findByOrderId(orderId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, txn_ref, provider, amount, status, response_code, created_at FROM payments WHERE order_id = ?',
    [orderId]
  );
  return rows;
}

async function findVnpayAttemptsByOrderId(orderId, exec = db) {
  const [rows] = await exec.query(
    "SELECT txn_ref, amount, status FROM payments WHERE order_id = ? AND provider = 'VNPAY' ORDER BY id DESC",
    [orderId]
  );
  return rows;
}

async function findPendingRefundIdsPrioritized(orderId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id FROM payments WHERE order_id = ? AND status = 'PENDING_REFUND' ORDER BY CASE WHEN response_code = 'DELIVERY_FAILED_PENDING_REFUND' THEN 0 ELSE 1 END, id",
    [orderId]
  );
  return rows;
}

async function getRefundSummaryByOrderId(orderId, exec = db) {
  const [rows] = await exec.query(
    "SELECT COALESCE(SUM(CASE WHEN status = 'PENDING_REFUND' THEN amount ELSE 0 END), 0) AS waiting, COUNT(CASE WHEN status = 'SUCCESS' THEN 1 END) AS kept FROM payments WHERE order_id = ?",
    [orderId]
  );
  return rows[0] || { waiting: 0, kept: 0 };
}

async function findVnpaySessionByTxnRef(txnRef, exec = db) {
  const [rows] = await exec.query(
    `SELECT p.txn_ref, p.amount, p.status AS payment_record_status,
            o.id AS order_id, o.user_id, o.order_code, o.status AS order_status, o.payment_status, o.created_at
     FROM payments p
     JOIN orders o ON p.order_id = o.id
     WHERE p.txn_ref = ? AND p.provider = 'VNPAY'`,
    [txnRef]
  );
  return rows[0] || null;
}

async function findVnpayPaymentWithOrder(txnRef, exec = db) {
  const [rows] = await exec.query(
    `SELECT p.*, o.user_id, o.order_code, o.status AS order_status, o.payment_status, o.created_at AS order_created_at
     FROM payments p JOIN orders o ON p.order_id = o.id
     WHERE p.txn_ref = ? AND p.provider = 'VNPAY'`,
    [txnRef]
  );
  return rows[0] || null;
}

async function createPayment({ orderId, txnRef, provider, amount, status, responseCode = null }, exec = db) {
  const [res] = await exec.query(
    'INSERT INTO payments (order_id, txn_ref, provider, amount, status, response_code) VALUES (?, ?, ?, ?, ?, ?)',
    [orderId, txnRef, provider, amount, status, responseCode]
  );
  return res.insertId;
}

async function createPendingVnpayAttempt({ orderId, txnRef, amount }, exec = db) {
  const [res] = await exec.query(
    "INSERT INTO payments (order_id, txn_ref, provider, amount, status) VALUES (?, ?, 'VNPAY', ?, 'PENDING')",
    [orderId, txnRef, amount]
  );
  return res.insertId;
}

async function markSuccessById({ id, providerTxnNo, responseCode = '00', rawPayload, setProviderVnpay = false }, exec = db) {
  if (setProviderVnpay) {
    await exec.query(
      "UPDATE payments SET provider = 'VNPAY', status = 'SUCCESS', provider_txn_no = ?, response_code = ?, raw_payload = ? WHERE id = ?",
      [providerTxnNo, responseCode, rawPayload, id]
    );
    return;
  }
  await exec.query(
    "UPDATE payments SET status = 'SUCCESS', provider_txn_no = ?, response_code = ?, raw_payload = ? WHERE id = ?",
    [providerTxnNo, responseCode, rawPayload, id]
  );
}

async function markSuccessSimpleById(id, responseCode = '00', exec = db) {
  await exec.query("UPDATE payments SET status = 'SUCCESS', response_code = ? WHERE id = ?", [responseCode, id]);
}

async function markFailedById({ id, providerTxnNo, responseCode, rawPayload }, exec = db) {
  await exec.query(
    "UPDATE payments SET status = 'FAILED', provider_txn_no = ?, response_code = ?, raw_payload = ? WHERE id = ?",
    [providerTxnNo, responseCode, rawPayload, id]
  );
}

async function markPendingRefundLateById({ id, providerTxnNo, rawPayload }, exec = db) {
  await exec.query(
    "UPDATE payments SET provider = 'VNPAY', status = 'PENDING_REFUND', provider_txn_no = ?, response_code = '00_LATE_PENDING_REFUND', raw_payload = ? WHERE id = ?",
    [providerTxnNo, rawPayload, id]
  );
}

async function failOtherPendingByOrderId(orderId, excludePaymentId, responseCode, exec = db) {
  await exec.query(
    "UPDATE payments SET status = 'FAILED', response_code = ? WHERE order_id = ? AND id <> ? AND status = 'PENDING'",
    [responseCode, orderId, excludePaymentId]
  );
}

async function failPendingByOrderId(orderId, responseCode, exec = db) {
  await exec.query(
    "UPDATE payments SET status = 'FAILED', response_code = ? WHERE order_id = ? AND status = 'PENDING'",
    [responseCode, orderId]
  );
}

async function markCodPaidByOrderId(orderId, exec = db) {
  await exec.query(
    "UPDATE payments SET status = 'SUCCESS', response_code = 'COD_PAID' WHERE order_id = ? AND provider = 'COD'",
    [orderId]
  );
}

async function markSuccessToPendingRefundByOrderId(orderId, responseCode, exec = db) {
  await exec.query(
    "UPDATE payments SET status = 'PENDING_REFUND', response_code = ? WHERE order_id = ? AND status = 'SUCCESS'",
    [responseCode, orderId]
  );
}

async function markRefundedManualByOrderId(orderId, keepsSale, exec = db) {
  await exec.query(
    `UPDATE payments SET status = 'REFUNDED', response_code = 'REFUNDED_MANUAL'
     WHERE order_id = ? AND status IN (${keepsSale ? "'PENDING_REFUND'" : "'PENDING_REFUND', 'SUCCESS'"})`,
    [orderId]
  );
}

async function convertPendingToCodByOrderId(orderId, exec = db) {
  const [res] = await exec.query(
    "UPDATE payments SET provider = 'COD', status = 'PENDING', response_code = 'SWITCHED_TO_COD' WHERE order_id = ? AND status = 'PENDING'",
    [orderId]
  );
  return res.affectedRows;
}

module.exports = {
  findByTxnRefForUpdate,
  findOtherSuccessByOrderId,
  findByOrderId,
  findVnpayAttemptsByOrderId,
  findPendingRefundIdsPrioritized,
  getRefundSummaryByOrderId,
  findVnpaySessionByTxnRef,
  findVnpayPaymentWithOrder,
  createPayment,
  createPendingVnpayAttempt,
  markSuccessById,
  markSuccessSimpleById,
  markFailedById,
  markPendingRefundLateById,
  failOtherPendingByOrderId,
  failPendingByOrderId,
  markCodPaidByOrderId,
  markSuccessToPendingRefundByOrderId,
  markRefundedManualByOrderId,
  convertPendingToCodByOrderId,
};
