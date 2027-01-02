const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const returnController = require('./return.controller');

const router = express.Router();

router.post('/', requireAuth, returnController.createReturnRequest);
router.get('/my', requireAuth, returnController.listMyReturnRequests);
router.put('/:id/bank', requireAuth, returnController.updateReturnBank);
router.get('/admin', requireAuth, requireRole('admin'), returnController.listAdminReturnRequests);
router.post('/admin/:id/replacement', requireAuth, requireRole('admin'), returnController.createReplacementOrder);
router.patch('/admin/:id', requireAuth, requireRole('admin'), returnController.processAdminReturnRequest);

module.exports = router;
