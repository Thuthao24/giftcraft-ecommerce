const orderService = require('./order.service');

async function createOrder(req, res, next) {
  try {
    const idempotencyKey = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']).slice(0, 80) : null;
    const result = await orderService.createOrder({
      user: req.user,
      body: req.body,
      idempotencyKey,
      ipAddr: req.headers['x-forwarded-for'] || req.ip || '127.0.0.1',
      frontendOrigin: req.headers.origin || '',
    });
    res.status(result.statusCode).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function listMyOrders(req, res, next) {
  try {
    const data = await orderService.listMyOrders(req.user.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getAdminNotifications(req, res, next) {
  try {
    const data = await orderService.getAdminNotifications(req.query.limit);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    await orderService.markAllNotificationsRead();
    res.json({ success: true, message: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
  } catch (err) {
    next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    await orderService.markNotificationRead(req.params.notifId);
    res.json({ success: true, message: 'Đã đánh dấu đã đọc.' });
  } catch (err) {
    next(err);
  }
}

async function expireUnpaid(req, res, next) {
  try {
    const expired = await orderService.triggerExpireUnpaidVnpayOrders();
    res.json({
      success: true,
      message: `Đã tự động hủy và hoàn kho ${expired} đơn VNPay quá hạn 15 phút.`,
      data: { expired_count: expired },
    });
  } catch (err) {
    next(err);
  }
}

async function listAdminOrders(req, res, next) {
  try {
    const result = await orderService.listAdminOrders({ query: req.query, userRole: req.user.role });
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (err) {
    next(err);
  }
}

async function updateAdminOrderStatus(req, res, next) {
  try {
    const updated = await orderService.updateAdminOrderStatus({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Cập nhật đơn hàng thành công.', data: updated });
  } catch (err) {
    next(err);
  }
}

async function confirmReturnReceipt(req, res, next) {
  try {
    const result = await orderService.confirmReturnReceipt({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({
      success: true,
      message: 'Đã xác nhận nhận hàng hoàn về kho thành công.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function redeliverOrder(req, res, next) {
  try {
    const updated = await orderService.redeliverOrder({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Đã hẹn giao lại và báo cho khách qua email.', data: updated });
  } catch (err) {
    next(err);
  }
}

async function updateAdminOrderDetails(req, res, next) {
  try {
    const updated = await orderService.updateAdminOrderDetails({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Đã lưu thay đổi và báo cho khách qua email.', data: updated });
  } catch (err) {
    next(err);
  }
}

async function completeOrderRefund(req, res, next) {
  try {
    const updated = await orderService.completeOrderRefund({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({
      success: true,
      message: 'Đã xác nhận hoàn tiền thành công.',
      data: updated,
    });
  } catch (err) {
    next(err);
  }
}

async function retryOrderPayment(req, res, next) {
  try {
    const data = await orderService.retryOrderPayment({
      rawOrderId: req.params.id,
      user: req.user,
      ipAddr: req.headers['x-forwarded-for'] || req.ip || '127.0.0.1',
      frontendOrigin: req.headers.origin || '',
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function switchOrderToCod(req, res, next) {
  try {
    const updated = await orderService.switchOrderToCod({
      rawOrderId: req.params.id,
      user: req.user,
    });
    res.json({
      success: true,
      message: 'Đã chuyển đơn hàng sang thanh toán khi nhận hàng (COD) thành công.',
      data: updated,
    });
  } catch (err) {
    next(err);
  }
}

async function reorderIntoCart(req, res, next) {
  try {
    const result = await orderService.reorderIntoCart({
      rawOrderId: req.params.id,
      user: req.user,
    });
    res.json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function getOrderDetail(req, res, next) {
  try {
    const data = await orderService.getOrderDetail({
      rawOrderId: req.params.id,
      user: req.user,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function cancelOrder(req, res, next) {
  try {
    const updated = await orderService.cancelOrder({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Đã hủy đơn hàng và hoàn kho thành công.', data: updated });
  } catch (err) {
    next(err);
  }
}

async function updateRefundBank(req, res, next) {
  try {
    await orderService.updateRefundBank({
      rawOrderId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Đã lưu tài khoản nhận tiền hoàn.' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createOrder,
  listMyOrders,
  getAdminNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  expireUnpaid,
  listAdminOrders,
  updateAdminOrderStatus,
  confirmReturnReceipt,
  redeliverOrder,
  updateAdminOrderDetails,
  completeOrderRefund,
  retryOrderPayment,
  switchOrderToCod,
  reorderIntoCart,
  getOrderDetail,
  cancelOrder,
  updateRefundBank,
};
