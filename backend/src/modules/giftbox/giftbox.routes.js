const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const giftboxController = require('./giftbox.controller');

const router = express.Router();

// UC07 & UC08: Public builder options & live preview
router.get('/options', giftboxController.getOptions);
router.post('/preview', giftboxController.preview);

// Public combos & combo detail
router.get('/combos', giftboxController.listCombos);
router.get('/combos/:id', giftboxController.getComboDetail);

// UC16: Admin combo management
router.get('/admin/combos', requireAuth, requireRole('admin'), giftboxController.listAdminCombos);
router.post('/admin/combos', requireAuth, requireRole('admin'), giftboxController.createAdminCombo);
router.patch('/admin/combos/:id', requireAuth, requireRole('admin'), giftboxController.updateAdminCombo);

module.exports = router;
