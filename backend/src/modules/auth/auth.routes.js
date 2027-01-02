const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const authController = require('./auth.controller');

const router = express.Router();

// Public email sending status (exposes zero secrets)
router.get('/email-config-status', authController.getEmailConfigStatus);

// Admin-only live email connectivity verification & optional test email send
router.post('/admin/test-smtp', requireAuth, requireRole('admin'), authController.testSmtp);

// Registration OTP & account creation
router.post('/register/request-otp', authController.requestRegisterOtp);
router.post('/register/resend-otp', authController.resendRegisterOtp);
router.post('/register/verify-otp', authController.verifyRegisterOtp);
router.post('/register', authController.register);

// Authentication & session
router.post('/login', authController.login);
router.post('/logout', requireAuth, authController.logout);
router.get('/me', requireAuth, authController.getMe);

// FIX-21: Address book
router.get('/addresses', requireAuth, authController.listAddresses);
router.post('/addresses', requireAuth, authController.createAddress);
router.put('/addresses/:id', requireAuth, authController.updateAddress);
router.delete('/addresses/:id', requireAuth, authController.deleteAddress);

// Profile & password management
router.put('/profile', requireAuth, authController.updateProfile);
router.put('/password', requireAuth, authController.changePassword);

// FIX-12: Forgot Password via 6-digit Gmail OTP
router.post('/forgot-password/request-otp', authController.requestForgotPasswordOtp);
router.post('/forgot-password/reset', authController.resetForgotPassword);

module.exports = router;
