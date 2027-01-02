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
// FIX-76: the address is only known after the first deploy, so use the one the host provides until FRONTEND_URL is filled in.
// Without any address every sign-in and order from the shop's own pages would be refused as a foreign origin.
const hostedUrl =
  process.env.RENDER_EXTERNAL_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '');
const siteUrl = process.env.FRONTEND_URL || hostedUrl;
const frontendUrl = String(siteUrl || 'http://localhost:5173').trim().replace(/\/+$/, '');
const corsOrigins = parseOrigins(process.env.CORS_ORIGINS, siteUrl || (nodeEnv === 'production' ? '' : frontendUrl));

const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv,
  // Each host sets its own marker in every container it runs
  onRender: parseBool(process.env.RENDER, false),
  onRailway: Boolean(process.env.RAILWAY_PROJECT_ID),
  frontendUrl,
  corsOrigins,
  trustProxy: process.env.TRUST_PROXY !== undefined ? (process.env.TRUST_PROXY === 'true' ? 1 : Number(process.env.TRUST_PROXY) || false) : (nodeEnv === 'production' ? 1 : false),
  serveFrontend: parseBool(process.env.SERVE_FRONTEND, false),
  seedOnBoot: parseBool(process.env.SEED_ON_BOOT, nodeEnv !== 'production'),
  allowDemoVnpay: parseBool(process.env.ALLOW_DEMO_VNPAY, false),
  allowSqliteInProd: parseBool(process.env.ALLOW_SQLITE_IN_PROD, false),
  dbClient: (process.env.DB_CLIENT || 'mysql').toLowerCase(),
  db: {
    host: process.env.DB_HOST || process.env.MYSQLHOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || process.env.MYSQLPORT || 3306),
    user: process.env.DB_USER || process.env.MYSQLUSER || 'root',
    password: process.env.DB_PASSWORD || process.env.MYSQLPASSWORD || '',
    database: process.env.DB_NAME || process.env.MYSQLDATABASE || 'giftcraft_db',
    connectionLimit: Math.max(5, Number(process.env.DB_CONNECTION_LIMIT || 15)),
    ssl: parseBool(process.env.DB_SSL, false),
    sslRejectUnauthorized: parseBool(process.env.DB_SSL_REJECT_UNAUTHORIZED, true),
    // FIX-70: the provider's CA certificate (PEM). Hosting panels may flatten it to one line with "\n" written out.
    sslCa: String(process.env.DB_SSL_CA || '').replace(/\\n/g, '\n').trim(),
  },
  sqlitePath: process.env.SQLITE_PATH || ':memory:',
  jwtSecret: process.env.JWT_SECRET || 'giftcraft_dev_jwt_secret_key_change_in_prod',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminInitialPassword: String(process.env.ADMIN_INITIAL_PASSWORD || '').trim(),
  // The admin's real address: used to sign in, to reset the password and to receive new-order emails
  adminEmail: String(process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  vnpay: {
    tmnCode: process.env.VNP_TMN_CODE || 'DEMO_TMN_CODE',
    hashSecret: process.env.VNP_HASH_SECRET || 'DEMO_VNPAY_SANDBOX_SECRET_KEY_32CHARS',
    url: process.env.VNP_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    returnUrl: process.env.VNP_RETURN_URL || `${frontendUrl}/payment-result`,
  },
  // FIX-30: email over HTTPS. Render (free) and Railway (Free, Trial, Hobby) block the SMTP ports that Gmail needs.
  gas: {
    url: String(process.env.GAS_MAIL_URL || '').trim(),
    secret: String(process.env.GAS_MAIL_SECRET || '').trim(),
    senderEmail: String(process.env.GAS_SENDER_EMAIL || '').trim().toLowerCase(),
    senderName: String(process.env.GAS_SENDER_NAME || 'GiftCraft').trim() || 'GiftCraft',
  },
  brevo: {
    apiKey: String(process.env.BREVO_API_KEY || '').trim(),
    senderEmail: String(process.env.BREVO_SENDER_EMAIL || '').trim().toLowerCase(),
    senderName: String(process.env.BREVO_SENDER_NAME || 'GiftCraft').trim(),
    apiUrl: 'https://api.brevo.com/v3',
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
