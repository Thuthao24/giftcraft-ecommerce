const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const catalogController = require('./catalog.controller');

const router = express.Router();

// UC04 & UC05: Public storefront catalog
router.get('/categories', catalogController.listCategories);
router.get('/products', catalogController.listPublicProducts);
router.get('/products/:id', catalogController.getPublicProductDetail);
router.get('/testimonials', catalogController.listTestimonials);
router.post('/products/:id/stock-alert', catalogController.subscribeStockAlert);

// UC16 & UC17: Admin / staff catalog & inventory management
router.get('/admin/products', requireAuth, requireRole('admin', 'staff'), catalogController.listAdminProducts);
router.get('/admin/inventory-logs', requireAuth, requireRole('admin', 'staff'), catalogController.listInventoryLogs);
router.get('/admin/inventory-logs/export-csv', requireAuth, requireRole('admin', 'staff'), catalogController.exportInventoryLogsCsv);
router.post('/admin/categories', requireAuth, requireRole('admin'), catalogController.createAdminCategory);
router.post('/admin/products', requireAuth, requireRole('admin'), catalogController.createAdminProduct);
router.put('/admin/products/:id', requireAuth, requireRole('admin'), catalogController.updateAdminProduct);
router.post('/admin/products/:id/restock', requireAuth, requireRole('admin'), catalogController.restockAdminProduct);
router.delete('/admin/products/:id', requireAuth, requireRole('admin'), catalogController.deleteAdminProduct);

module.exports = router;
