const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const settingsController = require('./settings.controller');

const router = express.Router();

// Nothing in these settings is secret: the checkout page needs them to offer only what the shop can do
router.get('/', settingsController.getSettings);

router.put('/', requireAuth, requireRole('admin'), settingsController.updateSettings);

module.exports = router;
