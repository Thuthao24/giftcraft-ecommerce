const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../../config/db');
const env = require('../../config/env');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');
const { buildLoyaltyStats } = require('../../utils/loyalty');
const {
  isSmtpConfigured,
  sendRegistrationOtpEmail,
  sendPasswordResetOtpEmail,
  verifySmtpConnection,
  sendTestDiagnosticEmail,
} = require('../../utils/mailer');

const router = express.Router();

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const OTP_EXPIRES_MINUTES = 10;
const OTP_EXPIRES_SECONDS = OTP_EXPIRES_MINUTES * 60;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;

function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role, tv: Number(user.token_version || 0) }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

function toSqlUtc(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

function parseUtcMs(ts) {
  if (!ts) return 0;
  if (ts instanceof Date) return ts.getTime();
  const str = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    return Date.parse(str.replace(' ', 'T') + 'Z');
  }
  return Date.parse(str);
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(email, otpCode, purpose = 'REGISTER') {
  const prefix = purpose === 'REGISTER' ? 'register' : String(purpose).toLowerCase();
  return crypto
    .createHash('sha256')
    .update(`${prefix}:${String(email).toLowerCase()}:${String(otpCode)}:${env.jwtSecret}`)
    .digest('hex');
}

function verifyOtpHash(email, otpCode, storedHash, purpose = 'REGISTER') {
  const expected = hashOtp(email, otpCode, purpose);
  const actual = String(storedHash || '');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function normalizeAndValidatePhone(rawPhone, { required = false } = {}) {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) {
    if (required) {
      throw new AppError(400, 'Vui lòng nhập số điện thoại để đăng ký tài khoản.');
    }
    return '';
  }
  const compact = trimmed.replace(/[\s.-]/g, '');
  if (!/^\+?\d{9,15}$/.test(compact) || (compact.startsWith('0') && (compact.length < 10 || compact.length > 11))) {
    throw new AppError(400, 'Số điện thoại không hợp lệ (cần đúng định dạng 10–11 chữ số, VD: 0912345678).');
  }
  return compact;
}

async function verifyOtpAndCreateUser({ email, otpCode }) {
  const normalizedEmail = normalizeEmail(email);
  const cleanOtp = String(otpCode || '').replace(/\s+/g, '');

  if (!isValidEmail(normalizedEmail)) {
    throw new AppError(400, 'Địa chỉ email không hợp lệ.');
  }
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new AppError(400, 'Mã xác thực phải gồm đúng 6 chữ số.');
  }

  const outcome = await db.withTransaction(async (tx) => {
    const [pendingRows] = await tx.query(
      `SELECT * FROM email_verifications
       WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [normalizedEmail]
    );

    if (!pendingRows.length) {
      return {
        ok: false,
        status: 400,
        message: 'Không tìm thấy mã xác thực hợp lệ hoặc mã đã được sử dụng. Vui lòng yêu cầu gửi mã mới.',
      };
    }

    const record = pendingRows[0];
    const nowMs = Date.now();
    const maxAttempts = Number(record.max_attempts || OTP_MAX_ATTEMPTS);

    if (parseUtcMs(record.expires_at) <= nowMs) {
      return {
        ok: false,
        status: 400,
        message: 'Mã xác thực đã hết hạn (quá 10 phút). Vui lòng bấm "Gửi lại mã" để nhận mã mới.',
      };
    }

    if (Number(record.attempts || 0) >= maxAttempts) {
      return {
        ok: false,
        status: 429,
        message: `Bạn đã nhập sai mã quá ${maxAttempts} lần. Mã hiện tại đã bị khóa, vui lòng bấm "Gửi lại mã".`,
      };
    }

    const matched = verifyOtpHash(normalizedEmail, cleanOtp, record.otp_hash);
    if (!matched) {
      const nextAttempts = Number(record.attempts || 0) + 1;
      await tx.query('UPDATE email_verifications SET attempts = ? WHERE id = ?', [nextAttempts, record.id]);
      const remaining = Math.max(0, maxAttempts - nextAttempts);
      if (remaining === 0) {
        return {
          ok: false,
          status: 429,
          message: `Bạn đã nhập sai mã quá ${maxAttempts} lần. Mã hiện tại đã bị khóa, vui lòng bấm "Gửi lại mã".`,
        };
      }
      return {
        ok: false,
        status: 400,
        message: `Mã xác thực không chính xác (còn ${remaining} lần thử).`,
      };
    }

    // Re-check duplicate email inside transaction to prevent concurrent race condition
    const [existingUsers] = await tx.query('SELECT id FROM users WHERE email = ? FOR UPDATE', [normalizedEmail]);
    const nowSql = toSqlUtc(nowMs);
    if (existingUsers.length) {
      await tx.query(
        `UPDATE email_verifications SET consumed_at = ?
         WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL`,
        [nowSql, normalizedEmail]
      );
      return {
        ok: false,
        status: 409,
        message: 'Email này đã được đăng ký. Vui lòng đăng nhập.',
      };
    }

    const [insertRes] = await tx.query(
      `INSERT INTO users (full_name, email, password_hash, phone, default_address, role, email_verified, token_version)
       VALUES (?, ?, ?, ?, ?, 'customer', 1, 0)`,
      [record.full_name, normalizedEmail, record.password_hash, record.phone || '', record.default_address || '']
    );

    await tx.query(
      `UPDATE email_verifications SET consumed_at = ?
       WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL`,
      [nowSql, normalizedEmail]
    );

    const user = {
      id: insertRes.insertId,
      full_name: record.full_name,
      email: normalizedEmail,
      phone: record.phone || '',
      default_address: record.default_address || '',
      role: 'customer',
      email_verified: true,
    };
    const token = signToken({ ...user, token_version: 0 });
    return { ok: true, user, token };
  });

  if (!outcome.ok) {
    throw new AppError(outcome.status, outcome.message);
  }
  return outcome;
}

// Public email SMTP status (exposes zero secrets)
router.get('/email-config-status', (req, res) => {
  res.json({
    success: true,
    data: {
      smtp_configured: isSmtpConfigured(),
      provider: 'Gmail SMTP',
      otp_expires_seconds: OTP_EXPIRES_SECONDS,
      resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
    },
  });
});

// Admin-only Gmail SMTP live connectivity verification & optional test email send
router.post('/admin/test-smtp', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const testEmail = normalizeEmail(req.body?.test_email);
    if (testEmail) {
      if (!isValidEmail(testEmail)) {
        throw new AppError(400, 'Địa chỉ email nhận thử nghiệm không hợp lệ.');
      }
      const sent = await sendTestDiagnosticEmail({ to: testEmail });
      return res.json({
        success: true,
        message: `Đã gửi email kiểm tra thành công tới ${testEmail}. Vui lòng kiểm tra hộp thư Gmail (kể cả Thư rác/Quảng cáo).`,
        data: sent,
      });
    }

    const verified = await verifySmtpConnection();
    return res.json({
      success: true,
      message: `Kết nối Gmail SMTP (${verified.host}:${verified.port_used}) hoạt động bình thường.`,
      data: verified,
    });
  } catch (err) {
    next(err);
  }
});

// Step 1 of Registration: Validate info, save hashed pending verification, send 6-digit Gmail OTP
router.post('/register/request-otp', async (req, res, next) => {
  try {
    const fullName = sanitizePlainText(req.body.full_name || '', { rejectHtml: true, fieldLabel: 'Họ tên' });
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || '');
    const phone = normalizeAndValidatePhone(req.body.phone, { required: true });
    const defaultAddress = sanitizePlainText(req.body.default_address || '', { maxLength: 255 });

    if (!fullName || fullName.length < 2 || fullName.length > 120) {
      throw new AppError(400, 'Họ tên phải có từ 2 đến 120 ký tự.');
    }
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }
    if (password.length < 6 || password.length > 128) {
      throw new AppError(400, 'Mật khẩu phải có từ 6 đến 128 ký tự.');
    }

    const [exists] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exists.length) {
      throw new AppError(409, 'Email này đã được đăng ký. Vui lòng đăng nhập.');
    }

    // Enforce 60-second resend cooldown per email
    const [recent] = await db.query(
      `SELECT id, last_sent_at FROM email_verifications
       WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [email]
    );
    const nowMs = Date.now();
    if (recent.length) {
      const elapsedSec = Math.floor((nowMs - parseUtcMs(recent[0].last_sent_at)) / 1000);
      if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
        const waitSec = OTP_RESEND_COOLDOWN_SECONDS - Math.max(0, elapsedSec);
        throw new AppError(429, `Vui lòng đợi ${waitSec} giây trước khi gửi lại mã xác thực.`);
      }
    }

    const otpCode = generateOtpCode();
    const otpHash = hashOtp(email, otpCode);
    const passwordHash = await bcrypt.hash(password, 10);
    const nowSql = toSqlUtc(nowMs);
    const expiresSql = toSqlUtc(nowMs + OTP_EXPIRES_SECONDS * 1000);

    // Send email first so failed SMTP never invalidates prior records or triggers bogus cooldown
    const mailResult = await sendRegistrationOtpEmail({
      to: email,
      fullName,
      otpCode,
      expiresMinutes: OTP_EXPIRES_MINUTES,
    });

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE email_verifications SET consumed_at = ?
         WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL`,
        [nowSql, email]
      );
      await tx.query(
        `INSERT INTO email_verifications (
           email, purpose, otp_hash, full_name, password_hash, phone, default_address,
           attempts, max_attempts, expires_at, last_sent_at
         ) VALUES (?, 'REGISTER', ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [email, otpHash, fullName, passwordHash, phone, defaultAddress, OTP_MAX_ATTEMPTS, expiresSql, nowSql]
      );
    });

    const msg =
      mailResult.mode === 'gmail_smtp'
        ? `Đã gửi mã xác nhận 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư Gmail (kể cả mục Thư rác/Quảng cáo).`
        : `Đã tạo mã xác nhận 6 chữ số cho ${email}. Do máy chủ chưa cấu hình Gmail App Password trong backend/.env, mã đang hiển thị tại cửa sổ terminal Backend.`;

    res.status(200).json({
      success: true,
      message: msg,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isSmtpConfigured(),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Resend fresh 6-digit OTP for a pending registration
router.post('/register/resend-otp', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }

    const [exists] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exists.length) {
      throw new AppError(409, 'Email này đã được đăng ký. Vui lòng đăng nhập.');
    }

    const [rows] = await db.query(
      `SELECT id, full_name, last_sent_at FROM email_verifications
       WHERE email = ? AND purpose = 'REGISTER' AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [email]
    );
    if (!rows.length) {
      throw new AppError(400, 'Không tìm thấy yêu cầu đăng ký cho email này. Vui lòng điền lại thông tin đăng ký.');
    }

    const pending = rows[0];
    const nowMs = Date.now();
    const elapsedSec = Math.floor((nowMs - parseUtcMs(pending.last_sent_at)) / 1000);
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
      const waitSec = OTP_RESEND_COOLDOWN_SECONDS - Math.max(0, elapsedSec);
      throw new AppError(429, `Vui lòng đợi ${waitSec} giây trước khi gửi lại mã xác thực.`);
    }

    const otpCode = generateOtpCode();
    const otpHash = hashOtp(email, otpCode);
    const nowSql = toSqlUtc(nowMs);
    const expiresSql = toSqlUtc(nowMs + OTP_EXPIRES_SECONDS * 1000);

    const mailResult = await sendRegistrationOtpEmail({
      to: email,
      fullName: pending.full_name,
      otpCode,
      expiresMinutes: OTP_EXPIRES_MINUTES,
    });

    await db.query(
      `UPDATE email_verifications
       SET otp_hash = ?, attempts = 0, expires_at = ?, last_sent_at = ?
       WHERE id = ?`,
      [otpHash, expiresSql, nowSql, pending.id]
    );

    const msg =
      mailResult.mode === 'gmail_smtp'
        ? `Đã gửi lại mã xác nhận mới tới ${email}.`
        : `Đã tạo mã xác nhận mới cho ${email}. Vui lòng xem mã trong cửa sổ terminal Backend (hoặc cấu hình Gmail SMTP trong backend/.env).`;

    res.status(200).json({
      success: true,
      message: msg,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isSmtpConfigured(),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Step 2 of Registration: Verify 6-digit OTP and create verified user account
router.post('/register/verify-otp', async (req, res, next) => {
  try {
    const outcome = await verifyOtpAndCreateUser({
      email: req.body.email,
      otpCode: req.body.otp_code,
    });
    res.status(201).json({
      success: true,
      message: 'Xác thực Gmail và đăng ký tài khoản thành công.',
      data: {
        user: outcome.user,
        token: outcome.token,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Register endpoint (enforces Gmail OTP verification — no unverified account bypass)
router.post('/register', async (req, res, next) => {
  try {
    const otpCode = String(req.body.otp_code || '').trim();
    if (!otpCode) {
      throw new AppError(
        400,
        'Đăng ký tài khoản mới yêu cầu xác nhận bằng mã 6 chữ số gửi qua Gmail. Vui lòng thực hiện bước gửi mã xác thực trước.'
      );
    }
    const outcome = await verifyOtpAndCreateUser({
      email: req.body.email,
      otpCode,
    });
    res.status(201).json({
      success: true,
      message: 'Xác thực Gmail và đăng ký tài khoản thành công.',
      data: {
        user: outcome.user,
        token: outcome.token,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Login (per-account brute-force lockout after 5 consecutive failures)
router.post('/login', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || '');
    if (!email || !password) {
      throw new AppError(400, 'Vui lòng nhập đầy đủ email và mật khẩu.');
    }

    const [rows] = await db.query(
      'SELECT id, full_name, email, password_hash, phone, default_address, role, email_verified, is_locked, token_version, failed_login_attempts, locked_until FROM users WHERE email = ?',
      [email]
    );
    if (!rows.length) {
      throw new AppError(401, 'Email hoặc mật khẩu không chính xác.');
    }
    const userRow = rows[0];
    if (userRow.is_locked) {
      throw new AppError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
    }

    if (userRow.locked_until && parseUtcMs(userRow.locked_until) > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((parseUtcMs(userRow.locked_until) - Date.now()) / 60000));
      throw new AppError(429, `Tài khoản tạm khóa do nhập sai mật khẩu quá ${MAX_FAILED_LOGINS} lần. Vui lòng thử lại sau ${minsLeft} phút.`);
    }

    const valid = await bcrypt.compare(password, userRow.password_hash);
    if (!valid) {
      const nextAttempts = Number(userRow.failed_login_attempts || 0) + 1;
      if (nextAttempts >= MAX_FAILED_LOGINS) {
        const lockUntilIso = toSqlUtc(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
        await db.query('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?', [nextAttempts, lockUntilIso, userRow.id]);
        throw new AppError(429, `Nhập sai mật khẩu quá ${MAX_FAILED_LOGINS} lần. Tài khoản tạm khóa ${LOCKOUT_MINUTES} phút.`);
      }
      await db.query('UPDATE users SET failed_login_attempts = ? WHERE id = ?', [nextAttempts, userRow.id]);
      throw new AppError(401, 'Email hoặc mật khẩu không chính xác.');
    }

    if (Number(userRow.failed_login_attempts || 0) > 0 || userRow.locked_until) {
      await db.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', [userRow.id]);
    }

    const user = {
      id: userRow.id,
      full_name: userRow.full_name,
      email: userRow.email,
      phone: userRow.phone,
      default_address: userRow.default_address,
      role: userRow.role,
      email_verified: Boolean(userRow.email_verified),
    };
    res.json({
      success: true,
      message: 'Đăng nhập thành công.',
      data: { user, token: signToken({ ...user, token_version: userRow.token_version }) },
    });
  } catch (err) {
    next(err);
  }
});

// Server-side Logout (increments token_version to revoke active JWT immediately)
router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await db.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
    res.json({ success: true, message: 'Đăng xuất thành công và đã thu hồi phiên đăng nhập.' });
  } catch (err) {
    next(err);
  }
});

// Get current profile
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    let loyaltyStats = null;
    if (req.user.role === 'customer') {
      const [rows] = await db.query(
        `SELECT COUNT(*) AS completed_orders, COALESCE(SUM(total_amount), 0) AS total_spent
         FROM orders WHERE user_id = ? AND status = 'COMPLETED' AND is_simulated = 0`,
        [req.user.id]
      );
      loyaltyStats = buildLoyaltyStats(Number(rows[0].total_spent), Number(rows[0].completed_orders));
    }
    res.json({
      success: true,
      data: {
        ...req.user,
        email_verified: Boolean(req.user.email_verified),
        loyalty_stats: loyaltyStats,
      },
    });
  } catch (err) {
    next(err);
  }
});

// FIX-21: Address book (max 3 per customer, exactly one default while the book is not empty)
const MAX_ADDRESSES = 3;

function parseAddressBody(body) {
  const clean = (key, max, label, min) => {
    const value = sanitizePlainText(body[key] || '', { rejectHtml: true, fieldLabel: label, maxLength: max });
    if (value.length < min) throw new AppError(400, `${label} chưa hợp lệ.`);
    return value;
  };
  return {
    label: sanitizePlainText(body.label || 'Nhà riêng', { maxLength: 60 }) || 'Nhà riêng',
    recipient_name: clean('recipient_name', 120, 'Tên người nhận', 2),
    recipient_phone: normalizeAndValidatePhone(body.recipient_phone, { required: true }),
    province: clean('province', 100, 'Tỉnh / Thành phố', 2),
    district: clean('district', 100, 'Quận / Huyện', 2),
    street: clean('street', 200, 'Địa chỉ nhà', 4),
  };
}

async function listAddresses(userId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id ASC', [userId]);
  return rows;
}

router.get('/addresses', requireAuth, async (req, res, next) => {
  try {
    res.json({ success: true, data: await listAddresses(req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/addresses', requireAuth, async (req, res, next) => {
  try {
    const a = parseAddressBody(req.body);
    const data = await db.withTransaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      const current = await listAddresses(req.user.id, tx);
      if (current.length >= MAX_ADDRESSES) {
        throw new AppError(400, `Sổ địa chỉ lưu tối đa ${MAX_ADDRESSES} địa chỉ. Vui lòng xóa bớt hoặc sửa địa chỉ cũ.`);
      }
      const isDefault = !current.length || Boolean(req.body.is_default);
      if (isDefault) await tx.query('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [req.user.id]);
      await tx.query(
        `INSERT INTO user_addresses (user_id, label, recipient_name, recipient_phone, province, district, street, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.user.id, a.label, a.recipient_name, a.recipient_phone, a.province, a.district, a.street, isDefault ? 1 : 0]
      );
      return listAddresses(req.user.id, tx);
    });
    res.status(201).json({ success: true, message: 'Đã lưu địa chỉ.', data });
  } catch (err) {
    next(err);
  }
});

