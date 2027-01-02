const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const analyticsController = require('./analytics.controller');

const router = express.Router();

// UC15 & UC24: Dashboard Analytics (FIX-01 real-data isolation, FIX-10 unified date basis, shipping subsidy, actual & pending refunds, per-product low-stock threshold)
router.get('/dashboard', requireAuth, requireRole('admin'), analyticsController.getDashboard);

// UC24: Low stock alerts (uses per-product low_stock_threshold by default, or explicit ?threshold=)
router.get('/low-stock', requireAuth, requireRole('admin'), analyticsController.getLowStock);

// UC24: Export revenue & profit report as CSV (respects include_simulated=0 default, date_basis & from/to)
router.get('/export-csv', requireAuth, requireRole('admin'), analyticsController.exportCsv);

module.exports = router;
