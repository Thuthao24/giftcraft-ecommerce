const uploadService = require('./upload.service');

async function uploadPhoto(req, res, next) {
  try {
    const data = await uploadService.uploadPhoto(req.user, req.body);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function adminCleanup(req, res, next) {
  try {
    const rawHours =
      req.body && req.body.older_than_hours !== undefined
        ? req.body.older_than_hours
        : req.query.older_than_hours !== undefined
          ? req.query.older_than_hours
          : 24;
    const result = await uploadService.adminCleanupOrphans(rawHours, req.user);
    res.json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function getPhoto(req, res, next) {
  try {
    const { mimeType, buffer } = await uploadService.getUploadBinary(req.params.id);
    res.set({
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'",
    });
    res.end(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  uploadPhoto,
  adminCleanup,
  getPhoto,
};
