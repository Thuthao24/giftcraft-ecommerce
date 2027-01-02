const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, dbTimeToMs } = require('../../utils/sanitize');
const { logAdminAudit } = require('../../utils/auditLog');
const voucherRepository = require('./voucher.repository');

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
  const now = Date.now();
  const start = dbTimeToMs(v.start_at);
  const end = dbTimeToMs(v.end_at);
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

  const v = await voucherRepository.findByCodeForUpdate(cleanCode, exec);
  if (!v) {
    throw new AppError(400, 'Mã voucher không tồn tại.');
  }
  const now = Date.now();
  const start = dbTimeToMs(v.start_at);
  const end = dbTimeToMs(v.end_at);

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
    const usedCount = await voucherRepository.countActiveOrdersUsingVoucher(userId, v.id, exec);
    if (usedCount >= Number(v.per_user_limit)) {
      throw new AppError(400, `Bạn đã sử dụng hết lượt cho mã "${cleanCode}".`);
    }

    if (v.distribution_type === 'CLAIMABLE') {
      const uv = await voucherRepository.findUserVoucher(userId, v.id, exec);
      if (uv) {
        userVoucherRow = uv;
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

async function listPublicVouchers() {
  const rows = await voucherRepository.findPublicClaimableVouchers();
  const now = Date.now();
  const enriched = rows
    .filter((v) => now <= dbTimeToMs(v.end_at))
    .map((v) => ({
      ...v,
      remaining_claims: Math.max(0, Number(v.usage_limit) - Number(v.claimed_count)),
      remaining_uses: Math.max(0, Number(v.usage_limit) - Number(v.used_count)),
      computed_status: computeVoucherStatus(v),
    }));
  // FIX-22: upcoming codes never push running ones out of view
  const upcoming = enriched.filter((v) => v.computed_status === 'UPCOMING');
  const active = enriched.filter((v) => v.computed_status !== 'UPCOMING');
  return { data: [...active, ...upcoming], active, upcoming };
}

async function getMyWallet(userId, rawSubtotal) {
  const subtotalParam = rawSubtotal !== undefined ? Number(rawSubtotal) : null;
  const hasSubtotal = subtotalParam !== null && Number.isFinite(subtotalParam) && subtotalParam >= 0;

  const rows = await voucherRepository.findUserWalletVouchers(userId);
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
    const shortfallAmount =
      hasSubtotal && usableNow && subtotalParam < minOrder ? Math.max(0, minOrder - subtotalParam) : 0;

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
      return dbTimeToMs(a.end_at) - dbTimeToMs(b.end_at);
    });
    if (enriched.length && enriched[0].eligible_for_subtotal && enriched[0].estimated_discount > 0) {
      enriched[0].is_best_choice = true;
    }
  }

  return enriched;
}

async function claimVoucher(userId, rawVoucherId) {
  const voucherId = parsePositiveInt(rawVoucherId, 'ID voucher');
  return db.withTransaction(async (tx) => {
    const v = await voucherRepository.findByIdForUpdate(voucherId, tx);
    if (!v) throw new AppError(404, 'Không tìm thấy mã voucher.');
    if (v.distribution_type !== 'CLAIMABLE') {
      throw new AppError(400, 'Mã này là mã nhập tay bí mật, không cần lưu vào ví.');
    }
    if (Number(v.is_manually_locked) || !Number(v.is_active)) {
      throw new AppError(400, 'Mã voucher này hiện đang bị khóa.');
    }
    const now = Date.now();
    if (now < dbTimeToMs(v.start_at)) throw new AppError(400, 'Chưa đến giờ mở lưu mã voucher này.');
    if (now > dbTimeToMs(v.end_at)) throw new AppError(400, 'Mã voucher này đã hết hạn.');

    const dup = await voucherRepository.findUserVoucher(userId, voucherId, tx);
    if (dup) throw new AppError(409, 'Bạn đã lưu mã voucher này vào ví rồi.');

    const affectedRows = await voucherRepository.incrementClaimedCountIfAvailable(voucherId, tx);
    if (!affectedRows) {
      throw new AppError(409, `Rất tiếc, mã "${v.code}" đã hết suất lưu!`);
    }

    const walletId = await voucherRepository.insertUserVoucher(userId, voucherId, tx);
    return { wallet_id: walletId, voucher_id: voucherId, code: v.code };
  });
}

async function validateVoucher(userId, body = {}) {
  const { code, subtotal } = body;
  const result = await evaluateVoucher({ code, subtotal: Number(subtotal || 0), userId });
  if (!result) throw new AppError(400, 'Vui lòng nhập mã voucher.');
  return {
    id: result.voucher.id,
    code: result.voucher.code,
    distribution_type: result.voucher.distribution_type,
    description: result.voucher.description,
    discount_amount: result.discount_amount,
  };
}

async function listAdminVouchers() {
  const rows = await voucherRepository.findAllVouchers();
  return rows.map((v) => ({
    ...v,
    computed_status: computeVoucherStatus(v),
  }));
}