router.put('/addresses/:id', requireAuth, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID địa chỉ');
    const data = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM user_addresses WHERE id = ? AND user_id = ? FOR UPDATE', [id, req.user.id]);
      if (!rows.length) throw new AppError(404, 'Không tìm thấy địa chỉ.');
      const a = parseAddressBody({ ...rows[0], ...req.body });
      if (req.body.is_default) await tx.query('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [req.user.id]);
      await tx.query(
        `UPDATE user_addresses SET label = ?, recipient_name = ?, recipient_phone = ?, province = ?, district = ?, street = ?, is_default = ?
         WHERE id = ?`,
        [a.label, a.recipient_name, a.recipient_phone, a.province, a.district, a.street, req.body.is_default ? 1 : Number(rows[0].is_default), id]
      );
      return listAddresses(req.user.id, tx);
    });
    res.json({ success: true, message: 'Đã cập nhật địa chỉ.', data });
  } catch (err) {
    next(err);
  }
});

router.delete('/addresses/:id', requireAuth, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID địa chỉ');
    const data = await db.withTransaction(async (tx) => {
      const [del] = await tx.query('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', [id, req.user.id]);
      if (!del.affectedRows) throw new AppError(404, 'Không tìm thấy địa chỉ.');
      const rest = await listAddresses(req.user.id, tx);
      if (rest.length && !rest.some((r) => Number(r.is_default))) {
        await tx.query('UPDATE user_addresses SET is_default = 1 WHERE id = ?', [rest[0].id]);
      }
      return listAddresses(req.user.id, tx);
    });
    res.json({ success: true, message: 'Đã xóa địa chỉ.', data });
  } catch (err) {
    next(err);
  }
});

