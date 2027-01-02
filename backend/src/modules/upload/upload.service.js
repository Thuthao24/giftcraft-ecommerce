const crypto = require('crypto');
const env = require('../../config/env');
const logger = require('../../utils/logger');
const { AppError } = require('../../middlewares/error.middleware');
const { logAdminAudit } = require('../../utils/auditLog');
const uploadRepository = require('./upload.repository');

// FIX-41: Render's free plan erases files on every restart, so photos live in the database.
// The browser shrinks them first; these limits keep the free database from filling up.
const MAX_BYTES = 800 * 1024;
const DAILY_LIMIT = { customer: 20, staff: 200, admin: 200 };
const UPLOAD_ID_RE = /\/api\/uploads\/([0-9a-f]{32})/gi;

// The file's own first bytes decide its type, never the name or header sent by the browser
function detectImageType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function extractUploadIds(value, targetSet) {
  if (!value) return;
  const text = String(value);
  UPLOAD_ID_RE.lastIndex = 0;
  let match;
  while ((match = UPLOAD_ID_RE.exec(text)) !== null) {
    targetSet.add(match[1].toLowerCase());
  }
}

async function cleanupOrphanUploads({ olderThanHours = 24 } = {}) {
  const hours = Number(olderThanHours);
  if (!Number.isFinite(hours) || hours < 0) {
    throw new AppError(400, 'older_than_hours phải là số >= 0.');
  }

  const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const candidates = await uploadRepository.findCandidatesOlderThan(cutoff);
  if (!candidates.length) {
    return { scanned_count: 0, deleted_count: 0, freed_bytes: 0 };
  }

  const referenced = new Set();
  const productRefs = await uploadRepository.findProductUploadRefs();
  for (const row of productRefs) {
    extractUploadIds(row.image_url, referenced);
    extractUploadIds(row.gallery_images_json, referenced);
  }

  const comboRefs = await uploadRepository.findComboUploadRefs();
  for (const row of comboRefs) {
    extractUploadIds(row.image_url, referenced);
  }

  const reviewRefs = await uploadRepository.findReviewUploadRefs();
  for (const row of reviewRefs) {
    extractUploadIds(row.image_url, referenced);
    extractUploadIds(row.image_urls_json, referenced);
  }

  const returnRefs = await uploadRepository.findReturnUploadRefs();
  for (const row of returnRefs) {
    extractUploadIds(row.evidence_url, referenced);
    extractUploadIds(row.evidence_urls_json, referenced);
  }

  const orphans = candidates.filter((row) => !referenced.has(String(row.id).toLowerCase()));
  let deletedCount = 0;
  let freedBytes = 0;

  for (let i = 0; i < orphans.length; i += 100) {
    const chunk = orphans.slice(i, i + 100);
    const ids = chunk.map((r) => r.id);
    const affectedRows = await uploadRepository.deleteUploadsByIds(ids);
    deletedCount += affectedRows;
    freedBytes += chunk.reduce((sum, r) => sum + Number(r.byte_size || 0), 0);
  }

  return {
    scanned_count: candidates.length,
    deleted_count: deletedCount,
    freed_bytes: freedBytes,
  };
}

let lastCleanupMs = 0;
let activeCleanupPromise = null;

async function cleanupOrphanUploadsThrottled(intervalMs = 60 * 60 * 1000) {
  const effectiveInterval = env.nodeEnv === 'test' ? 60 * 60 * 1000 : Math.max(0, Number(intervalMs) || 0);
  if (activeCleanupPromise) return activeCleanupPromise;
  const now = Date.now();
  if (effectiveInterval > 0 && now - lastCleanupMs < effectiveInterval) {
    return null;
  }
  lastCleanupMs = now;
  activeCleanupPromise = cleanupOrphanUploads({ olderThanHours: 24 }).finally(() => {
    activeCleanupPromise = null;
  });
  return activeCleanupPromise;
}

async function uploadPhoto(user, data) {
  const mime = Buffer.isBuffer(data) ? detectImageType(data) : null;
  if (!mime) throw new AppError(400, 'Chỉ nhận ảnh JPG, PNG hoặc WEBP.');

  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const recentCount = await uploadRepository.countRecentUploadsByUser(user.id, since);
  if (recentCount >= DAILY_LIMIT[user.role]) {
    throw new AppError(429, 'Bạn đã tải lên nhiều ảnh trong hôm nay. Vui lòng thử lại vào ngày mai.');
  }

  const id = crypto.randomBytes(16).toString('hex');
  await uploadRepository.insertUpload({
    id,
    userId: user.id,
    mimeType: mime,
    byteSize: data.length,
    data,
  });

  // Best-effort throttled orphan cleanup (non-fatal so uploads never fail because of maintenance)
  try {
    await cleanupOrphanUploadsThrottled();
  } catch (cleanupErr) {
    logger.warn('Non-fatal orphan upload cleanup failed during POST /api/uploads', {
      error: cleanupErr.message,
    });
  }

  return { url: `/api/uploads/${id}` };
}

async function adminCleanupOrphans(rawHours, actor) {
  const olderThanHours = Number(rawHours);
  if (!Number.isFinite(olderThanHours) || olderThanHours < 0) {
    throw new AppError(400, 'older_than_hours phải là số >= 0.');
  }

  const result = await cleanupOrphanUploads({ olderThanHours });
  await logAdminAudit({
    actor,
    action: 'UPLOAD_ORPHAN_CLEANUP',
    entityType: 'upload',
    summary: `Dọn ${result.deleted_count} ảnh mồ côi cũ hơn ${olderThanHours} giờ (giải phóng ${result.freed_bytes} bytes)`,
    after: { older_than_hours: olderThanHours, ...result },
  });

  return {
    message: `Đã dọn ${result.deleted_count} ảnh không còn được sử dụng.`,
    data: result,
  };
}

async function getUploadBinary(rawId) {
  const id = String(rawId);
  if (!/^[0-9a-f]{32}$/.test(id)) throw new AppError(404, 'Không tìm thấy ảnh.');
  const upload = await uploadRepository.findUploadById(id);
  if (!upload) throw new AppError(404, 'Không tìm thấy ảnh.');
  return {
    mimeType: upload.mime_type,
    buffer: Buffer.from(upload.data),
  };
}

module.exports = {
  MAX_BYTES,
  cleanupOrphanUploads,
  cleanupOrphanUploadsThrottled,
  uploadPhoto,
  adminCleanupOrphans,
  getUploadBinary,
};
