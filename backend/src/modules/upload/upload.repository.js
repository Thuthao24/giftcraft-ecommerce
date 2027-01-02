const db = require('../../config/db');

async function findCandidatesOlderThan(cutoff, exec = db) {
  const [rows] = await exec.query('SELECT id, byte_size FROM uploads WHERE created_at <= ?', [cutoff]);
  return rows;
}

async function findProductUploadRefs(exec = db) {
  const [rows] = await exec.query(
    "SELECT image_url, gallery_images_json FROM products WHERE image_url LIKE '%/api/uploads/%' OR gallery_images_json LIKE '%/api/uploads/%'"
  );
  return rows;
}

async function findComboUploadRefs(exec = db) {
  const [rows] = await exec.query("SELECT image_url FROM combos WHERE image_url LIKE '%/api/uploads/%'");
  return rows;
}

async function findReviewUploadRefs(exec = db) {
  const [rows] = await exec.query(
    "SELECT image_url, image_urls_json FROM reviews WHERE image_url LIKE '%/api/uploads/%' OR image_urls_json LIKE '%/api/uploads/%'"
  );
  return rows;
}

async function findReturnUploadRefs(exec = db) {
  const [rows] = await exec.query(
    "SELECT evidence_url, evidence_urls_json FROM return_requests WHERE evidence_url LIKE '%/api/uploads/%' OR evidence_urls_json LIKE '%/api/uploads/%'"
  );
  return rows;
}

async function deleteUploadsByIds(ids, exec = db) {
  if (!ids.length) return 0;
  const placeholders = ids.map(() => '?').join(', ');
  const [delRes] = await exec.query(`DELETE FROM uploads WHERE id IN (${placeholders})`, ids);
  return Number(delRes.affectedRows || 0);
}

async function countRecentUploadsByUser(userId, since, exec = db) {
  const [rows] = await exec.query(
    'SELECT COUNT(*) AS n FROM uploads WHERE user_id = ? AND created_at >= ?',
    [userId, since]
  );
  return Number(rows[0].n);
}

async function insertUpload({ id, userId, mimeType, byteSize, data }, exec = db) {
  await exec.query('INSERT INTO uploads (id, user_id, mime_type, byte_size, data) VALUES (?, ?, ?, ?, ?)', [
    id,
    userId,
    mimeType,
    byteSize,
    data,
  ]);
}

async function findUploadById(id, exec = db) {
  const [rows] = await exec.query('SELECT mime_type, data FROM uploads WHERE id = ?', [id]);
  return rows[0] || null;
}

module.exports = {
  findCandidatesOlderThan,
  findProductUploadRefs,
  findComboUploadRefs,
  findReviewUploadRefs,
  findReturnUploadRefs,
  deleteUploadsByIds,
  countRecentUploadsByUser,
  insertUpload,
  findUploadById,
};
