const db = require('../config/db');
const logger = require('./logger');

function safeSerialize(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value.slice(0, 8000);
  try {
    return JSON.stringify(value).slice(0, 8000);
  } catch (_) {
    return null;
  }
}

async function logAdminAudit(
  {
    actor = null,
    action,
    entityType,
    entityId = null,
    summary = '',
    before = null,
    after = null,
  },
  exec = db
) {
  if (!action || !entityType) return null;
  try {
    const actorId = actor && actor.id ? Number(actor.id) : null;
    const actorName = actor && actor.full_name ? String(actor.full_name).slice(0, 120) : '';
    const actorEmail = actor && actor.email ? String(actor.email).slice(0, 160) : '';
    const cleanAction = String(action).trim().slice(0, 64);
    const cleanEntityType = String(entityType).trim().slice(0, 40);
    const cleanEntityId =
      entityId !== undefined && entityId !== null && String(entityId).trim() !== ''
        ? String(entityId).trim().slice(0, 64)
        : null;
    const cleanSummary = String(summary || '').trim().slice(0, 500);
    const beforeJson = safeSerialize(before);
    const afterJson = safeSerialize(after);

    const [res] = await exec.query(
      `INSERT INTO admin_audit_logs (
        actor_id, actor_name, actor_email, action, entity_type, entity_id, summary, before_json, after_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actorId, actorName, actorEmail, cleanAction, cleanEntityType, cleanEntityId, cleanSummary, beforeJson, afterJson]
    );
    return res.insertId || null;
  } catch (err) {
    logger.warn('Failed to write admin audit log', {
      action,
      entityType,
      entityId,
      error: err.message,
    });
    return null;
  }
}

module.exports = {
  logAdminAudit,
};
