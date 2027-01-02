const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText } = require('../../utils/sanitize');
const { DEFAULT_EXPRESS_EXCLUDED } = require('../../utils/deliveryAreas');
const { logAdminAudit } = require('../../utils/auditLog');
const settingsRepository = require('./settings.repository');

const wholeNumber = (label, min, max) => (value) => {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new AppError(400, `${label} phải là số nguyên từ ${min} đến ${max}.`);
  }
  return num;
};

// Shop rules the admin may change without touching code
const SETTINGS = {
  delivery_max_days: { fallback: 60, parse: wholeNumber('Số ngày đặt trước tối đa', 1, 365) },
  confirm_alert_hours: { fallback: 4, parse: wholeNumber('Số giờ chờ xác nhận', 1, 72) },
  express_excluded_areas: {
    fallback: DEFAULT_EXPRESS_EXCLUDED,
    parse: (value) => {
      const list = Array.isArray(value) ? value : String(value || '').split(/[,\n]/);
      return [...new Set(list.map((v) => sanitizePlainText(v, { maxLength: 100 })).filter(Boolean))].slice(0, 200);
    },
  },
};

async function getSettings(exec = db) {
  const rows = await settingsRepository.findAllSettings(exec);
  const stored = new Map(rows.map((r) => [r.setting_key, r.setting_value]));
  const result = {};
  for (const [name, spec] of Object.entries(SETTINGS)) {
    result[name] = spec.fallback;
    if (!stored.has(name)) continue;
    try {
      result[name] = spec.parse(JSON.parse(stored.get(name)));
    } catch (_) {
      // Unreadable value: keep the safe default
    }
  }
  return result;
}

async function saveSettings(patch) {
  const entries = Object.entries(patch || {}).filter(([name]) => SETTINGS[name]);
  if (!entries.length) throw new AppError(400, 'Không có cài đặt nào để lưu.');
  const parsed = entries.map(([name, value]) => [name, JSON.stringify(SETTINGS[name].parse(value))]);
  await db.withTransaction(async (tx) => {
    for (const [name, value] of parsed) {
      await settingsRepository.replaceSetting(name, value, tx);
    }
  });
  return getSettings();
}

async function updateSettings(patch, actor) {
  const before = await getSettings();
  const saved = await saveSettings(patch);
  await logAdminAudit({
    actor,
    action: 'SETTINGS_UPDATE',
    entityType: 'settings',
    entityId: 'app_settings',
    summary: `Cập nhật cài đặt giao hàng (đặt trước tối đa ${saved.delivery_max_days} ngày)`,
    before,
    after: saved,
  });
  return saved;
}

module.exports = {
  getSettings,
  saveSettings,
  updateSettings,
};
