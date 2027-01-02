const auditRepository = require('./audit.repository');

async function listAuditLogs(query = {}) {
  const action = String(query.action || '').trim();
  const entityType = String(query.entity_type || '').trim();
  const q = String(query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Math.trunc(Number(query.limit) || 25), 1), 100);
  const page = Math.max(Math.trunc(Number(query.page) || 1), 1);
  const offset = (page - 1) * limit;

  const { rows, total } = await auditRepository.findAuditLogs({
    action,
    entityType,
    q,
    limit,
    offset,
  });

  return {
    data: rows,
    pagination: {
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    },
  };
}

module.exports = {
  listAuditLogs,
};
