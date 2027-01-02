const express = require('express');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const uploadController = require('./upload.controller');
const {
  MAX_BYTES,
  cleanupOrphanUploads,
  cleanupOrphanUploadsThrottled,
} = require('./upload.service');

const router = express.Router();

const readPhoto = express.raw({ type: () => true, limit: MAX_BYTES });

router.post(
  '/',
  requireAuth,
  (req, res, next) =>
    readPhoto(req, res, (err) =>
      next(err?.type === 'entity.too.large' ? new AppError(413, 'Ảnh quá lớn. Vui lòng chọn ảnh khác hoặc chụp lại.') : err)
    ),
  uploadController.uploadPhoto
);

router.post('/admin/cleanup', requireAuth, requireRole('admin'), uploadController.adminCleanup);

// The 128-bit id works like an unguessable link; an <img> tag cannot send a login token
router.get('/:id', uploadController.getPhoto);

module.exports = router;
module.exports.cleanupOrphanUploads = cleanupOrphanUploads;
module.exports.cleanupOrphanUploadsThrottled = cleanupOrphanUploadsThrottled;
