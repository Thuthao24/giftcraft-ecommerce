const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, dbTimeToMs } = require('../../utils/sanitize');

const router = express.Router();

// Accepts ISO strings with timezone (admin UI) and plain 'YYYY-MM-DD HH:MM:SS' UTC strings
function toSqlDateTime(value) {
  if (value instanceof Date) return value.toISOString().replace('T', ' ').slice(0, 19);
  const raw = String(value || '').trim();
  const ms = /(?:Z|[+-]\d{2}:\d{2})$/.test(raw) ? Date.parse(raw) : dbTimeToMs(raw.replace('T', ' '));
  if (!Number.isFinite(ms)) throw new AppError(400, 'Thời gian áp dụng voucher không hợp lệ.');
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

function computeVoucherDiscount(v, subtotal) {
  const sub = Number(subtotal || 0);
  if (sub <= 0 || sub < Number(v.min_order_value || 0)) return 0;
  let discount = 0;
  if (v.discount_type === 'percent') {
    discount = Math.round((sub * Number(v.discount_value)) / 100);
    if (v.max_discount !== null && v.max_discount !== undefined && discount > Number(v.max_discount)) {
      discount = Number(v.max_discount);
    }
  } else {
    discount = Number(v.discount_value);
  }
  return Math.max(0, Math.min(discount, sub));
}

function computeVoucherStatus(v) {
  const now = new Date();
  const start = new Date(v.start_at);
  const end = new Date(v.end_at);
  if (Number(v.used_count) >= Number(v.usage_limit)) return 'EXHAUSTED';
  if (now > end) return 'EXPIRED';
  if (Number(v.is_manually_locked) || !Number(v.is_active)) return 'LOCKED';
  if (now < start) return 'UPCOMING';
  if (v.distribution_type === 'CLAIMABLE' && Number(v.claimed_count) >= Number(v.usage_limit)) {
    return 'FULLY_CLAIMED';
  }
  return 'ACTIVE';
}

async function evaluateVoucher({ code, subtotal, userId }, exec = db) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const [rows] = await exec.query('SELECT * FROM vouchers WHERE code = ? FOR UPDATE', [cleanCode]);
  if (!rows.length) {
    throw new AppError(400, 'Mã voucher không tồn tại.');
  }
  const v = rows[0];
  const now = new Date();
  const start = new Date(v.start_at);
  const end = new Date(v.end_at);

  if (Number(v.used_count) >= Number(v.usage_limit)) {
    throw new AppError(400, `Mã voucher "${cleanCode}" đã hết lượt sử dụng và đã tự động khóa.`);
  }
  if (Number(v.is_manually_locked) || !Number(v.is_active)) {
    throw new AppError(400, `Mã voucher "${cleanCode}" hiện đang bị khóa.`);
  }
  if (now < start) {
    throw new AppError(400, `Mã voucher "${cleanCode}" chưa đến thời gian mở sử dụng.`);
  }
  if (now > end) {
    throw new AppError(400, `Mã voucher "${cleanCode}" đã hết hạn sử dụng.`);
  }
  if (Number(subtotal) < Number(v.min_order_value)) {
    throw new AppError(
      400,
      `Đơn hàng tối thiểu ${Number(v.min_order_value).toLocaleString('vi-VN')}đ mới áp dụng được mã "${cleanCode}".`
    );
  }

  let userVoucherRow = null;
  if (userId) {
    const [usedByUser] = await exec.query(
      "SELECT COUNT(*) AS cnt FROM orders WHERE user_id = ? AND voucher_id = ? AND status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'REFUNDED', 'DELIVERY_FAILED')",
      [userId, v.id]
    );
    if (Number(usedByUser[0].cnt) >= Number(v.per_user_limit)) {
      throw new AppError(400, `Bạn đã sử dụng hết lượt cho mã "${cleanCode}".`);
    }

    if (v.distribution_type === 'CLAIMABLE') {
      const [uvRows] = await exec.query(
        'SELECT * FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
        [userId, v.id]
      );
      if (uvRows.length) {
        userVoucherRow = uvRows[0];
      }
      // FIX-22: unclaimed customers may still type the code while used_count < usage_limit (checked above)
    }
  }

  let discount = 0;
  if (v.discount_type === 'percent') {
    discount = Math.round((Number(subtotal) * Number(v.discount_value)) / 100);
    if (v.max_discount !== null && discount > Number(v.max_discount)) {
      discount = Number(v.max_discount);
    }
  } else {
    discount = Number(v.discount_value);
  }
  discount = Math.min(discount, Number(subtotal));

  return { voucher: v, discount_amount: discount, user_voucher: userVoucherRow };
}

