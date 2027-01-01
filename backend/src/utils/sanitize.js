const { AppError } = require('../middlewares/error.middleware');

const HTML_TAG_REGEX = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>]*)?\/?>/g;
const SCRIPT_BLOCK_REGEX = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_BLOCK_REGEX = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const DANGEROUS_URI_OR_HANDLER_REGEX = /(?:javascript\s*:|vbscript\s*:|on[a-z]+\s*=)/i;

function containsHtmlMarkup(value) {
  const raw = String(value ?? '');
  if (!raw) return false;
  HTML_TAG_REGEX.lastIndex = 0;
  SCRIPT_BLOCK_REGEX.lastIndex = 0;
  STYLE_BLOCK_REGEX.lastIndex = 0;
  return (
    SCRIPT_BLOCK_REGEX.test(raw) ||
    STYLE_BLOCK_REGEX.test(raw) ||
    HTML_TAG_REGEX.test(raw) ||
    DANGEROUS_URI_OR_HANDLER_REGEX.test(raw)
  );
}

/**
 * Strips script/style blocks and HTML tags while preserving innocent text like "<3" heart emoticons.
 * When `rejectHtml` is true, throws AppError(400) if HTML/script markup is detected.
 */
function sanitizePlainText(value, { rejectHtml = false, fieldLabel = 'Dữ liệu đầu vào', maxLength = 0 } = {}) {
  const raw = String(value ?? '');
  if (rejectHtml && containsHtmlMarkup(raw)) {
    throw new AppError(400, `${fieldLabel} không được chứa thẻ HTML hoặc mã kịch bản.`);
  }

  let cleaned = raw
    .replace(SCRIPT_BLOCK_REGEX, '')
    .replace(STYLE_BLOCK_REGEX, '')
    .replace(HTML_TAG_REGEX, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();

  if (maxLength > 0 && cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength).trim();
  }
  return cleaned;
}

/**
 * Formats a value safely as a RFC-4180 CSV cell and neutralizes Excel/Sheets CSV Formula Injection
 * by prefixing a leading apostrophe (') when the cell starts with =, +, -, @, tab, or CR.
 */
function escapeCsvCell(value) {
  let str = String(value ?? '');
  const isPlainNumber = /^-?\d+(?:\.\d+)?$/.test(str); // negative profit must stay a number in Excel
  if (!isPlainNumber && /^[\t\r ]*[=+\-@]|^[\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function parsePositiveInt(value, fieldLabel = 'ID') {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) {
    throw new AppError(400, `${fieldLabel} không hợp lệ (phải là số nguyên dương).`);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 1) {
    throw new AppError(400, `${fieldLabel} không hợp lệ (phải là số nguyên dương).`);
  }
  return num;
}

function parseOptionalFiniteNumber(value, { min = 0, max = 1e11, fieldLabel = 'Giá trị số' } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new AppError(400, `${fieldLabel} không hợp lệ.`);
  }
  return num;
}

function validateSafeUrl(value, fieldLabel = 'Đường dẫn') {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/[\u0000-\u001F\u007F]/.test(raw)) {
    throw new AppError(400, `${fieldLabel} chứa ký tự điều khiển không hợp lệ.`);
  }
  if (/^(?:javascript|vbscript|data):/i.test(raw)) {
    throw new AppError(400, `${fieldLabel} không được sử dụng giao thức nguy hiểm.`);
  }
  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) {
      throw new AppError(400, `${fieldLabel} không hợp lệ.`);
    }
    return raw;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    throw new AppError(400, `${fieldLabel} phải là URL http(s):// hoặc đường dẫn nội bộ "/...".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(400, `${fieldLabel} chỉ hỗ trợ giao thức http:// hoặc https://.`);
  }
  return raw;
}

/** UTC SQL bounds for a calendar day typed by a user in Vietnam (UTC+7). Returns null when the input is not YYYY-MM-DD. */
function vnDayToSqlUtc(value, endOfDay = false) {
  const day = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T${endOfDay ? '23:59:59' : '00:00:00'}+07:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : null;
}

/** DB timestamps are UTC; MySQL returns Date objects while SQLite returns 'YYYY-MM-DD HH:MM:SS' strings. */
function dbTimeToMs(ts) {
  if (!ts) return NaN;
  if (ts instanceof Date) return ts.getTime();
  const str = String(ts).trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(str) ? `${str.replace(' ', 'T')}Z` : str);
}

module.exports = {
  vnDayToSqlUtc,
  dbTimeToMs,
  containsHtmlMarkup,
  sanitizePlainText,
  escapeCsvCell,
  parsePositiveInt,
  parseOptionalFiniteNumber,
  validateSafeUrl,
};
