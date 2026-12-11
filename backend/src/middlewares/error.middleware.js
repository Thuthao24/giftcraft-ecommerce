const logger = require('../utils/logger');

class AppError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Không tìm thấy đường dẫn ${req.method} ${req.originalUrl}`,
  });
}

// AUD-13: Clean HTTP 409 / 400 mapping for MySQL & SQLite Unique / Foreign Key / Check constraint errors
function mapDatabaseError(err) {
  const code = err && err.code ? String(err.code) : '';
  const msg = err && err.message ? String(err.message) : '';
  if (code === 'ER_DUP_ENTRY' || msg.includes('UNIQUE constraint failed')) {
    return new AppError(409, 'Dữ liệu bị trùng lặp (SKU, mã voucher, mã combo, slug hoặc email đã tồn tại).');
  }
  if (code === 'ER_NO_REFERENCED_ROW_2' || code === 'ER_ROW_IS_REFERENCED_2' || msg.includes('FOREIGN KEY constraint failed')) {
    return new AppError(400, 'Tham chiếu dữ liệu không hợp lệ (danh mục, sản phẩm hoặc bản ghi liên kết không tồn tại).');
  }
  if (code === 'ER_CHECK_CONSTRAINT_VIOLATED' || msg.includes('CHECK constraint failed')) {
    return new AppError(400, 'Giá trị dữ liệu không thỏa mãn ràng buộc hợp lệ.');
  }
  return null;
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))) {
    return res.status(400).json({
      success: false,
      message: 'Dữ liệu JSON gửi lên không đúng định dạng.',
      ...(req.requestId ? { request_id: req.requestId } : {}),
    });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      message: 'Kích thước dữ liệu gửi lên vượt quá giới hạn cho phép (1MB).',
      ...(req.requestId ? { request_id: req.requestId } : {}),
    });
  }

  const mapped = !err.statusCode ? mapDatabaseError(err) : null;
  const effectiveErr = mapped || err;
  const status = effectiveErr.statusCode || effectiveErr.status || 500;
  const isAppError = effectiveErr instanceof AppError;
  if (status >= 500) {
    logger.error(isAppError ? 'Operational upstream/service error' : 'Unhandled server error', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      status,
      error: effectiveErr.message,
    });
  }
  res.status(status).json({
    success: false,
    message: status >= 500 && !isAppError ? 'Đã xảy ra lỗi hệ thống, vui lòng thử lại sau.' : effectiveErr.message,
    ...(req.requestId ? { request_id: req.requestId } : {}),
    ...(effectiveErr.details ? { details: effectiveErr.details } : {}),
  });
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
