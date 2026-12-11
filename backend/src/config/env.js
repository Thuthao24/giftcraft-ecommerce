const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

function parseOrigins(rawList, fallbackOrigin) {
  const items = String(rawList || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const cleanFallback = String(fallbackOrigin || '').trim().replace(/\/+$/, '');
  if (cleanFallback && !items.includes(cleanFallback)) {
    items.unshift(cleanFallback);
  }
  return items;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const frontendUrl = String(process.env.FRONTEND_URL || 'http://localhost:5173').trim().replace(/\/+$/, '');
const corsOrigins = parseOrigins(process.env.CORS_ORIGINS, process.env.FRONTEND_URL || (nodeEnv === 'production' ? '' : frontendUrl));

const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv,
  frontendUrl,
  corsOrigins,
  trustProxy: process.env.TRUST_PROXY !== undefined ? (process.env.TRUST_PROXY === 'true' ? 1 : Number(process.env.TRUST_PROXY) || false) : (nodeEnv === 'production' ? 1 : false),
  serveFrontend: parseBool(process.env.SERVE_FRONTEND, false),
  seedOnBoot: parseBool(process.env.SEED_ON_BOOT, nodeEnv !== 'production'),
  allowDemoVnpay: parseBool(process.env.ALLOW_DEMO_VNPAY, false),
  allowSqliteInProd: parseBool(process.env.ALLOW_SQLITE_IN_PROD, false),
  dbClient: (process.env.DB_CLIENT || 'mysql').toLowerCase(),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'giftcraft_db',
    connectionLimit: Math.max(5, Number(process.env.DB_CONNECTION_LIMIT || 15)),
    ssl: parseBool(process.env.DB_SSL, false),
    sslRejectUnauthorized: parseBool(process.env.DB_SSL_REJECT_UNAUTHORIZED, true),
  },
  sqlitePath: process.env.SQLITE_PATH || ':memory:',
  jwtSecret: process.env.JWT_SECRET || 'giftcraft_dev_jwt_secret_key_change_in_prod',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminInitialPassword: String(process.env.ADMIN_INITIAL_PASSWORD || '').trim(),
  vnpay: {
    tmnCode: process.env.VNP_TMN_CODE || 'DEMO_TMN_CODE',
    hashSecret: process.env.VNP_HASH_SECRET || 'DEMO_VNPAY_SANDBOX_SECRET_KEY_32CHARS',
    url: process.env.VNP_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    returnUrl: process.env.VNP_RETURN_URL || `${frontendUrl}/payment-result`,
  },
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE === 'true' : Number(process.env.SMTP_PORT || 465) === 465,
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, ''),
    from: String(process.env.SMTP_FROM || process.env.SMTP_USER || 'GiftCraft <no-reply@giftcraft.vn>').trim(),
  },
};

function validateProductionEnv() {
  if (env.nodeEnv !== 'production') return;
  const errors = [];
  const secret = String(env.jwtSecret || '').trim();
  if (
    secret.length < 32 ||
    secret.includes('change_this') ||
    secret.includes('giftcraft_dev') ||
    secret === 'secret'
  ) {
    errors.push('JWT_SECRET phải có độ dài tối thiểu 32 ký tự và không sử dụng khóa mặc định.');
  }
  if (env.dbClient !== 'mysql' && !env.allowSqliteInProd) {
    errors.push('NODE_ENV=production bắt buộc DB_CLIENT=mysql (hoặc đặt ALLOW_SQLITE_IN_PROD=true nếu chạy thử nghiệm đặc biệt).');
  }
  if (!env.serveFrontend && !env.corsOrigins.length) {
    errors.push('Khi triển khai tách riêng (SERVE_FRONTEND=false), bắt buộc cấu hình FRONTEND_URL hoặc CORS_ORIGINS.');
  }
  if (errors.length > 0) {
    throw new Error(`Cấu hình Production chưa an toàn:\n- ${errors.join('\n- ')}`);
  }
}

env.validateProductionEnv = validateProductionEnv;

module.exports = env;
