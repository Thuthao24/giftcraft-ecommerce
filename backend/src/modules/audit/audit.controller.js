const auditService = require('./audit.service');

async function listAuditLogs(req, res, next) {
  try {
    const { data, pagination } = await auditService.listAuditLogs(req.query);
    res.json({
      success: true,
      data,
      pagination,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listAuditLogs,
};
