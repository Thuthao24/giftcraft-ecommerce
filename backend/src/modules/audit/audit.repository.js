const db = require('../../config/db');

async function findAuditLogs({ action, entityType, q, limit, offset }, exec = db) {
  const conds = [];
  const params = [];

  if (action) {
    conds.push('action = ?');
    params.push(action);
  }
  if (entityType) {
    conds.push('entity_type = ?');
    params.push(entityType);
  }
  if (q) {
    conds.push(
      "(LOWER(summary) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(actor_email) LIKE ? OR LOWER(action) LIKE ? OR LOWER(entity_type) LIKE ? OR LOWER(COALESCE(entity_id, '')) LIKE ?)"
    );
    const kw = `%${q}%`;
    params.push(kw, kw, kw, kw, kw, kw);
  }

  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [countRows] = await exec.query(
    `SELECT COUNT(*) AS total FROM admin_audit_logs ${whereSql}`,
    params
  );
  const [rows] = await exec.query(
    `SELECT id, actor_id, actor_name, actor_email, action, entity_type, entity_id, summary, before_json, after_json, created_at
     FROM admin_audit_logs
     ${whereSql}
     ORDER BY id DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  return {
    rows,
    total: Number(countRows[0].total || 0),
  };
}

module.exports = {
  findAuditLogs,
};