// Update profile
router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const fullName = sanitizePlainText(req.body.full_name ?? req.user.full_name, {
      rejectHtml: true,
      fieldLabel: 'Họ tên',
      maxLength: 120,
    });
    const phone = normalizeAndValidatePhone(req.body.phone ?? req.user.phone);
    const defaultAddress = sanitizePlainText(req.body.default_address ?? req.user.default_address, {
      maxLength: 255,
    });

    if (fullName.length < 2) {
      throw new AppError(400, 'Họ tên không hợp lệ.');
    }

    await db.query(
      'UPDATE users SET full_name = ?, phone = ?, default_address = ? WHERE id = ?',
      [fullName, phone, defaultAddress, req.user.id]
    );
    const [updated] = await db.query(
      'SELECT id, full_name, email, phone, default_address, role, email_verified FROM users WHERE id = ?',
      [req.user.id]
    );
    res.json({
      success: true,
      message: 'Cập nhật hồ sơ thành công.',
      data: {
        ...updated[0],
        email_verified: Boolean(updated[0].email_verified),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Change password (revokes all previous JWTs via token_version++ and issues fresh token)
router.put('/password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.current_password || '');
    const newPassword = String(req.body.new_password || '');
    if (newPassword.length < 6) {
      throw new AppError(400, 'Mật khẩu mới phải có ít nhất 6 ký tự.');
    }

    const [rows] = await db.query('SELECT password_hash, token_version FROM users WHERE id = ?', [req.user.id]);
    const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!ok) {
      throw new AppError(400, 'Mật khẩu hiện tại không đúng.');
    }

    const hash = await bcrypt.hash(newPassword, 10);
    const nextVersion = Number(rows[0].token_version || 0) + 1;
    await db.query('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', [hash, nextVersion, req.user.id]);
    const freshToken = signToken({ id: req.user.id, role: req.user.role, token_version: nextVersion });
    res.json({ success: true, message: 'Đổi mật khẩu thành công. Các phiên đăng nhập cũ đã được thu hồi.', data: { token: freshToken } });
  } catch (err) {
    next(err);
  }
});

