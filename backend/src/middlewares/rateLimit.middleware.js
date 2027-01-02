const net = require('net');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const env = require('../config/env');

// FIX-32: shops, classrooms and mobile carriers put many people behind one IP address.
// Signed-in people are counted per account; shared IP counters are sized for a whole room.
const MINUTE = 60 * 1000;
const LIMITS = {
  account: 1500, // requests per 15 minutes for one signed-in account
  guestIp: 3000, // requests per 15 minutes for all guests on one network
  credentialFailures: 100, // wrong passwords / codes per 15 minutes on one network (each account also locks itself)
  passwordChangeFailures: 10, // wrong current password per 15 minutes for one account
  otpEmails: 60, // verification emails per 15 minutes on one network (each address also has its own cooldown)
  orders: 10, // orders created per 10 minutes for one account
  stockAlerts: 30, // back-in-stock sign-ups per 10 minutes
};

// FIX-74: Render and Railway put a varying number of proxies in front of the app, so req.ip can be one of their own
// machines and everybody would share one counter. Their edge writes the visitor's address in a header of its own
// (Render sits behind Cloudflare). Elsewhere these headers can be forged, so they are ignored.
function clientIp(req) {
  const header = env.onRender ? 'cf-connecting-ip' : env.onRailway ? 'x-real-ip' : null;
  const realIp = header ? String(req.headers[header] || '').trim() : '';
  return net.isIP(realIp) ? realIp : req.ip;
}

// Only a token we signed gets its own counter, otherwise random tokens would bypass the IP limit
function callerKey(req) {
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7).trim(), env.jwtSecret);
      if (payload?.id) return `user:${payload.id}`;
    } catch (_) {
      // Invalid or expired token: count as a guest
    }
  }
  return `ip:${clientIp(req)}`;
}

function createLimiter({ message, ...options }) {
  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    ...options,
    handler: (req, res) => {
      const waitMs = new Date(req.rateLimit.resetTime).getTime() - Date.now();
      const minutes = Math.max(1, Math.ceil(waitMs / MINUTE));
      res.status(429).json({ success: false, message: `${message} Vui lòng thử lại sau ${minutes} phút.` });
    },
  });
}

function applyRateLimits(app, overrides = {}) {
  const limits = { ...LIMITS, ...overrides };
  const ipKey = (req) => `ip:${clientIp(req)}`;

  const credentialLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    max: limits.credentialFailures,
    keyGenerator: ipKey,
    skipSuccessfulRequests: true,
    message: 'Mạng bạn đang dùng có quá nhiều lần nhập sai mật khẩu hoặc mã xác thực.',
  });
  const passwordChangeLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    max: limits.passwordChangeFailures,
    keyGenerator: callerKey,
    skipSuccessfulRequests: true,
    message: 'Bạn đã nhập sai mật khẩu hiện tại quá nhiều lần.',
  });
  const otpEmailLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    max: limits.otpEmails,
    keyGenerator: ipKey,
    message: 'Mạng bạn đang dùng đã yêu cầu quá nhiều mã xác thực.',
  });
  const orderLimiter = createLimiter({
    windowMs: 10 * MINUTE,
    max: limits.orders,
    keyGenerator: callerKey,
    skipFailedRequests: true,
    message: 'Bạn vừa đặt nhiều đơn liên tiếp.',
  });
  const stockAlertLimiter = createLimiter({
    windowMs: 10 * MINUTE,
    max: limits.stockAlerts,
    keyGenerator: callerKey,
    message: 'Bạn đăng ký nhận tin quá nhanh.',
  });

  app.use(
    '/api',
    createLimiter({
      windowMs: 15 * MINUTE,
      max: (req) => (callerKey(req).startsWith('user:') ? limits.account : limits.guestIp),
      keyGenerator: callerKey,
      message: 'Hệ thống đang nhận quá nhiều lượt truy cập từ bạn hoặc mạng bạn đang dùng.',
    })
  );
  app.post(
    ['/api/auth/login', '/api/auth/register/verify-otp', '/api/auth/forgot-password/reset'],
    credentialLimiter
  );
  app.post(
    ['/api/auth/register/request-otp', '/api/auth/register/resend-otp', '/api/auth/forgot-password/request-otp'],
    otpEmailLimiter
  );
  app.put('/api/auth/password', passwordChangeLimiter);
  // FIX-65: the order routes also answer on /api/payments, so both addresses share one counter
  app.post(['/api/orders', '/api/payments'], orderLimiter);
  app.post('/api/products/:id/stock-alert', stockAlertLimiter);
}

module.exports = { applyRateLimits, LIMITS };
