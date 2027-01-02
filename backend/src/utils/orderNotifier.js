const db = require('../config/db');
const env = require('../config/env');
const logger = require('./logger');
const {
  sendOrderCreatedCustomerEmail,
  sendOrderShippingCustomerEmail,
  sendOrderCompletedCustomerEmail,
  sendOrderRefundCancelCustomerEmail,
  sendOrderUpdateCustomerEmail,
} = require('./mailer');

const SENDERS = {
  CREATED: sendOrderCreatedCustomerEmail,
  SHIPPING: sendOrderShippingCustomerEmail,
  COMPLETED: sendOrderCompletedCustomerEmail,
  CANCELLED: sendOrderRefundCancelCustomerEmail,
  REFUNDED: sendOrderRefundCancelCustomerEmail,
  DELIVERY_FAILED: sendOrderUpdateCustomerEmail,
  REDELIVERY: sendOrderUpdateCustomerEmail,
  UPDATED: sendOrderUpdateCustomerEmail,
  RETURN_APPROVED: sendOrderUpdateCustomerEmail,
  RETURN_REJECTED: sendOrderUpdateCustomerEmail,
  REPLACEMENT: sendOrderUpdateCustomerEmail,
};

/**
 * FIX-23: best-effort customer email for an order milestone.
 * Never throws and never delays the HTTP response: call it without awaiting, after the transaction commits.
 */
async function notifyCustomer(orderId, kind, extra = {}) {
  try {
    const [rows] = await db.query(
      `SELECT o.*, u.email AS customer_email, u.full_name AS customer_name
       FROM orders o JOIN users u ON o.user_id = u.id WHERE o.id = ?`,
      [orderId]
    );
    if (!rows.length || Number(rows[0].is_simulated) === 1) return;
    await SENDERS[kind]({
      to: rows[0].customer_email,
      customerName: rows[0].customer_name,
      order: rows[0],
      kind,
      ...extra,
    });
  } catch (err) {
    if (env.nodeEnv !== 'test') {
      logger.warn('Không gửi được email trạng thái đơn cho khách.', { orderId, kind, error: err.message });
    }
  }
}

/** Insert an admin bell notification inside the caller's transaction (or directly through db). */
async function createAdminNotification(exec, { type, orderId = null, orderCode = null, title, message, amount = 0 }) {
  await exec.query(
    `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    [type, orderId, orderCode, String(title).slice(0, 180), String(message).slice(0, 500), Number(amount || 0)]
  );
}

module.exports = { notifyCustomer, createAdminNotification };