// FIX-12: Forgot Password Step 1 — Request 6-digit Gmail OTP (purpose = 'RESET_PASSWORD')
router.post('/forgot-password/request-otp', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }

    const [users] = await db.query(
      'SELECT id, full_name, email, is_locked FROM users WHERE email = ?',
      [email]
    );
    if (!users.length) {
      throw new AppError(404, 'Không tìm thấy tài khoản nào được đăng ký với địa chỉ email này.');
    }
    const user = users[0];
    if (user.is_locked) {
      throw new AppError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
    }

    // Enforce 60-second resend cooldown per email for password reset
    const [recent] = await db.query(
      `SELECT id, last_sent_at FROM email_verifications
       WHERE email = ? AND purpose = 'RESET_PASSWORD' AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [email]
    );
    const nowMs = Date.now();
    if (recent.length) {
      const elapsedSec = Math.floor((nowMs - parseUtcMs(recent[0].last_sent_at)) / 1000);
      if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS) {
        const waitSec = OTP_RESEND_COOLDOWN_SECONDS - Math.max(0, elapsedSec);
        throw new AppError(429, `Vui lòng đợi ${waitSec} giây trước khi yêu cầu gửi lại mã đặt lại mật khẩu.`);
      }
    }

    const otpCode = generateOtpCode();
    const otpHash = hashOtp(email, otpCode, 'RESET_PASSWORD');
    const nowSql = toSqlUtc(nowMs);
    const expiresSql = toSqlUtc(nowMs + OTP_EXPIRES_SECONDS * 1000);

    // Send email first so failed SMTP never invalidates prior records or triggers bogus cooldown
    const mailResult = await sendPasswordResetOtpEmail({
      to: email,
      fullName: user.full_name,
      otpCode,
      expiresMinutes: OTP_EXPIRES_MINUTES,
    });

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE email_verifications SET consumed_at = ?
         WHERE email = ? AND purpose = 'RESET_PASSWORD' AND consumed_at IS NULL`,
        [nowSql, email]
      );
      await tx.query(
        `INSERT INTO email_verifications (
           email, purpose, otp_hash, full_name, password_hash, phone, default_address,
           attempts, max_attempts, expires_at, last_sent_at
         ) VALUES (?, 'RESET_PASSWORD', ?, ?, '', '', '', 0, ?, ?, ?)`,
        [email, otpHash, user.full_name || 'Khách hàng', OTP_MAX_ATTEMPTS, expiresSql, nowSql]
      );
    });

    const msg =
      mailResult.mode === 'gmail_smtp'
        ? `Đã gửi mã đặt lại mật khẩu 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư Gmail (kể cả mục Thư rác/Quảng cáo).`
        : `Đã tạo mã đặt lại mật khẩu 6 chữ số cho ${email}. Do máy chủ chưa cấu hình Gmail SMTP trong backend/.env, mã đang hiển thị tại cửa sổ terminal Backend.`;

    res.status(200).json({
      success: true,
      message: msg,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isSmtpConfigured(),
      },
    });
  } catch (err) {
    next(err);
  }
});

