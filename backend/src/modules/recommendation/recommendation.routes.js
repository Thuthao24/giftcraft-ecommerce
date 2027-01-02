const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const recommendationController = require('./recommendation.controller');

const router = express.Router();

// UC09: Rule-based gift recommendation (No AI; AUD-07 Fixed: excludes combos with out-of-stock/inactive components)
router.post('/suggest', recommendationController.suggest);

// UC23: Admin list recommendation rules
router.get('/admin/rules', requireAuth, requireRole('admin'), recommendationController.listRules);

// UC23: Admin create recommendation rule
router.post('/admin/rules', requireAuth, requireRole('admin'), recommendationController.createRule);

// UC23 + FIX-29: Admin edit any rule field or toggle it
router.patch('/admin/rules/:id', requireAuth, requireRole('admin'), recommendationController.updateRule);

// FIX-29: Admin delete rule
router.delete('/admin/rules/:id', requireAuth, requireRole('admin'), recommendationController.deleteRule);

module.exports = router;
