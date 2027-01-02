const express = require('express');
const { requireAuth } = require('../../middlewares/auth.middleware');
const paymentController = require('./payment.controller');

const router = express.Router();

router.get('/vnpay/return', paymentController.vnpayReturn);
router.get('/vnpay/ipn', paymentController.vnpayIpn);
router.get('/vnpay/mode', paymentController.getVnpayMode);
router.get('/vnpay/session/:txnRef', requireAuth, paymentController.getVnpaySession);
router.post('/vnpay/sandbox-complete', requireAuth, paymentController.sandboxComplete);

module.exports = router;
