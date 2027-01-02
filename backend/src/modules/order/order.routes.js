const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const orderController = require('./order.controller');

const router = express.Router();

// FIX-29: packing staff can process orders; refunds and everything financial stay admin-only
const requireStaff = requireRole('admin', 'staff');

router.post('/', requireAuth, orderController.createOrder);
router.get('/my', requireAuth, orderController.listMyOrders);

router.get('/admin/notifications', requireAuth, requireStaff, orderController.getAdminNotifications);
router.patch('/admin/notifications/read-all', requireAuth, requireStaff, orderController.markAllNotificationsRead);
router.patch('/admin/notifications/:notifId/read', requireAuth, requireStaff, orderController.markNotificationRead);
router.post('/admin/expire-unpaid', requireAuth, requireRole('admin'), orderController.expireUnpaid);
router.get('/admin/all', requireAuth, requireStaff, orderController.listAdminOrders);
router.patch('/admin/:id/status', requireAuth, requireStaff, orderController.updateAdminOrderStatus);
router.post('/admin/:id/confirm-return-receipt', requireAuth, requireStaff, orderController.confirmReturnReceipt);
router.post('/admin/:id/redeliver', requireAuth, requireStaff, orderController.redeliverOrder);
router.patch('/admin/:id/details', requireAuth, requireStaff, orderController.updateAdminOrderDetails);
router.post('/admin/:id/complete-refund', requireAuth, requireRole('admin'), orderController.completeOrderRefund);

router.post('/:id/retry-payment', requireAuth, orderController.retryOrderPayment);
router.post('/:id/switch-to-cod', requireAuth, orderController.switchOrderToCod);
router.post('/:id/reorder', requireAuth, orderController.reorderIntoCart);
router.get('/:id', requireAuth, orderController.getOrderDetail);
router.post('/:id/cancel', requireAuth, orderController.cancelOrder);
router.put('/:id/refund-bank', requireAuth, orderController.updateRefundBank);

module.exports = router;
