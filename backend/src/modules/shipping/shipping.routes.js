const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');

const router = express.Router();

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
    const [rows] = await exec.query('SELECT * FROM shipping_methods WHERE id = ? AND is_active = 1', [Number(shippingMethodId)]);
    if (!rows.length) throw new AppError(400, 'Phương thức vận chuyển không hợp lệ.');
    method = rows[0];
    if (method.zone !== 'all' && method.zone !== requiredZone) {
      throw new AppError(
        400,
        requiredZone === 'outer_province'
          ? `Phương thức "${method.name}" chỉ áp dụng nội thành TP.HCM, không dùng cho đơn ngoại tỉnh (${deliveryHub}).`
          : `Phương thức "${method.name}" chỉ áp dụng cho đơn ngoại tỉnh.`
      );
    }
  } else {
    const [rows] = await exec.query(
      "SELECT * FROM shipping_methods WHERE is_active = 1 AND (zone = ? OR zone = 'all') ORDER BY id ASC LIMIT 1",
      [requiredZone]
    );
    if (!rows.length) {
      return { method: null, shipping_fee: 0, shipping_subsidy: 0, is_freeship: true, zone: requiredZone };
    }
    method = rows[0];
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

// Public shipping methods (optional ?hub=Ho Chi Minh filter)
router.get('/methods', async (req, res, next) => {
  try {
    if (req.query.hub) {
      const zone = resolveZoneFromHub(req.query.hub);
      const [rows] = await db.query(
        "SELECT * FROM shipping_methods WHERE is_active = 1 AND (zone = ? OR zone = 'all') ORDER BY id ASC",
        [zone]
      );
      return res.json({ success: true, data: rows });
    }
    const [rows] = await db.query('SELECT * FROM shipping_methods WHERE is_active = 1 ORDER BY id ASC');
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// Calculate shipping preview (FIX-06: supports net post-discount subtotal directly or via discount_amount)
router.post('/calculate', async (req, res, next) => {
  try {
    const rawSubtotal = Number(req.body.subtotal || 0);
    const discountAmount = Math.max(0, Number(req.body.discount_amount || 0));
    const netSubtotal = Math.max(0, rawSubtotal - discountAmount);
    const result = await calculateShippingFee(
      req.body.shipping_method_id,
      netSubtotal,
      db,
      req.body.delivery_hub || 'Ho Chi Minh'
    );
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// UC22: Admin CRUD shipping methods
router.get('/admin/methods', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM shipping_methods ORDER BY id ASC');
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/methods', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { code, name, zone = 'all', fee = 0, free_shipping_threshold = 500000, estimated_days = '2–3 ngày' } = req.body;
    if (!code || !name) throw new AppError(400, 'Mã và tên phương thức vận chuyển là bắt buộc.');
    if (!VALID_ZONES.has(String(zone))) throw new AppError(400, 'Khu vực áp dụng chỉ nhận inner_city, outer_province hoặc all.');
    if (!(Number(fee) >= 0) || !(Number(free_shipping_threshold) >= 0)) {
      throw new AppError(400, 'Phí vận chuyển và ngưỡng freeship phải >= 0.');
    }
    const [resDb] = await db.query(
      'INSERT INTO shipping_methods (code, name, zone, fee, free_shipping_threshold, max_freeship_discount, estimated_days, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      [String(code).trim().toUpperCase(), String(name).trim(), zone, Number(fee), Number(free_shipping_threshold), parseMaxFreeship(req.body.max_freeship_discount), String(estimated_days)]
    );
    const [created] = await db.query('SELECT * FROM shipping_methods WHERE id = ?', [resDb.insertId]);
    res.status(201).json({ success: true, message: 'Thêm phương thức vận chuyển thành công.', data: created[0] });
  } catch (err) {
    next(err);
  }
});

// AUD-12: Validate non-negative fee & threshold on update
router.put('/admin/methods/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID phương thức vận chuyển');
    const [existing] = await db.query('SELECT * FROM shipping_methods WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Không tìm thấy phương thức vận chuyển.');
    const cur = existing[0];
    const nextFee = req.body.fee !== undefined ? Number(req.body.fee) : Number(cur.fee);
    const nextThreshold =
      req.body.free_shipping_threshold !== undefined ? Number(req.body.free_shipping_threshold) : Number(cur.free_shipping_threshold);
    if (!Number.isFinite(nextFee) || nextFee < 0 || !Number.isFinite(nextThreshold) || nextThreshold < 0) {
      throw new AppError(400, 'Phí vận chuyển và ngưỡng miễn phí vận chuyển phải >= 0.');
    }
    await db.query(
      'UPDATE shipping_methods SET name = ?, fee = ?, free_shipping_threshold = ?, max_freeship_discount = ?, estimated_days = ?, is_active = ? WHERE id = ?',
      [
        req.body.name ?? cur.name,
        nextFee,
        nextThreshold,
        parseMaxFreeship(req.body.max_freeship_discount, cur.max_freeship_discount),
        req.body.estimated_days ?? cur.estimated_days,
        req.body.is_active !== undefined ? Number(req.body.is_active) : cur.is_active,
        id,
      ]
    );
    const [updated] = await db.query('SELECT * FROM shipping_methods WHERE id = ?', [id]);
    res.json({ success: true, message: 'Cập nhật biểu phí vận chuyển thành công.', data: updated[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.calculateShippingFee = calculateShippingFee;
module.exports.resolveZoneFromHub = resolveZoneFromHub;
