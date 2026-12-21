const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const nodemailer = require('nodemailer');
const env = require('../config/env');
const logger = require('./logger');
const { AppError } = require('../middlewares/error.middleware');

const ENV_FILE_PATH = path.resolve(__dirname, '../../.env');

const PLACEHOLDER_VALUES = new Set([
  '',
  'your_email@gmail.com',
  'your_16_char_app_password',
  'example@gmail.com',
  'changeme',
]);

const RETRYABLE_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ESOCKET',
  'ECONNRESET',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

let cachedTransport = null;
let cachedTransportKey = '';

// In-memory store strictly for automated test assertions and local dev inspection (never exposed via HTTP)
const testOutboxByEmail = new Map();
const devOutboxByEmail = new Map();

function stripSurroundingQuotes(val) {
  const s = String(val || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function getLiveSmtpConfig() {
  if (env.nodeEnv === 'test') {
    return { ...env.smtp };
  }

  let fileVars = {};
  try {
    if (fs.existsSync(ENV_FILE_PATH)) {
      fileVars = dotenv.parse(fs.readFileSync(ENV_FILE_PATH, 'utf8'));
    }
  } catch (_) {
    fileVars = {};
  }

  const host = stripSurroundingQuotes(fileVars.SMTP_HOST || env.smtp.host || 'smtp.gmail.com');
  const port = Number(fileVars.SMTP_PORT || env.smtp.port || 465);
  const rawSecure = fileVars.SMTP_SECURE !== undefined ? fileVars.SMTP_SECURE : process.env.SMTP_SECURE;
  const secure = rawSecure !== undefined ? String(rawSecure).trim().toLowerCase() === 'true' : port === 465;
  const user = stripSurroundingQuotes(fileVars.SMTP_USER || env.smtp.user || '');
  const pass = stripSurroundingQuotes(fileVars.SMTP_PASS || env.smtp.pass || '').replace(/\s+/g, '');
  const rawFrom = stripSurroundingQuotes(fileVars.SMTP_FROM || env.smtp.from || '');
  const from = rawFrom && !rawFrom.toLowerCase().includes('your_email@gmail.com') ? rawFrom : user ? `GiftCraft <${user}>` : 'GiftCraft <no-reply@giftcraft.vn>';

  return { host, port, secure, user, pass, from };
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSmtpConfigured() {
  const cfg = getLiveSmtpConfig();
  const user = String(cfg.user || '').trim().toLowerCase();
  const pass = String(cfg.pass || '').trim();
  if (!user || !pass) return false;
  if (PLACEHOLDER_VALUES.has(user) || PLACEHOLDER_VALUES.has(pass.toLowerCase())) return false;
  return true;
}

function createTransportFor(cfg) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function getTransporter(cfg) {
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${cfg.pass.length}`;
  if (cachedTransport && cachedTransportKey === key) {
    return cachedTransport;
  }
  cachedTransport = createTransportFor(cfg);
  cachedTransportKey = key;
  return cachedTransport;
}

function shouldFallbackToStartTls(cfg, err) {
  return (
    String(cfg.host || '').toLowerCase() === 'smtp.gmail.com' &&
    Number(cfg.port) === 465 &&
    (RETRYABLE_NETWORK_CODES.has(err?.code) || String(err?.message || '').toLowerCase().includes('timeout'))
  );
}

function mapSmtpErrorToAppError(err) {
  if (err instanceof AppError) return err;
  if (err?.code === 'EAUTH' || err?.responseCode === 535 || err?.responseCode === 534) {
    return new AppError(
      502,
      'Xác thực Gmail SMTP thất bại (535). Vui lòng kiểm tra lại SMTP_USER và Mật khẩu ứng dụng (App Password 16 ký tự) trong backend/.env.'
    );
  }
  if (err?.code === 'EDNS' || err?.code === 'ENOTFOUND') {
    return new AppError(
      502,
      'Không thể phân giải máy chủ smtp.gmail.com. Vui lòng kiểm tra kết nối Internet của máy chủ.'
    );
  }
  if (RETRYABLE_NETWORK_CODES.has(err?.code)) {
    return new AppError(
      502,
      'Kết nối tới Gmail SMTP (cổng 465/587) bị chặn hoặc quá thời gian chờ. Vui lòng kiểm tra tường lửa hoặc mạng Internet.'
    );
  }
  return new AppError(
    502,
    'Không thể gửi email qua Gmail lúc này. Vui lòng kiểm tra cấu hình SMTP trong backend/.env hoặc thử lại sau ít phút.'
  );
}

async function executeWithGmailFallback(cfg, fn) {
  try {
    const transport = getTransporter(cfg);
    const result = await fn(transport, cfg);
    return { result, portUsed: cfg.port, secureUsed: cfg.secure };
  } catch (err) {
    if (!shouldFallbackToStartTls(cfg, err)) {
      throw err;
    }
    logger.warn('Kết nối Gmail SMTP cổng 465 thất bại, đang tự động thử dự phòng qua cổng 587 (STARTTLS).', {
      code: err.code || '',
      error: err.message,
    });
    const fallbackCfg = { ...cfg, port: 587, secure: false };
    const fallbackTransport = createTransportFor(fallbackCfg);
    const result = await fn(fallbackTransport, fallbackCfg);
    return { result, portUsed: 587, secureUsed: false };
  }
}

function buildOtpEmailHtml({ fullName, otpCode, expiresMinutes }) {
  const safeName = escapeHtml(fullName || 'Quý khách');
  const safeOtp = escapeHtml(otpCode);
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Mã xác nhận đăng ký GiftCraft</title>
</head>
<body style="margin:0;padding:0;background-color:#FFF7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1F2937;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#FFFFFF;border-radius:20px;border:1px solid #FDE2E7;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#9F1239,#E11D48);padding:26px 28px;text-align:center;">
              <div style="font-size:22px;font-weight:800;letter-spacing:0.4px;color:#FFFFFF;">GiftCraft</div>
              <div style="font-size:13px;color:#FFE4E6;margin-top:4px;">Quà tặng cá nhân hóa &amp; Hộp quà thiết kế riêng</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#111827;">Xác nhận đăng ký tài khoản mới</h1>
              <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#4B5563;">
                Xin chào <strong>${safeName}</strong>,<br />
                Cảm ơn bạn đã đăng ký tài khoản tại <strong>GiftCraft</strong>. Vui lòng nhập mã xác thực 6 chữ số bên dưới để hoàn tất đăng ký:
              </p>
              <div style="background:#FFF1F2;border:1.5px dashed #FB7185;border-radius:14px;padding:18px;text-align:center;margin:20px 0;">
                <div style="font-size:11px;text-transform:uppercase;letter-spacing:1.2px;color:#BE123C;font-weight:700;margin-bottom:6px;">Mã xác nhận của bạn</div>
                <div style="font-size:34px;font-weight:800;letter-spacing:10px;color:#9F1239;font-family:'Courier New',Courier,monospace;">${safeOtp}</div>
              </div>
              <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#4B5563;">
                • Mã có hiệu lực trong vòng <strong>${expiresMinutes} phút</strong>.<br />
                • Tuyệt đối không chia sẻ mã này cho bất kỳ ai, kể cả nhân viên GiftCraft.<br />
                • Nếu bạn không yêu cầu đăng ký tài khoản, vui lòng bỏ qua email này.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#F9FAFB;padding:16px 28px;text-align:center;border-top:1px solid #F3F4F6;font-size:12px;color:#6B7280;">
              © ${new Date().getFullYear()} GiftCraft Vietnam — Email tự động, vui lòng không trả lời trực tiếp.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildOtpEmailText({ fullName, otpCode, expiresMinutes }) {
  return [
    `Xin chào ${fullName || 'Quý khách'},`,
    '',
    `Mã xác nhận đăng ký tài khoản GiftCraft của bạn là: ${otpCode}`,
    `Mã có hiệu lực trong ${expiresMinutes} phút.`,
    '',
    'Không chia sẻ mã này cho bất kỳ ai. Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email này.',
    'Trân trọng, GiftCraft Vietnam.',
  ].join('\n');
}

async function sendRegistrationOtpEmail({ to, fullName, otpCode, expiresMinutes = 10 }) {
  const normalizedTo = String(to || '').trim().toLowerCase();

  if (env.nodeEnv === 'test') {
    const entry = {
      to: normalizedTo,
      fullName,
      otpCode: String(otpCode),
      expiresMinutes,
      sentAt: new Date().toISOString(),
    };
    testOutboxByEmail.set(normalizedTo, entry);
    return { delivered: false, mode: 'test_outbox', messageId: `test-${Date.now()}` };
  }

  const cfg = getLiveSmtpConfig();
  if (!isSmtpConfigured()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(
        503,
        'Hệ thống chưa cấu hình Gmail SMTP để gửi mã xác thực. Vui lòng liên hệ quản trị viên.'
      );
    }

    devOutboxByEmail.set(normalizedTo, {
      to: normalizedTo,
      fullName,
      otpCode: String(otpCode),
      expiresMinutes,
      sentAt: new Date().toISOString(),
    });

    const boxLines = [
      '====================================================================',
      '[GiftCraft Gmail OTP - CHE DO PHAT TRIEN (CHUA CAU HINH SMTP_USER/PASS)]',
      `  Email nhan : ${normalizedTo}`,
      `  Khach hang : ${fullName}`,
      `  MA XAC THUC: ${otpCode}  (Hieu luc ${expiresMinutes} phut)`,
      '  De gui mail that toi Gmail, them SMTP_USER va SMTP_PASS (App Password)',
      '  vao file backend/.env.',
      '====================================================================',
    ];
    console.log(`\n${boxLines.join('\n')}\n`);
    logger.warn('Gmail SMTP chưa được cấu hình trong backend/.env — đang in mã OTP ra terminal Backend (development mode).', {
      email: normalizedTo,
      mode: 'dev_console',
    });
    return { delivered: false, mode: 'dev_console', messageId: `dev-${Date.now()}` };
  }

  try {
    const { result: info, portUsed } = await executeWithGmailFallback(cfg, (transport, activeCfg) =>
      transport.sendMail({
        from: activeCfg.from || `GiftCraft <${activeCfg.user}>`,
        to: normalizedTo,
        subject: `[GiftCraft] Mã xác nhận đăng ký tài khoản: ${otpCode}`,
        text: buildOtpEmailText({ fullName, otpCode, expiresMinutes }),
        html: buildOtpEmailHtml({ fullName, otpCode, expiresMinutes }),
      })
    );
    logger.info('Đã gửi email mã xác thực đăng ký qua Gmail SMTP.', {
      to: normalizedTo,
      messageId: info.messageId,
      portUsed,
    });
    return { delivered: true, mode: 'gmail_smtp', messageId: info.messageId, portUsed };
  } catch (err) {
    logger.error('Lỗi gửi email xác thực qua Gmail SMTP.', {
      to: normalizedTo,
      code: err.code || '',
      responseCode: err.responseCode || '',
      error: err.message,
    });
    throw mapSmtpErrorToAppError(err);
  }
}

async function verifySmtpConnection() {
  if (env.nodeEnv === 'test') {
    return {
      configured: true,
      mode: 'test_outbox',
      host: 'test.local',
      port_used: 0,
    };
  }
  if (!isSmtpConfigured()) {
    throw new AppError(
      503,
      'Chưa cấu hình SMTP_USER và SMTP_PASS (Gmail App Password 16 ký tự) trong file backend/.env.'
    );
  }
  const cfg = getLiveSmtpConfig();
  try {
    const { portUsed } = await executeWithGmailFallback(cfg, (transport) => transport.verify());
    return {
      configured: true,
      mode: 'gmail_smtp',
      host: cfg.host,
      port_used: portUsed,
    };
  } catch (err) {
    logger.error('Kiểm tra kết nối Gmail SMTP thất bại.', {
      code: err.code || '',
      responseCode: err.responseCode || '',
      error: err.message,
    });
    throw mapSmtpErrorToAppError(err);
  }
}

async function sendTestDiagnosticEmail({ to }) {
  const normalizedTo = String(to || '').trim().toLowerCase();
  if (env.nodeEnv === 'test') {
    const entry = {
      to: normalizedTo,
      fullName: 'Admin Diagnostic',
      otpCode: 'TEST',
      sentAt: new Date().toISOString(),
    };
    testOutboxByEmail.set(normalizedTo, entry);
    return {
      delivered: true,
      mode: 'test_outbox',
      host: 'test.local',
      port_used: 0,
      messageId: `test-diag-${Date.now()}`,
    };
  }
  if (!isSmtpConfigured()) {
    throw new AppError(
      503,
      'Chưa cấu hình SMTP_USER và SMTP_PASS (Gmail App Password 16 ký tự) trong file backend/.env.'
    );
  }
  const cfg = getLiveSmtpConfig();
  try {
    const { result: info, portUsed } = await executeWithGmailFallback(cfg, (transport, activeCfg) =>
      transport.sendMail({
        from: activeCfg.from || `GiftCraft <${activeCfg.user}>`,
        to: normalizedTo,
        subject: '[GiftCraft] Kiểm tra kết nối gửi Gmail SMTP thành công',
        text: 'Xin chào Quản trị viên,\n\nHệ thống GiftCraft đã kết nối và gửi email thành công qua Gmail SMTP.\nBạn có thể sử dụng tính năng gửi mã xác thực OTP đăng ký tài khoản ngay bây giờ.\n\nTrân trọng, GiftCraft.',
        html: `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;"><h2 style="color:#be123c;margin-top:0;">GiftCraft — Kết nối Gmail SMTP thành công</h2><p style="color:#334155;font-size:14px;line-height:1.6;">Hệ thống GiftCraft đã gửi thành công email kiểm tra qua máy chủ <strong>${escapeHtml(activeCfg.host)}:${portUsed}</strong>.</p><p style="color:#64748b;font-size:12px;">Thời gian: ${escapeHtml(new Date().toISOString())}</p></div>`,
      })
    );
    return {
      delivered: true,
      mode: 'gmail_smtp',
      host: cfg.host,
      port_used: portUsed,
      messageId: info.messageId,
    };
  } catch (err) {
    logger.error('Gửi email kiểm tra Gmail SMTP thất bại.', {
      to: normalizedTo,
      code: err.code || '',
      responseCode: err.responseCode || '',
      error: err.message,
    });
    throw mapSmtpErrorToAppError(err);
  }
}

