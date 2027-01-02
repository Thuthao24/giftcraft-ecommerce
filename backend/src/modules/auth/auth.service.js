const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../../config/db');
const env = require('../../config/env');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');
const { buildLoyaltyStats } = require('../../utils/loyalty');
const {
  getMailMode,
  isEmailConfigured,
  isSmtpLikelyBlocked,
  sendRegistrationOtpEmail,
  sendPasswordResetOtpEmail,
  verifyEmailConnection,
  sendTestDiagnosticEmail,
} = require('../../utils/mailer');
const authRepo = require('./auth.repository');

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const OTP_EXPIRES_MINUTES = 10;
const OTP_EXPIRES_SECONDS = OTP_EXPIRES_MINUTES * 60;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
const MAX_ADDRESSES = 3;

// FIX-66: codes asked for at the same moment would all pass the cooldown check before the first one is saved
const codeRequestsInProgress = new Set();

async function withOneCodeAtATime(purpose, rawEmail, fn) {
  const key = `${purpose}:${normalizeEmail(rawEmail)}`;
  if (codeRequestsInProgress.has(key)) {
    throw new AppError(429, 'Mã xác nhận đang được gửi. Vui lòng đợi một chút rồi kiểm tra hộp thư.');
  }
  codeRequestsInProgress.add(key);
  try {
    return await fn();
  } finally {
    codeRequestsInProgress.delete(key);
  }
}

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
    // Ward for the current two-level addresses; a saved district keeps older addresses usable
    district: clean('district', 100, 'Quận / Huyện', 0),
    ward: clean('ward', 100, 'Phường / Xã', String(body.district || '').trim() ? 0 : 2),
    street: clean('street', 200, 'Địa chỉ nhà', 4),
  };
}

function getEmailConfigStatus() {
  const mode = getMailMode();
  const provider = mode === 'gas_webhook' ? 'Google Apps Script' : mode === 'brevo_api' ? 'Brevo' : 'Gmail';
  return {
    smtp_configured: isEmailConfigured(),
    provider,
    // Tells the admin screen to warn before customers run into it
    likely_blocked: isSmtpLikelyBlocked(),
    otp_expires_seconds: OTP_EXPIRES_SECONDS,
    resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

async function testSmtpConnection({ testEmailRaw }) {
  const testEmail = normalizeEmail(testEmailRaw);
  if (testEmail) {
    if (!isValidEmail(testEmail)) {
      throw new AppError(400, 'Địa chỉ email nhận thử nghiệm không hợp lệ.');
    }
    const sent = await sendTestDiagnosticEmail({ to: testEmail });
    return {
      message: `Đã gửi email kiểm tra thành công tới ${testEmail}. Vui lòng kiểm tra hộp thư (kể cả Thư rác/Quảng cáo).`,
      data: sent,
    };
  }

  const verified = await verifyEmailConnection();
  return {
    message: `Kết nối gửi thư qua ${verified.provider} hoạt động bình thường.`,
    data: verified,
  };
}

async function requestRegistrationOtp(body) {
  return withOneCodeAtATime('REGISTER', body?.email, async () => {
    const fullName = sanitizePlainText(body.full_name || '', { rejectHtml: true, fieldLabel: 'Họ tên' });
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    const phone = normalizeAndValidatePhone(body.phone, { required: true });
    const defaultAddress = sanitizePlainText(body.default_address || '', { maxLength: 255 });

    if (!fullName || fullName.length < 2 || fullName.length > 120) {
      throw new AppError(400, 'Họ tên phải có từ 2 đến 120 ký tự.');
    }
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }
    if (password.length < 6 || password.length > 128) {
      throw new AppError(400, 'Mật khẩu phải có từ 6 đến 128 ký tự.');
    }

    const exists = await authRepo.findUserIdByEmail(email);
    if (exists) {
      throw new AppError(409, 'Email này đã được đăng ký. Vui lòng đăng nhập.');
    }

    // Enforce 60-second resend cooldown per email
    const recent = await authRepo.findLatestPendingVerification(email, 'REGISTER');
    const nowMs = Date.now();
    if (recent) {
      const elapsedSec = Math.floor((nowMs - parseUtcMs(recent.last_sent_at)) / 1000);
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
      await authRepo.consumePendingVerifications(email, 'REGISTER', nowSql, tx);
      await authRepo.insertEmailVerification(
        {
          email,
          purpose: 'REGISTER',
          otpHash,
          fullName,
          passwordHash,
          phone,
          defaultAddress,
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresSql,
          lastSentSql: nowSql,
        },
        tx
      );
    });

    const message = mailResult.delivered
      ? `Đã gửi mã xác nhận 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư (kể cả mục Thư rác/Quảng cáo).`
      : `Đã tạo mã xác nhận 6 chữ số cho ${email}. Do máy chủ chưa cấu hình gửi thư trong backend/.env, mã đang hiển thị tại cửa sổ terminal Backend.`;

    return {
      message,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isEmailConfigured(),
      },
    };
  });
}