// Public CLAIMABLE voucher warehouse (NEVER exposes secret MANUAL_CODE vouchers!)
router.get('/public', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT id, code, description, distribution_type, discount_type, discount_value, max_discount,
              min_order_value, usage_limit, claimed_count, used_count, per_user_limit, start_at, end_at, is_active, is_manually_locked
       FROM vouchers
       WHERE distribution_type = 'CLAIMABLE' AND is_active = 1 AND is_manually_locked = 0 AND used_count < usage_limit
       ORDER BY min_order_value ASC`
    );
    const now = new Date();
    const enriched = rows
      .filter((v) => now <= new Date(v.end_at))
      .map((v) => ({
        ...v,
        remaining_claims: Math.max(0, Number(v.usage_limit) - Number(v.claimed_count)),
        remaining_uses: Math.max(0, Number(v.usage_limit) - Number(v.used_count)),
        computed_status: computeVoucherStatus(v),
      }));
    // FIX-22: upcoming codes never push running ones out of view
    const upcoming = enriched.filter((v) => v.computed_status === 'UPCOMING');
    const active = enriched.filter((v) => v.computed_status !== 'UPCOMING');
    res.json({ success: true, data: [...active, ...upcoming], active, upcoming });
  } catch (err) {
    next(err);
  }
});

// Customer Voucher Wallet: list saved/used vouchers with multi-use remaining info & auto-best ranking (AUD-09)
router.get('/my-wallet', requireAuth, async (req, res, next) => {
  try {
    const subtotalParam = req.query.subtotal !== undefined ? Number(req.query.subtotal) : null;
    const hasSubtotal = subtotalParam !== null && Number.isFinite(subtotalParam) && subtotalParam >= 0;

    const [rows] = await db.query(
      `SELECT uv.id AS wallet_id, uv.status AS wallet_status, uv.used_count AS wallet_used_count, uv.claimed_at, uv.used_at,
              v.id, v.code, v.description, v.distribution_type, v.discount_type, v.discount_value,
              v.max_discount, v.min_order_value, v.usage_limit, v.claimed_count, v.used_count, v.per_user_limit,
              v.start_at, v.end_at, v.is_active, v.is_manually_locked
       FROM user_vouchers uv
       JOIN vouchers v ON uv.voucher_id = v.id
       WHERE uv.user_id = ?
       ORDER BY uv.claimed_at DESC`,
      [req.user.id]
    );

    const enriched = rows.map((v) => {
      const walletUsed = Number(v.wallet_used_count || 0);
      const limit = Number(v.per_user_limit || 1);
      const remainingForUser = Math.max(0, limit - walletUsed);
      const walletStatus = remainingForUser === 0 ? 'USED' : 'SAVED';
      const computedStatus = computeVoucherStatus(v);
      const usableNow = walletStatus === 'SAVED' && (computedStatus === 'ACTIVE' || computedStatus === 'FULLY_CLAIMED');
      const minOrder = Number(v.min_order_value || 0);
      const eligibleForSubtotal = usableNow && (!hasSubtotal || subtotalParam >= minOrder);
      const estimatedDiscount = hasSubtotal && eligibleForSubtotal ? computeVoucherDiscount(v, subtotalParam) : 0;
      const shortfallAmount = hasSubtotal && usableNow && subtotalParam < minOrder ? Math.max(0, minOrder - subtotalParam) : 0;

      return {
        ...v,
        wallet_used_count: walletUsed,
        remaining_for_user: remainingForUser,
        wallet_status: walletStatus,
        computed_status: computedStatus,
        usable_now: usableNow,
        eligible_for_subtotal: eligibleForSubtotal,
        estimated_discount: estimatedDiscount,
        shortfall_amount: shortfallAmount,
        is_best_choice: false,
      };
    });

    if (hasSubtotal) {
      enriched.sort((a, b) => {
        if (a.eligible_for_subtotal !== b.eligible_for_subtotal) {
          return a.eligible_for_subtotal ? -1 : 1;
        }
        if (a.estimated_discount !== b.estimated_discount) {
          return b.estimated_discount - a.estimated_discount;
        }
        if (a.usable_now !== b.usable_now) {
          return a.usable_now ? -1 : 1;
        }
        return new Date(a.end_at).getTime() - new Date(b.end_at).getTime();
      });
      if (enriched.length && enriched[0].eligible_for_subtotal && enriched[0].estimated_discount > 0) {
        enriched[0].is_best_choice = true;
      }
    }

    res.json({
      success: true,
      data: enriched,
    });
  } catch (err) {
    next(err);
  }
});

// Customer claims (saves) a public CLAIMABLE voucher into Wallet (Concurrency-safe!)
router.post('/:id/claim', requireAuth, async (req, res, next) => {
  try {
    const voucherId = parsePositiveInt(req.params.id, 'ID voucher');
    const claimed = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM vouchers WHERE id = ? FOR UPDATE', [voucherId]);
      if (!rows.length) throw new AppError(404, 'Không tìm thấy mã voucher.');
      const v = rows[0];
      if (v.distribution_type !== 'CLAIMABLE') {
        throw new AppError(400, 'Mã này là mã nhập tay bí mật, không cần lưu vào ví.');
      }
      if (Number(v.is_manually_locked) || !Number(v.is_active)) throw new AppError(400, 'Mã voucher này hiện đang bị khóa.');
      const now = new Date();
      if (now < new Date(v.start_at)) throw new AppError(400, 'Chưa đến giờ mở lưu mã voucher này.');
      if (now > new Date(v.end_at)) throw new AppError(400, 'Mã voucher này đã hết hạn.');

      const [dup] = await tx.query(
        'SELECT id FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
        [req.user.id, voucherId]
      );
      if (dup.length) throw new AppError(409, 'Bạn đã lưu mã voucher này vào ví rồi.');

      const [upd] = await tx.query(
        'UPDATE vouchers SET claimed_count = claimed_count + 1 WHERE id = ? AND is_active = 1 AND is_manually_locked = 0 AND claimed_count < usage_limit',
        [voucherId]
      );
      if (!upd.affectedRows) {
        throw new AppError(409, `Rất tiếc, mã "${v.code}" đã hết suất lưu!`);
      }

      const [ins] = await tx.query(
        "INSERT INTO user_vouchers (user_id, voucher_id, status, used_count) VALUES (?, ?, 'SAVED', 0)",
        [req.user.id, voucherId]
      );
      return { wallet_id: ins.insertId, voucher_id: voucherId, code: v.code };
    });

    res.status(201).json({ success: true, message: `Đã lưu mã "${claimed.code}" vào Ví Voucher!`, data: claimed });
  } catch (err) {
    next(err);
  }
});

// UC11: Validate voucher (supports BOTH saved wallet vouchers and manual secret codes)
router.post('/validate', requireAuth, async (req, res, next) => {
  try {
    const { code, subtotal } = req.body;
    const result = await evaluateVoucher({ code, subtotal: Number(subtotal || 0), userId: req.user.id });
    if (!result) throw new AppError(400, 'Vui lòng nhập mã voucher.');
    res.json({
      success: true,
      data: {
        id: result.voucher.id,
        code: result.voucher.code,
        distribution_type: result.voucher.distribution_type,
        description: result.voucher.description,
        discount_amount: result.discount_amount,
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC19: Admin list all vouchers with computed real-time status
router.get('/admin', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM vouchers ORDER BY id DESC');
    res.json({
      success: true,
      data: rows.map((v) => ({
        ...v,
        computed_status: computeVoucherStatus(v),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// UC19: Admin create voucher with full Shopee/Lazada validation (AUD-09)
router.post('/admin', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const {
      code,
      description = '',
      distribution_type = 'CLAIMABLE',
      discount_type = 'percent',
      discount_value,
      max_discount = null,
      min_order_value = 0,
      usage_limit = 100,
      per_user_limit = 1,
      start_at,
      end_at,
    } = req.body;
    if (!code || discount_value === undefined || !start_at || !end_at) {
      throw new AppError(400, 'Vui lòng nhập mã, giá trị giảm và thời gian bắt đầu / kết thúc.');
    }
    if (!['CLAIMABLE', 'MANUAL_CODE'].includes(distribution_type)) {
      throw new AppError(400, 'Loại phát hành chỉ nhận CLAIMABLE hoặc MANUAL_CODE.');
    }
    if (!['percent', 'fixed'].includes(discount_type)) {
      throw new AppError(400, 'Kiểu giảm giá chỉ nhận percent hoặc fixed.');
    }
    const val = Number(discount_value);
    if (!Number.isFinite(val) || val <= 0) {
      throw new AppError(400, 'Giá trị giảm phải lớn hơn 0.');
    }
    if (discount_type === 'percent' && val > 100) {
      throw new AppError(400, 'Phần trăm giảm giá không được vượt quá 100%.');
    }
    if (Number(min_order_value) < 0) {
      throw new AppError(400, 'Giá trị đơn tối thiểu không được âm.');
    }
    if (max_discount !== null && max_discount !== '' && Number(max_discount) <= 0) {
      throw new AppError(400, 'Mức giảm tối đa phải lớn hơn 0.');
    }
    if (new Date(end_at) <= new Date(start_at)) {
      throw new AppError(400, 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.');
    }
    if (Number(usage_limit) < 1 || Number(per_user_limit) < 1) {
      throw new AppError(400, 'Số lượng phát hành và giới hạn mỗi khách phải >= 1.');
    }

    const [resDb] = await db.query(
      `INSERT INTO vouchers (code, description, distribution_type, discount_type, discount_value, max_discount, min_order_value, usage_limit, claimed_count, used_count, per_user_limit, start_at, end_at, is_active, is_manually_locked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, 0)`,
      [
        String(code).trim().toUpperCase(),
        description,
        distribution_type,
        discount_type,
        val,
        max_discount !== null && max_discount !== '' ? Number(max_discount) : null,
        Number(min_order_value),
        Number(usage_limit),
        Number(per_user_limit),
        toSqlDateTime(start_at),
        toSqlDateTime(end_at),
      ]
    );
    res.status(201).json({ success: true, message: 'Tạo mã voucher thành công.', data: { id: resDb.insertId } });
  } catch (err) {
    next(err);
  }
});

// UC19: Admin lock/unlock voucher manually (AUD-09: persists is_manually_locked flag + 404 check)
router.patch('/admin/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID voucher');
    const [existing] = await db.query('SELECT * FROM vouchers WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Không tìm thấy mã voucher.');
    const cur = existing[0];

    const body = req.body;
    const isActive = body.is_active !== undefined ? Number(body.is_active) : Number(cur.is_active);
    const isManuallyLocked = body.is_active !== undefined ? (isActive ? 0 : 1) : Number(cur.is_manually_locked);
    const pick = (key) => (body[key] !== undefined ? Number(body[key]) : Number(cur[key]));
    const nextLimit = pick('usage_limit');
    const nextPerUser = pick('per_user_limit');
    const nextMinOrder = pick('min_order_value');
    const nextValue = pick('discount_value');
    const nextType = body.discount_type ?? cur.discount_type;
    const nextMax =
      body.max_discount === undefined ? cur.max_discount : body.max_discount === null || body.max_discount === '' ? null : Number(body.max_discount);
    const nextStartAt = toSqlDateTime(body.start_at ?? cur.start_at);
    const nextEndAt = toSqlDateTime(body.end_at ?? cur.end_at);
    const nextDesc = body.description !== undefined ? String(body.description).slice(0, 255) : cur.description;

    if (Number(cur.used_count) > 0 && (nextType !== cur.discount_type || nextValue !== Number(cur.discount_value))) {
      throw new AppError(400, 'Mã đã có lượt dùng nên không thể đổi kiểu giảm hoặc giá trị giảm. Hãy tạo mã mới.');
    }
    if (!['percent', 'fixed'].includes(nextType) || !(nextValue > 0) || (nextType === 'percent' && nextValue > 100)) {
      throw new AppError(400, 'Giá trị giảm không hợp lệ.');
    }
    if (!Number.isInteger(nextLimit) || nextLimit < 1 || !Number.isInteger(nextPerUser) || nextPerUser < 1) {
      throw new AppError(400, 'Tổng suất và giới hạn mỗi khách phải là số nguyên >= 1.');
    }
    if (nextLimit < Number(cur.used_count)) {
      throw new AppError(400, 'Tổng suất mới không thể nhỏ hơn số lượt đã sử dụng.');
    }
    if (!Number.isFinite(nextMinOrder) || nextMinOrder < 0) throw new AppError(400, 'Giá trị đơn tối thiểu không được âm.');
    if (nextMax !== null && !(Number(nextMax) > 0)) throw new AppError(400, 'Mức giảm tối đa phải lớn hơn 0.');
    if (nextEndAt <= nextStartAt) throw new AppError(400, 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.');

    // Raising the limit of an auto-locked (exhausted) code re-opens it unless an admin locked it by hand
    const reopened =
      body.is_active === undefined && !isActive && !isManuallyLocked &&
      Number(cur.used_count) >= Number(cur.usage_limit) && nextLimit > Number(cur.used_count);

    await db.query(
      `UPDATE vouchers SET is_active = ?, is_manually_locked = ?, usage_limit = ?, per_user_limit = ?, min_order_value = ?,
         discount_type = ?, discount_value = ?, max_discount = ?, start_at = ?, end_at = ?, description = ? WHERE id = ?`,
      [reopened ? 1 : isActive, isManuallyLocked, nextLimit, nextPerUser, nextMinOrder, nextType, nextValue, nextMax, nextStartAt, nextEndAt, nextDesc, id]
    );
    res.json({ success: true, message: isManuallyLocked ? 'Đã khóa tay voucher.' : 'Đã cập nhật voucher.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.evaluateVoucher = evaluateVoucher;
module.exports.computeVoucherStatus = computeVoucherStatus;
module.exports.computeVoucherDiscount = computeVoucherDiscount;
