const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const env = require('../config/env');

const ENV_FILE_PATH = path.resolve(__dirname, '../../.env');

function stripQuotes(val) {
  const s = String(val || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function getLiveVnpayConfig() {
  if (env.nodeEnv === 'test') {
    return { ...env.vnpay };
  }
  let fileVars = {};
  try {
    if (fs.existsSync(ENV_FILE_PATH)) {
      fileVars = dotenv.parse(fs.readFileSync(ENV_FILE_PATH, 'utf8'));
    }
  } catch (_) {
    fileVars = {};
  }
  return {
    tmnCode: stripQuotes(fileVars.VNP_TMN_CODE || env.vnpay.tmnCode || 'DEMO_TMN_CODE'),
    hashSecret: stripQuotes(fileVars.VNP_HASH_SECRET || env.vnpay.hashSecret || 'DEMO_VNPAY_SANDBOX_SECRET_KEY_32CHARS'),
    url: stripQuotes(fileVars.VNP_URL || env.vnpay.url || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'),
    returnUrl: stripQuotes(fileVars.VNP_RETURN_URL || env.vnpay.returnUrl || `${env.frontendUrl}/payment-result`),
  };
}

function isDemoSandboxMode() {
  if (env.nodeEnv === 'production' && !env.allowDemoVnpay) return false;
  const cfg = getLiveVnpayConfig();
  const tmn = String(cfg.tmnCode || '').trim().toUpperCase();
  const secret = String(cfg.hashSecret || '').trim().toUpperCase();
  return !tmn || !secret || tmn.startsWith('DEMO') || secret.startsWith('DEMO');
}

function resolveSafeFrontendOrigin(frontendOrigin = '') {
  const defaultOrigin = String(env.frontendUrl || 'http://localhost:5173').replace(/\/+$/, '');
  const candidate = String(frontendOrigin || '').trim().replace(/\/+$/, '');
  if (!candidate) return defaultOrigin;
  if (env.nodeEnv === 'production') {
    const allowed = Array.isArray(env.corsOrigins) ? env.corsOrigins : [];
    return allowed.includes(candidate) ? candidate : defaultOrigin;
  }
  return /^https?:\/\//i.test(candidate) ? candidate : defaultOrigin;
}

function normalizeClientIp(rawIp) {
  const first = String(rawIp || '').split(',')[0].trim();
  if (!first) return '127.0.0.1';
  const stripped = first.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(stripped)) {
    return stripped;
  }
  return '127.0.0.1';
}

function sanitizeOrderInfo(rawInfo) {
  return String(rawInfo || 'Thanh toan don hang GiftCraft')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

// Strict GMT+7 (Asia/Ho_Chi_Minh) formatter required by VNPay 2.1.0 specification
function formatVnpDateGmt7(ms = Date.now()) {
  const gmt7 = new Date(ms + 7 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    gmt7.getUTCFullYear() +
    pad(gmt7.getUTCMonth() + 1) +
    pad(gmt7.getUTCDate()) +
    pad(gmt7.getUTCHours()) +
    pad(gmt7.getUTCMinutes()) +
    pad(gmt7.getUTCSeconds())
  );
}

function sortObject(obj) {
  const sorted = {};
  Object.keys(obj)
    .sort()
    .forEach((key) => {
      sorted[key] = encodeURIComponent(String(obj[key])).replace(/%20/g, '+');
    });
  return sorted;
}

function buildSignData(params) {
  const sorted = sortObject(params);
  return Object.keys(sorted)
    .map((k) => `${k}=${sorted[k]}`)
    .join('&');
}

function createSignature(signData) {
  const cfg = getLiveVnpayConfig();
  return crypto
    .createHmac('sha512', cfg.hashSecret)
    .update(Buffer.from(signData, 'utf-8'))
    .digest('hex');
}

function buildPaymentUrl({ txnRef, amount, orderInfo, ipAddr = '127.0.0.1', frontendOrigin = '' }) {
  const cfg = getLiveVnpayConfig();
  const nowMs = Date.now();
  const expireMs = nowMs + 15 * 60 * 1000;
  const cleanOrigin = resolveSafeFrontendOrigin(frontendOrigin);
  const returnUrl = isDemoSandboxMode() ? `${cleanOrigin}/payment-result` : cfg.returnUrl;

  const params = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: cfg.tmnCode,
    vnp_Locale: 'vn',
    vnp_CurrCode: 'VND',
    vnp_TxnRef: String(txnRef),
    vnp_OrderInfo: sanitizeOrderInfo(orderInfo),
    vnp_OrderType: 'other',
    vnp_Amount: Math.round(Number(amount) * 100),
    vnp_ReturnUrl: returnUrl,
    vnp_IpAddr: normalizeClientIp(ipAddr),
    vnp_CreateDate: formatVnpDateGmt7(nowMs),
    vnp_ExpireDate: formatVnpDateGmt7(expireMs),
  };

  const signData = buildSignData(params);
  const secureHash = createSignature(signData);
  const gatewayBase = isDemoSandboxMode() ? `${cleanOrigin}/vnpay-sandbox` : cfg.url;
  return `${gatewayBase}?${signData}&vnp_SecureHash=${secureHash}`;
}

function buildSignedReturnQuery({
  txnRef,
  amount,
  orderInfo,
  bankCode = 'NCB',
  responseCode = '00',
  providerTxnNo = '',
}) {
  const cfg = getLiveVnpayConfig();
  const cleanCode = String(responseCode || '24').trim();
  const txnNo = providerTxnNo || (cleanCode === '00' ? String(Date.now()).slice(-10) : '0');
  const params = {
    vnp_Amount: Math.round(Number(amount) * 100),
    vnp_BankCode: String(bankCode || 'NCB').toUpperCase(),
    vnp_CardType: 'ATM',
    vnp_OrderInfo: sanitizeOrderInfo(orderInfo),
    vnp_PayDate: formatVnpDateGmt7(Date.now()),
    vnp_ResponseCode: cleanCode,
    vnp_TmnCode: cfg.tmnCode,
    vnp_TransactionNo: txnNo,
    vnp_TransactionStatus: cleanCode === '00' ? '00' : '02',
    vnp_TxnRef: String(txnRef),
  };
  const signData = buildSignData(params);
  const secureHash = createSignature(signData);
  return `${signData}&vnp_SecureHash=${secureHash}`;
}

function verifyReturnParams(query) {
  const receivedHash = query.vnp_SecureHash;
  if (!receivedHash) return false;
  const clone = { ...query };
  delete clone.vnp_SecureHash;
  delete clone.vnp_SecureHashType;
  const signData = buildSignData(clone);
  const expectedHash = createSignature(signData);
  if (receivedHash.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(receivedHash.toLowerCase()),
    Buffer.from(expectedHash.toLowerCase())
  );
}

module.exports = {
  getLiveVnpayConfig,
  isDemoSandboxMode,
  normalizeClientIp,
  formatVnpDateGmt7,
  buildPaymentUrl,
  buildSignedReturnQuery,
  verifyReturnParams,
  createSignature,
  buildSignData,
};
