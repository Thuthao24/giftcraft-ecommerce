const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const auditController = require('./audit.controller');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

// GET /api/admin/audit-logs?action=&entity_type=&q=&page=1&limit=25
router.get('/', auditController.listAuditLogs);

module.exports = router;