async function resendRegistrationOtp(body) {
  return withOneCodeAtATime('REGISTER', body?.email, async () => {
    const email = normalizeEmail(body.email);
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }

    const exists = await authRepo.findUserIdByEmail(email);
    if (exists) {
      throw new AppError(409, 'Email này đã được đăng ký. Vui lòng đăng nhập.');
    }

    const pending = await authRepo.findLatestPendingVerification(email, 'REGISTER');
    if (!pending) {
      throw new AppError(400, 'Không tìm thấy yêu cầu đăng ký cho email này. Vui lòng điền lại thông tin đăng ký.');
    }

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

    await authRepo.refreshEmailVerification(pending.id, { otpHash, expiresSql, lastSentSql: nowSql });

    const message = mailResult.delivered
      ? `Đã gửi lại mã xác nhận mới tới ${email}.`
      : `Đã tạo mã xác nhận mới cho ${email}. Vui lòng xem mã trong cửa sổ terminal Backend (hoặc cấu hình gửi thư trong backend/.env).`;

    return {
      message,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isEmailConfigured(),
      },
    };
  });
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
    const record = await authRepo.findPendingVerificationForUpdate(normalizedEmail, 'REGISTER', tx);

    if (!record) {
      return {
        ok: false,
        status: 400,
        message: 'Không tìm thấy mã xác thực hợp lệ hoặc mã đã được sử dụng. Vui lòng yêu cầu gửi mã mới.',
      };
    }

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
      await authRepo.updateVerificationAttempts(record.id, nextAttempts, tx);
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
    const existingUser = await authRepo.findUserIdByEmail(normalizedEmail, { forUpdate: true }, tx);
    const nowSql = toSqlUtc(nowMs);
    if (existingUser) {
      await authRepo.consumePendingVerifications(normalizedEmail, 'REGISTER', nowSql, tx);
      return {
        ok: false,
        status: 409,
        message: 'Email này đã được đăng ký. Vui lòng đăng nhập.',
      };
    }

    const userId = await authRepo.insertVerifiedCustomer(
      {
        fullName: record.full_name,
        email: normalizedEmail,
        passwordHash: record.password_hash,
        phone: record.phone || '',
        defaultAddress: record.default_address || '',
      },
      tx
    );

    await authRepo.consumePendingVerifications(normalizedEmail, 'REGISTER', nowSql, tx);

    const user = {
      id: userId,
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

async function registerWithOtp({ email, otpCode }) {
  const cleanCode = String(otpCode || '').trim();
  if (!cleanCode) {
    throw new AppError(
      400,
      'Đăng ký tài khoản mới yêu cầu xác nhận bằng mã 6 chữ số gửi qua Gmail. Vui lòng thực hiện bước gửi mã xác thực trước.'
    );
  }
  return verifyOtpAndCreateUser({ email, otpCode: cleanCode });
}

async function login({ email: rawEmail, password: rawPassword }) {
  const email = normalizeEmail(rawEmail);
  const password = String(rawPassword || '');
  if (!email || !password) {
    throw new AppError(400, 'Vui lòng nhập đầy đủ email và mật khẩu.');
  }

  const userRow = await authRepo.findUserForLoginByEmail(email);
  if (!userRow) {
    throw new AppError(401, 'Email hoặc mật khẩu không chính xác.');
  }
  if (userRow.is_locked) {
    throw new AppError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
  }

  if (userRow.locked_until && parseUtcMs(userRow.locked_until) > Date.now()) {
    const minsLeft = Math.max(1, Math.ceil((parseUtcMs(userRow.locked_until) - Date.now()) / 60000));
    throw new AppError(
      429,
      `Tài khoản tạm khóa do nhập sai mật khẩu quá ${MAX_FAILED_LOGINS} lần. Vui lòng thử lại sau ${minsLeft} phút.`
    );
  }

  const valid = await bcrypt.compare(password, userRow.password_hash);
  if (!valid) {
    // FIX-66: once a lock has run out, the customer gets the full number of tries again
    const nextAttempts = (userRow.locked_until ? 0 : Number(userRow.failed_login_attempts || 0)) + 1;
    if (nextAttempts >= MAX_FAILED_LOGINS) {
      const lockUntilIso = toSqlUtc(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
      await authRepo.updateFailedLogin(userRow.id, nextAttempts, lockUntilIso);
      throw new AppError(429, `Nhập sai mật khẩu quá ${MAX_FAILED_LOGINS} lần. Tài khoản tạm khóa ${LOCKOUT_MINUTES} phút.`);
    }
    await authRepo.updateFailedLogin(userRow.id, nextAttempts, null);
    throw new AppError(401, 'Email hoặc mật khẩu không chính xác.');
  }

  if (Number(userRow.failed_login_attempts || 0) > 0 || userRow.locked_until) {
    await authRepo.updateFailedLogin(userRow.id, 0, null);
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
  return { user, token: signToken({ ...user, token_version: userRow.token_version }) };
}

async function logout(userId) {
  await authRepo.incrementTokenVersion(userId);
}

async function getCurrentProfile(user) {
  let loyaltyStats = null;
  if (user.role === 'customer') {
    const agg = await authRepo.getCustomerLoyaltyAggregates(user.id);
    loyaltyStats = buildLoyaltyStats(Number(agg.total_spent), Number(agg.completed_orders));
  }
  return {
    ...user,
    email_verified: Boolean(user.email_verified),
    loyalty_stats: loyaltyStats,
  };
}

async function listAddresses(userId) {
  return authRepo.listAddresses(userId);
}

async function createAddress(userId, body) {
  const parsed = parseAddressBody(body);
  return db.withTransaction(async (tx) => {
    await authRepo.lockUserById(userId, tx);
    const current = await authRepo.listAddresses(userId, tx);
    if (current.length >= MAX_ADDRESSES) {
      throw new AppError(400, `Sổ địa chỉ lưu tối đa ${MAX_ADDRESSES} địa chỉ. Vui lòng xóa bớt hoặc sửa địa chỉ cũ.`);
    }
    const isDefault = !current.length || Boolean(body.is_default);
    if (isDefault) await authRepo.clearDefaultAddresses(userId, tx);
    await authRepo.insertAddress({ userId, ...parsed, isDefault }, tx);
    return authRepo.listAddresses(userId, tx);
  });
}

async function updateAddress(userId, rawId, body) {
  const id = parsePositiveInt(rawId, 'ID địa chỉ');
  return db.withTransaction(async (tx) => {
    const existing = await authRepo.findAddressForUpdate(id, userId, tx);
    if (!existing) throw new AppError(404, 'Không tìm thấy địa chỉ.');
    const parsed = parseAddressBody({ ...existing, ...body });
    if (body.is_default) await authRepo.clearDefaultAddresses(userId, tx);
    await authRepo.updateAddress(
      id,
      { ...parsed, isDefault: body.is_default ? 1 : Number(existing.is_default) },
      tx
    );
    return authRepo.listAddresses(userId, tx);
  });
}

async function deleteAddress(userId, rawId) {
  const id = parsePositiveInt(rawId, 'ID địa chỉ');
  return db.withTransaction(async (tx) => {
    const affected = await authRepo.deleteAddress(id, userId, tx);
    if (!affected) throw new AppError(404, 'Không tìm thấy địa chỉ.');
    const rest = await authRepo.listAddresses(userId, tx);
    if (rest.length && !rest.some((r) => Number(r.is_default))) {
      await authRepo.setDefaultAddressById(rest[0].id, tx);
    }
    return authRepo.listAddresses(userId, tx);
  });
}

async function updateProfile(user, body) {
  const fullName = sanitizePlainText(body.full_name ?? user.full_name, {
    rejectHtml: true,
    fieldLabel: 'Họ tên',
    maxLength: 120,
  });
  const phone = normalizeAndValidatePhone(body.phone ?? user.phone);
  const defaultAddress = sanitizePlainText(body.default_address ?? user.default_address, {
    maxLength: 255,
  });

  if (fullName.length < 2) {
    throw new AppError(400, 'Họ tên không hợp lệ.');
  }

  await authRepo.updateUserProfile(user.id, { fullName, phone, defaultAddress });
  const updated = await authRepo.findUserProfileById(user.id);
  return {
    ...updated,
    email_verified: Boolean(updated.email_verified),
  };
}

async function changePassword(user, { current_password, new_password }) {
  const currentPassword = String(current_password || '');
  const newPassword = String(new_password || '');
  if (newPassword.length < 6) {
    throw new AppError(400, 'Mật khẩu mới phải có ít nhất 6 ký tự.');
  }

  const row = await authRepo.findUserPasswordAndVersion(user.id);
  const ok = await bcrypt.compare(currentPassword, row.password_hash);
  if (!ok) {
    throw new AppError(400, 'Mật khẩu hiện tại không đúng.');
  }

  const hash = await bcrypt.hash(newPassword, 10);
  const nextVersion = Number(row.token_version || 0) + 1;
  await authRepo.updateUserPasswordAndVersion(user.id, hash, nextVersion);
  const freshToken = signToken({ id: user.id, role: user.role, token_version: nextVersion });
  return { token: freshToken };
}

async function requestForgotPasswordOtp(body) {
  return withOneCodeAtATime('RESET_PASSWORD', body?.email, async () => {
    const email = normalizeEmail(body.email);
    if (!isValidEmail(email)) {
      throw new AppError(400, 'Địa chỉ email không hợp lệ.');
    }

    const user = await authRepo.findUserForForgotPasswordByEmail(email);
    if (!user) {
      throw new AppError(404, 'Không tìm thấy tài khoản nào được đăng ký với địa chỉ email này.');
    }
    if (user.is_locked) {
      throw new AppError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
    }

    // Enforce 60-second resend cooldown per email for password reset
    const recent = await authRepo.findLatestPendingVerification(email, 'RESET_PASSWORD');
    const nowMs = Date.now();
    if (recent) {
      const elapsedSec = Math.floor((nowMs - parseUtcMs(recent.last_sent_at)) / 1000);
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
      await authRepo.consumePendingVerifications(email, 'RESET_PASSWORD', nowSql, tx);
      await authRepo.insertEmailVerification(
        {
          email,
          purpose: 'RESET_PASSWORD',
          otpHash,
          fullName: user.full_name || 'Khách hàng',
          passwordHash: '',
          phone: '',
          defaultAddress: '',
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresSql,
          lastSentSql: nowSql,
        },
        tx
      );
    });

    const message = mailResult.delivered
      ? `Đã gửi mã đặt lại mật khẩu 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư (kể cả mục Thư rác/Quảng cáo).`
      : `Đã tạo mã đặt lại mật khẩu 6 chữ số cho ${email}. Do máy chủ chưa cấu hình gửi thư trong backend/.env, mã đang hiển thị tại cửa sổ terminal Backend.`;

    return {
      message,
      data: {
        email,
        expires_in_seconds: OTP_EXPIRES_SECONDS,
        resend_cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
        delivery_mode: mailResult.mode,
        smtp_configured: isEmailConfigured(),
      },
    };
  });
}

async function resetPasswordWithOtp({ email, otp_code, new_password }) {
  const normalizedEmail = normalizeEmail(email);
  const cleanOtp = String(otp_code || '').replace(/\s+/g, '');
  const newPassword = String(new_password || '');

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
    const record = await authRepo.findPendingVerificationForUpdate(normalizedEmail, 'RESET_PASSWORD', tx);

    if (!record) {
      return {
        ok: false,
        status: 400,
        message: 'Không tìm thấy mã đặt lại mật khẩu hợp lệ hoặc mã đã được sử dụng. Vui lòng yêu cầu gửi mã mới.',
      };
    }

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
      await authRepo.updateVerificationAttempts(record.id, nextAttempts, tx);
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

    const userRow = await authRepo.findUserForResetPasswordForUpdate(normalizedEmail, tx);
    const nowSql = toSqlUtc(nowMs);
    if (!userRow) {
      await authRepo.consumePendingVerifications(normalizedEmail, 'RESET_PASSWORD', nowSql, tx);
      return { ok: false, status: 404, message: 'Tài khoản không tồn tại.' };
    }
    if (userRow.is_locked) {
      return { ok: false, status: 403, message: 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.' };
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await authRepo.resetUserPasswordAndUnlock(userRow.id, passwordHash, tx);
    await authRepo.consumePendingVerifications(normalizedEmail, 'RESET_PASSWORD', nowSql, tx);

    return { ok: true };
  });

  if (!outcome.ok) {
    throw new AppError(outcome.status, outcome.message);
  }
}

module.exports = {
  getEmailConfigStatus,
  testSmtpConnection,
  requestRegistrationOtp,
  resendRegistrationOtp,
  verifyOtpAndCreateUser,
  registerWithOtp,
  login,
  logout,
  getCurrentProfile,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  updateProfile,
  changePassword,
  requestForgotPasswordOtp,
  resetPasswordWithOtp,
};
