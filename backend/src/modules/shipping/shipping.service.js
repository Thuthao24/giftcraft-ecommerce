const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');
const { logAdminAudit } = require('../../utils/auditLog');
const shippingRepository = require('./shipping.repository');

const VALID_ZONES = new Set(['inner_city', 'outer_province', 'all']);

function resolveZoneFromHub(deliveryHub) {
  const clean = String(deliveryHub || 'Ho Chi Minh').trim().toLowerCase();
  if (clean === 'ho chi minh' || clean === 'tp.hcm' || clean === 'tp. hồ chí minh' || clean === 'hcm') {
    return 'inner_city';
  }
  return 'outer_province';
}

function parseMaxFreeship(value, current = null) {
  if (value === undefined) return current;
  if (value === null || String(value).trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) throw new AppError(400, 'Mức trợ giá freeship tối đa phải >= 0.');
  return num > 0 ? num : null;
}

async function calculateShippingFee(shippingMethodId, subtotal, exec = db, deliveryHub = 'Ho Chi Minh') {
  const requiredZone = resolveZoneFromHub(deliveryHub);
  let method;

  if (shippingMethodId) {
    method = await shippingRepository.findActiveMethodById(Number(shippingMethodId), exec);
    if (!method) throw new AppError(400, 'Phương thức vận chuyển không hợp lệ.');
    if (method.zone !== 'all' && method.zone !== requiredZone) {
      throw new AppError(
        400,
        requiredZone === 'outer_province'
          ? `Phương thức "${method.name}" chỉ áp dụng nội thành TP.HCM, không dùng cho đơn ngoại tỉnh (${deliveryHub}).`
          : `Phương thức "${method.name}" chỉ áp dụng cho đơn ngoại tỉnh.`
      );
    }
  } else {
    method = await shippingRepository.findFirstActiveMethodForZone(requiredZone, exec);
    if (!method) {
      // FIX-67: no active method means the shop does not deliver there, not that delivery is free
      throw new AppError(400, 'Cửa hàng đang tạm ngưng giao tới khu vực này. Vui lòng chọn địa chỉ khác hoặc liên hệ cửa hàng.');
    }
  }

  const baseFee = Number(method.fee || 0);
  const threshold = Number(method.free_shipping_threshold || 0);
  const qualifiesFreeship = Number(subtotal) >= threshold;
  const maxDiscount =
    method.max_freeship_discount !== null &&
    method.max_freeship_discount !== undefined &&
    Number(method.max_freeship_discount) > 0
      ? Number(method.max_freeship_discount)
      : null;

  let shippingFee = baseFee;
  let shippingSubsidy = 0;
  let isFreeship = false;

  if (qualifiesFreeship && baseFee > 0) {
    if (maxDiscount !== null && maxDiscount < baseFee) {
      shippingSubsidy = maxDiscount;
      shippingFee = baseFee - maxDiscount;
      isFreeship = shippingFee === 0;
    } else {
      shippingSubsidy = baseFee;
      shippingFee = 0;
      isFreeship = true;
    }
  } else if (qualifiesFreeship && baseFee === 0) {
    shippingSubsidy = 0;
    shippingFee = 0;
    isFreeship = true;
  }

  return {
    method,
    zone: requiredZone,
    shipping_fee: shippingFee,
    shipping_subsidy: shippingSubsidy,
    is_freeship: isFreeship,
  };
}

async function listPublicMethods(hub) {
  if (hub) {
    const zone = resolveZoneFromHub(hub);
    return shippingRepository.findActiveMethodsByZone(zone);
  }
  return shippingRepository.findAllActiveMethods();
}

async function previewShippingFee(body = {}) {
  const rawSubtotal = Number(body.subtotal || 0);
  const discountAmount = Math.max(0, Number(body.discount_amount || 0));
  const netSubtotal = Math.max(0, rawSubtotal - discountAmount);
  return calculateShippingFee(
    body.shipping_method_id,
    netSubtotal,
    db,
    body.delivery_hub || 'Ho Chi Minh'
  );
}

async function listAdminMethods() {
  return shippingRepository.findAllMethods();
}

async function createMethod(body = {}, actor) {
  const {
    code,
    name,
    zone = 'all',
    fee = 0,
    free_shipping_threshold = 500000,
    estimated_days = '2–3 ngày',
  } = body;
  if (!code || !name) throw new AppError(400, 'Mã và tên phương thức vận chuyển là bắt buộc.');
  if (!VALID_ZONES.has(String(zone))) {
    throw new AppError(400, 'Khu vực áp dụng chỉ nhận inner_city, outer_province hoặc all.');
  }
  if (!(Number(fee) >= 0) || !(Number(free_shipping_threshold) >= 0)) {
    throw new AppError(400, 'Phí vận chuyển và ngưỡng freeship phải >= 0.');
  }
  const insertId = await shippingRepository.createMethod({
    code: String(code).trim().toUpperCase(),
    name: String(name).trim(),
    zone,
    fee: Number(fee),
    free_shipping_threshold: Number(free_shipping_threshold),
    max_freeship_discount: parseMaxFreeship(body.max_freeship_discount),
    estimated_days: String(estimated_days),
  });
  const created = await shippingRepository.findMethodById(insertId);
  await logAdminAudit({
    actor,
    action: 'SHIPPING_METHOD_CREATE',
    entityType: 'shipping_method',
    entityId: created.id,
    summary: `Thêm phương thức vận chuyển ${created.code} — ${created.name} (phí ${Number(created.fee).toLocaleString('vi-VN')}đ)`,
    after: created,
  });
  return created;
}

async function updateMethod(rawId, body = {}, actor) {
  const id = parsePositiveInt(rawId, 'ID phương thức vận chuyển');
  const cur = await shippingRepository.findMethodById(id);
  if (!cur) throw new AppError(404, 'Không tìm thấy phương thức vận chuyển.');
  const nextFee = body.fee !== undefined ? Number(body.fee) : Number(cur.fee);
  const nextThreshold =
    body.free_shipping_threshold !== undefined
      ? Number(body.free_shipping_threshold)
      : Number(cur.free_shipping_threshold);
  if (!Number.isFinite(nextFee) || nextFee < 0 || !Number.isFinite(nextThreshold) || nextThreshold < 0) {
    throw new AppError(400, 'Phí vận chuyển và ngưỡng miễn phí vận chuyển phải >= 0.');
  }
  await shippingRepository.updateMethod(id, {
    name: body.name ?? cur.name,
    fee: nextFee,
    free_shipping_threshold: nextThreshold,
    max_freeship_discount: parseMaxFreeship(body.max_freeship_discount, cur.max_freeship_discount),
    estimated_days: body.estimated_days ?? cur.estimated_days,
    is_active: body.is_active !== undefined ? Number(body.is_active) : cur.is_active,
  });
  const updated = await shippingRepository.findMethodById(id);
  await logAdminAudit({
    actor,
    action: 'SHIPPING_METHOD_UPDATE',
    entityType: 'shipping_method',
    entityId: id,
    summary: `Cập nhật phương thức vận chuyển ${updated.code} — ${updated.name}`,
    before: cur,
    after: updated,
  });
  return updated;
}

module.exports = {
  resolveZoneFromHub,
  calculateShippingFee,
  listPublicMethods,
  previewShippingFee,
  listAdminMethods,
  createMethod,
  updateMethod,
};