async function createAdminVoucher(body = {}, actor) {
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
  } = body;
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
  const startAt = toSqlDateTime(start_at);
  const endAt = toSqlDateTime(end_at);
  if (endAt <= startAt) {
    throw new AppError(400, 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.');
  }
  if (Number(usage_limit) < 1 || Number(per_user_limit) < 1) {
    throw new AppError(400, 'Số lượng phát hành và giới hạn mỗi khách phải >= 1.');
  }

  const upperCode = String(code).trim().toUpperCase();
  const normalizedMaxDiscount = max_discount !== null && max_discount !== '' ? Number(max_discount) : null;
  const id = await voucherRepository.createVoucher({
    code: upperCode,
    description,
    distribution_type,
    discount_type,
    discount_value: val,
    max_discount: normalizedMaxDiscount,
    min_order_value: Number(min_order_value),
    usage_limit: Number(usage_limit),
    per_user_limit: Number(per_user_limit),
    start_at: startAt,
    end_at: endAt,
  });

  await logAdminAudit({
    actor,
    action: 'VOUCHER_CREATE',
    entityType: 'voucher',
    entityId: id,
    summary: `Tạo voucher ${upperCode} (${discount_type === 'percent' ? `${val}%` : `${val.toLocaleString('vi-VN')}đ`}, giới hạn ${Number(usage_limit)} lượt)`,
    after: {
      code: upperCode,
      distribution_type,
      discount_type,
      discount_value: val,
      max_discount: normalizedMaxDiscount,
      min_order_value: Number(min_order_value),
      usage_limit: Number(usage_limit),
      per_user_limit: Number(per_user_limit),
    },
  });

  return { id };
}

async function updateAdminVoucher(rawId, body = {}, actor) {
  const id = parsePositiveInt(rawId, 'ID voucher');
  const cur = await voucherRepository.findById(id);
  if (!cur) throw new AppError(404, 'Không tìm thấy mã voucher.');

  const isActive = body.is_active !== undefined ? Number(body.is_active) : Number(cur.is_active);
  const isManuallyLocked = body.is_active !== undefined ? (isActive ? 0 : 1) : Number(cur.is_manually_locked);
  const pick = (key) => (body[key] !== undefined ? Number(body[key]) : Number(cur[key]));
  const nextLimit = pick('usage_limit');
  const nextPerUser = pick('per_user_limit');
  const nextMinOrder = pick('min_order_value');
  const nextValue = pick('discount_value');
  const nextType = body.discount_type ?? cur.discount_type;
  const nextMax =
    body.max_discount === undefined
      ? cur.max_discount
      : body.max_discount === null || body.max_discount === ''
        ? null
        : Number(body.max_discount);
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
  if (!Number.isFinite(nextMinOrder) || nextMinOrder < 0) {
    throw new AppError(400, 'Giá trị đơn tối thiểu không được âm.');
  }
  if (nextMax !== null && !(Number(nextMax) > 0)) {
    throw new AppError(400, 'Mức giảm tối đa phải lớn hơn 0.');
  }
  if (nextEndAt <= nextStartAt) {
    throw new AppError(400, 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.');
  }

  // Raising the limit of an auto-locked (exhausted) code re-opens it unless an admin locked it by hand
  const reopened =
    body.is_active === undefined &&
    !isActive &&
    !isManuallyLocked &&
    Number(cur.used_count) >= Number(cur.usage_limit) &&
    nextLimit > Number(cur.used_count);

  const nextActive = reopened ? 1 : isActive;
  await voucherRepository.updateVoucher(id, {
    is_active: nextActive,
    is_manually_locked: isManuallyLocked,
    usage_limit: nextLimit,
    per_user_limit: nextPerUser,
    min_order_value: nextMinOrder,
    discount_type: nextType,
    discount_value: nextValue,
    max_discount: nextMax,
    start_at: nextStartAt,
    end_at: nextEndAt,
    description: nextDesc,
  });

  const lockToggled = body.is_active !== undefined && Number(cur.is_manually_locked) !== Number(isManuallyLocked);
  await logAdminAudit({
    actor,
    action: lockToggled ? (isManuallyLocked ? 'VOUCHER_LOCK' : 'VOUCHER_UNLOCK') : 'VOUCHER_UPDATE',
    entityType: 'voucher',
    entityId: id,
    summary: lockToggled
      ? `${isManuallyLocked ? 'Khóa tay' : 'Mở khóa'} voucher ${cur.code}`
      : `Cập nhật voucher ${cur.code}`,
    before: {
      is_active: Number(cur.is_active),
      is_manually_locked: Number(cur.is_manually_locked),
      usage_limit: Number(cur.usage_limit),
      per_user_limit: Number(cur.per_user_limit),
      min_order_value: Number(cur.min_order_value),
      discount_type: cur.discount_type,
      discount_value: Number(cur.discount_value),
    },
    after: {
      is_active: Number(nextActive),
      is_manually_locked: Number(isManuallyLocked),
      usage_limit: nextLimit,
      per_user_limit: nextPerUser,
      min_order_value: nextMinOrder,
      discount_type: nextType,
      discount_value: nextValue,
    },
  });

  return {
    message: isManuallyLocked ? 'Đã khóa tay voucher.' : 'Đã cập nhật voucher.',
  };
}

module.exports = {
  computeVoucherDiscount,
  computeVoucherStatus,
  evaluateVoucher,
  listPublicVouchers,
  getMyWallet,
  claimVoucher,
  validateVoucher,
  listAdminVouchers,
  createAdminVoucher,
  updateAdminVoucher,
};
