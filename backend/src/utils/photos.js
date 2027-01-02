const { AppError } = require('../middlewares/error.middleware');
const { validateSafeUrl } = require('./sanitize');

const MAX_PHOTOS = 3;

/** Up to 3 photo links (uploaded here or pasted). Accepts a single link for older clients. */
function parsePhotoUrls(value, label) {
  const list = (Array.isArray(value) ? value : [value]).filter((v) => String(v || '').trim());
  if (list.length > MAX_PHOTOS) throw new AppError(400, `${label}: tối đa ${MAX_PHOTOS} ảnh.`);
  return list.map((v) => {
    const url = validateSafeUrl(v, label);
    if (url.length > 500) throw new AppError(400, `${label}: đường dẫn ảnh quá dài.`);
    return url;
  });
}

module.exports = { parsePhotoUrls };