function getLastTestEmail(email) {
  return testOutboxByEmail.get(String(email || '').trim().toLowerCase()) || null;
}

function clearTestEmails() {
  testOutboxByEmail.clear();
}

function getLastDevEmail(email) {
  if (env.nodeEnv === 'production') return null;
  return devOutboxByEmail.get(String(email || '').trim().toLowerCase()) || null;
}

async function sendNewOrderAdminAlertEmail({ order, customerName }) {
  if (env.nodeEnv === 'test') return { skipped: true, reason: 'test_env' };
  if (!isSmtpConfigured()) return { skipped: true, reason: 'smtp_not_configured' };

  const cfg = getLiveSmtpConfig();
  const adminInbox = String(process.env.ADMIN_ALERT_EMAIL || cfg.user || '').trim().toLowerCase();
  if (!adminInbox) return { skipped: true, reason: 'no_admin_email' };

  const totalFormatted = `${Number(order.total_amount || 0).toLocaleString('vi-VN')}đ`;
  const subject = `[GiftCraft] Đơn hàng mới ${order.order_code} (${totalFormatted})`;
  const text = [
    `Xin chào Quản trị viên GiftCraft,`,
    '',
    `Hệ thống vừa ghi nhận đơn hàng mới:`,
    `- Mã đơn: ${order.order_code}`,
    `- Khách đặt: ${customerName || order.recipient_name}`,
    `- Người nhận: ${order.recipient_name} (${order.recipient_phone})`,
    `- Địa chỉ giao: ${order.shipping_address}`,
    `- Thanh toán: ${order.payment_method}`,
    `- Tổng tiền: ${totalFormatted}`,
    '',
    'Vui lòng mở Trung tâm Quản trị GiftCraft để xác nhận và xử lý đơn hàng.',
  ].join('\n');

  const html = `<div style="font-family:Arial,sans-serif;max-width:540px;margin:0 auto;padding:24px;border:1px solid #fecdd3;border-radius:16px;background:#fff;">
    <h2 style="color:#be123c;margin-top:0;">🔔 GiftCraft — Có đơn hàng mới ${escapeHtml(order.order_code)}</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#334155;">
      <tr><td style="padding:6px 0;font-weight:700;width:130px;">Khách đặt:</td><td style="padding:6px 0;">${escapeHtml(customerName || order.recipient_name)}</td></tr>
      <tr><td style="padding:6px 0;font-weight:700;">Người nhận:</td><td style="padding:6px 0;">${escapeHtml(order.recipient_name)} (${escapeHtml(order.recipient_phone)})</td></tr>
      <tr><td style="padding:6px 0;font-weight:700;">Địa chỉ giao:</td><td style="padding:6px 0;">${escapeHtml(order.shipping_address)}</td></tr>
      <tr><td style="padding:6px 0;font-weight:700;">Thanh toán:</td><td style="padding:6px 0;">${escapeHtml(order.payment_method)}</td></tr>
      <tr><td style="padding:6px 0;font-weight:700;">Tổng tiền:</td><td style="padding:6px 0;font-weight:800;color:#be123c;">${escapeHtml(totalFormatted)}</td></tr>
    </table>
  </div>`;

  try {
    const { result: info, portUsed } = await executeWithGmailFallback(cfg, (transport, activeCfg) =>
      transport.sendMail({
        from: activeCfg.from || `GiftCraft <${activeCfg.user}>`,
        to: adminInbox,
        subject,
        text,
        html,
      })
    );
    logger.info('Đã gửi email thông báo đơn hàng mới tới Quản trị viên.', {
      orderCode: order.order_code,
      messageId: info.messageId,
      portUsed,
    });
    return { delivered: true, messageId: info.messageId, portUsed };
  } catch (err) {
    logger.warn('Không thể gửi email thông báo đơn hàng mới (đơn hàng vẫn đã tạo thành công).', {
      orderCode: order.order_code,
      error: err.message,
    });
    return { delivered: false, error: err.message };
  }
}

module.exports = {
  isSmtpConfigured,
  sendRegistrationOtpEmail,
  sendNewOrderAdminAlertEmail,
  verifySmtpConnection,
  sendTestDiagnosticEmail,
  getLastTestEmail,
  clearTestEmails,
  getLastDevEmail,
};
