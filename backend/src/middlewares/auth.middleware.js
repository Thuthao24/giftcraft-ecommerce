const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../config/db');
const { AppError } = require('./error.middleware');

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) {
      throw new AppError(401, 'Vui lòng đăng nhập để thực hiện thao tác này.');
    }
    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch (_) {
      throw new AppError(401, 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.');
    }

    const [rows] = await db.query(
      'SELECT id, full_name, email, phone, default_address, role, email_verified, is_locked, token_version FROM users WHERE id = ?',
      [payload.id]
    );
    if (!rows.length) {
      throw new AppError(401, 'Tài khoản không tồn tại.');
    }
    if (rows[0].is_locked) {
      throw new AppError(403, 'Tài khoản của bạn đã bị khóa.');
    }
    // AUD-12: Verify JWT token_version matches current DB token_version (revokes logged-out / password-changed tokens!)
    if (Number(payload.tv ?? 0) !== Number(rows[0].token_version || 0)) {
      throw new AppError(401, 'Phiên đăng nhập đã bị thu hồi. Vui lòng đăng nhập lại.');
    }

    const { token_version, ...safeUser } = rows[0];
    req.user = safeUser;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'Vui lòng đăng nhập.'));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError(403, 'Bạn không có quyền truy cập chức năng này.'));
    }
    return next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
};
