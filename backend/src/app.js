const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const db = require('./config/db');
const logger = require('./utils/logger');
const { AppError, notFoundHandler, errorHandler } = require('./middlewares/error.middleware');

const authRoutes = require('./modules/auth/auth.routes');
const catalogRoutes = require('./modules/catalog/catalog.routes');
const giftboxRoutes = require('./modules/giftbox/giftbox.routes');
const recommendationRoutes = require('./modules/recommendation/recommendation.routes');
const cartRoutes = require('./modules/cart/cart.routes');
const voucherRoutes = require('./modules/voucher/voucher.routes');
const shippingRoutes = require('./modules/shipping/shipping.routes');
const orderRoutes = require('./modules/order/order.routes');
const reviewRoutes = require('./modules/review/review.routes');
const returnRoutes = require('./modules/returnRequest/return.routes');
const crmRoutes = require('./modules/crm/crm.routes');
const analyticsRoutes = require('./modules/analytics/analytics.routes');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', env.trustProxy);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (env.nodeEnv !== 'production' || !origin) {
        return callback(null, true);
      }
      const normalized = String(origin).trim().replace(/\/+$/, '');
      if (env.corsOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(new AppError(403, 'Origin không được phép truy cập API này.'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
  })
);

app.use((req, res, next) => {
  const incomingId = String(req.headers['x-request-id'] || '').trim();
  const safeId = /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
  req.requestId = safeId;
  res.setHeader('X-Request-Id', safeId);

  const startedAt = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    if (res.statusCode >= 400 || durationMs > 500) {
      const level = res.statusCode >= 500 ? 'error' : 'warn';
      logger[level]('HTTP request completed', {
        requestId: safeId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
      });
    }
  });
  next();
});

app.use(express.json({ limit: '1mb' }));

// Serve synced local product & packaging images if bundled alongside backend
const imagesDir = path.resolve(__dirname, '../../frontend/public/images');
if (fs.existsSync(imagesDir)) {
  app.use('/images', express.static(imagesDir, { maxAge: '1d' }));
}

if (env.nodeEnv !== 'test') {
  const apiGlobalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Hệ thống đang nhận quá nhiều yêu cầu, vui lòng thử lại sau ít phút.' },
  });
  const strictAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Bạn thao tác đăng nhập/OTP quá nhiều lần, vui lòng thử lại sau 15 phút.' },
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 80,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Quá nhiều yêu cầu xác thực, vui lòng thử lại sau.' },
  });
  const orderLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Bạn đang thao tác đặt hàng quá nhanh, vui lòng thử lại sau ít phút.' },
  });

  app.use('/api', apiGlobalLimiter);
  app.use('/api/auth/login', strictAuthLimiter);
  app.use('/api/auth/register/request-otp', strictAuthLimiter);
  app.use('/api/auth/register/resend-otp', strictAuthLimiter);
  app.use('/api/auth/register/verify-otp', strictAuthLimiter);
  app.use('/api/auth/forgot-password/request-otp', strictAuthLimiter);
  app.use('/api/auth/forgot-password/reset', strictAuthLimiter);
  app.use('/api/auth', authLimiter);
  app.post('/api/orders', orderLimiter);
  app.post(
    '/api/products/:id/stock-alert',
    rateLimit({
      windowMs: 10 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, message: 'Bạn đăng ký nhận tin quá nhanh, vui lòng thử lại sau ít phút.' },
    })
  );
}

app.get('/api/health', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const dbCheck = await db.pingDb();
    // FIX-03: Piggyback throttled VNPay expiry sweep on health pings (non-fatal so health never breaks)
    if (typeof orderRoutes.expireUnpaidVnpayOrdersThrottled === 'function') {
      try {
        await orderRoutes.expireUnpaidVnpayOrdersThrottled(60000);
      } catch (expErr) {
        logger.warn('Non-fatal unpaid VNPay expiry sweep failed during /api/health', {
          requestId: req.requestId,
          error: expErr.message,
        });
      }
    }
    return res.json({
      success: true,
      service: 'GiftCraft API',
      db_client: env.dbClient,
      db_status: 'up',
      latency_ms: dbCheck.latencyMs,
      uptime_sec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Healthcheck DB readiness failed', { requestId: req.requestId, error: err.message });
    return res.status(503).json({
      success: false,
      service: 'GiftCraft API',
      db_client: env.dbClient,
      db_status: 'down',
      timestamp: new Date().toISOString(),
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api', catalogRoutes);
app.use('/api/giftbox', giftboxRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/vouchers', voucherRoutes);
app.use('/api/shipping', shippingRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', orderRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/admin/crm', crmRoutes);
app.use('/api/admin/analytics', analyticsRoutes);

const frontendDistDir = path.resolve(__dirname, '../../frontend/dist');
if (env.serveFrontend && fs.existsSync(frontendDistDir)) {
  app.use(
    '/assets',
    express.static(path.join(frontendDistDir, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  app.use(express.static(frontendDistDir, { index: false }));
  app.get(/^\/(?!api\/|images\/).*/, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(frontendDistDir, 'index.html'));
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
