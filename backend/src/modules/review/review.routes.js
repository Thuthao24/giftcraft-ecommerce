const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const reviewController = require('./review.controller');

const router = express.Router();

// UC06: Customer submit review (ONLY for COMPLETED order containing that product via single, custom box, or combo snapshot!)
router.post('/', requireAuth, reviewController.submitReview);

// FIX-24: Customer edits own review once within 7 days
router.put('/:id', requireAuth, reviewController.editReview);

// UC06 + FIX-24: Admin/staff list reviews with star / unreplied filters (simulated orders hidden by default)
router.get('/admin', requireAuth, requireRole('admin', 'staff'), reviewController.listAdminReviews);

// UC06: Admin hide/show or reply to review (AUD-12: strict enum validation)
router.patch('/admin/:id', requireAuth, requireRole('admin', 'staff'), reviewController.updateAdminReview);

// UC06: Admin delete review (with 404 check)
router.delete('/admin/:id', requireAuth, requireRole('admin'), reviewController.deleteAdminReview);

module.exports = router;