// FIX-12: Forgot Password Step 2 — Verify 6-digit OTP, reset password, increment token_version & clear lockout
router.post('/forgot-password/reset', async (req, res, next) => {
  try {
    const normalizedEmail = normalizeEmail(req.body.email);
    const cleanOtp = String(req.body.otp_code || '').replace(/\s+/g, '');
    const newPassword = String(req.body.new_password || '');

    if (!isValidEmail(normalizedEmail)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      throw new AppError(400, 'Mã xác thực phải gồm đúng 6 chữ số.');
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      throw new AppError(400, 'Mật khẩu mới phải có từ 6 đến 128 ký tự.');
    }

    const outcome = await db.withTransaction(async (tx) => {
      const [pendingRows] = await tx.query(
        `SELECT * FROM email_verifications
         WHERE email = ? AND purpose = 'RESET_PASSWORD' AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [normalizedEmail]
      );

      if (!pendingRows.length) {
        return {
          ok: false,
          status: 400,
          message: 'Không tìm thấy mã đặt lại mật khẩu hợp lệ hoặc mã đã được sử dụng. Vui lòng yêu cầu gửi mã mới.',
        };
      }

      const record = pendingRows[0];
      const nowMs = Date.now();
      const maxAttempts = Number(record.max_attempts || OTP_MAX_ATTEMPTS);

      if (parseUtcMs(record.expires_at) <= nowMs) {
        return {
          ok: false,
          status: 400,
          message: 'Mã xác thực đã hết hạn (quá 10 phút). Vui lòng yêu cầu gửi mã mới.',
        };
      }

      if (Number(record.attempts || 0) >= maxAttempts) {
        return {
          ok: false,
          status: 429,
          message: `Bạn đã nhập sai mã quá ${maxAttempts} lần. Mã hiện tại đã bị khóa, vui lòng yêu cầu gửi lại mã mới.`,
        };
      }

      const matched = verifyOtpHash(normalizedEmail, cleanOtp, record.otp_hash, 'RESET_PASSWORD');
      if (!matched) {
        const nextAttempts = Number(record.attempts || 0) + 1;
        await tx.query('UPDATE email_verifications SET attempts = ? WHERE id = ?', [nextAttempts, record.id]);
        const remaining = Math.max(0, maxAttempts - nextAttempts);
        if (remaining === 0) {
          return {
            ok: false,
            status: 429,
            message: `Bạn đã nhập sai mã quá ${maxAttempts} lần. Mã hiện tại đã bị khóa, vui lòng yêu cầu gửi lại mã mới.`,
          };
        }
        return {
          ok: false,
          status: 400,
          message: `Mã xác thực không chính xác (còn ${remaining} lần thử).`,
        };
      }

      const [userRows] = await tx.query(
        'SELECT id, is_locked, token_version FROM users WHERE email = ? FOR UPDATE',
        [normalizedEmail]
      );
      const nowSql = toSqlUtc(nowMs);
      if (!userRows.length) {
        await tx.query(
          `UPDATE email_verifications SET consumed_at = ?
           WHERE email = ? AND purpose = 'RESET_PASSWORD' AND consumed_at IS NULL`,
          [nowSql, normalizedEmail]
        );
        return { ok: false, status: 404, message: 'Tài khoản không tồn tại.' };
      }
      if (userRows[0].is_locked) {
        return { ok: false, status: 403, message: 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.' };
      }

      const passwordHash = await bcrypt.hash(newPassword, 10);
      await tx.query(
        `UPDATE users
         SET password_hash = ?, token_version = token_version + 1, failed_login_attempts = 0, locked_until = NULL
         WHERE id = ?`,
        [passwordHash, userRows[0].id]
      );
      await tx.query(
        `UPDATE email_verifications SET consumed_at = ?
         WHERE email = ? AND purpose = 'RESET_PASSWORD' AND consumed_at IS NULL`,
        [nowSql, normalizedEmail]
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      throw new AppError(outcome.status, outcome.message);
    }

    res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công. Các phiên đăng nhập cũ đã được thu hồi, vui lòng đăng nhập lại.',
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
