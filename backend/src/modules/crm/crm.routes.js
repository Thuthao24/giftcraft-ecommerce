const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const crmController = require('./crm.controller');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

// UC20 + FIX-25: CRM list with search, tier filter and pagination (FIX-01 hides simulated users/orders by default)
router.get('/customers', crmController.listCustomers);

// FIX-25: order history of one customer
router.get('/customers/:id/orders', crmController.listCustomerOrders);

// Admin lock / unlock customer account (revokes JWT immediately when locked + 404 check)
router.patch('/customers/:id/lock', crmController.setCustomerLock);

// FIX-29: packing staff accounts. Only customer <-> staff; admin accounts can never be changed here.
router.get('/staff', crmController.listStaff);
router.patch('/staff', crmController.updateStaffRole);

module.exports = router;
