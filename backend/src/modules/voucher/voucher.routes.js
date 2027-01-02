const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const voucherController = require('./voucher.controller');

const router = express.Router();

// Public CLAIMABLE voucher warehouse (NEVER exposes secret MANUAL_CODE vouchers!)
router.get('/public', voucherController.listPublic);

// Customer Voucher Wallet: list saved/used vouchers with multi-use remaining info & auto-best ranking (AUD-09)
router.get('/my-wallet', requireAuth, voucherController.getMyWallet);

// Customer claims (saves) a public CLAIMABLE voucher into Wallet (Concurrency-safe!)
router.post('/:id/claim', requireAuth, voucherController.claim);

// UC11: Validate voucher (supports BOTH saved wallet vouchers and manual secret codes)
router.post('/validate', requireAuth, voucherController.validate);

// UC19: Admin list all vouchers with computed real-time status
router.get('/admin', requireAuth, requireRole('admin'), voucherController.listAdmin);

// UC19: Admin create voucher with full Shopee/Lazada validation (AUD-09)
router.post('/admin', requireAuth, requireRole('admin'), voucherController.createAdmin);

// UC19: Admin lock/unlock voucher manually (AUD-09: persists is_manually_locked flag + 404 check)
router.patch('/admin/:id', requireAuth, requireRole('admin'), voucherController.updateAdmin);

module.exports = router;
