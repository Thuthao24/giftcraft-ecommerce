const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const shippingController = require('./shipping.controller');

const router = express.Router();

// Public shipping methods (optional ?hub=Ho Chi Minh filter)
router.get('/methods', shippingController.listPublicMethods);

// Calculate shipping preview (FIX-06: supports net post-discount subtotal directly or via discount_amount)
router.post('/calculate', shippingController.calculateShipping);

// UC22: Admin CRUD shipping methods
router.get('/admin/methods', requireAuth, requireRole('admin'), shippingController.listAdminMethods);
router.post('/admin/methods', requireAuth, requireRole('admin'), shippingController.createMethod);

// AUD-12: Validate non-negative fee & threshold on update
router.put('/admin/methods/:id', requireAuth, requireRole('admin'), shippingController.updateMethod);

module.exports = router;
