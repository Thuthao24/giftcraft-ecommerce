const { expireUnpaidVnpayOrdersThrottled } = require('../modules/order/order.service');
const logger = require('../utils/logger');

// FIX-75: the cart shows live stock, so goods held by overdue VNPay orders are released first.
// Running this before the controller keeps the cart module from depending on the order module.
async function releaseExpiredOrders(req, res, next) {
  try {
    await expireUnpaidVnpayOrdersThrottled(60000);
  } catch (err) {
    logger.warn('Non-fatal unpaid VNPay expiry sweep failed before a cart request', { requestId: req.requestId, error: err.message });
  }
  next();
}

module.exports = { releaseExpiredOrders };
