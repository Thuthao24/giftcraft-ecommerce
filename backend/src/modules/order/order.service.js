const crypto = require('crypto');
const db = require('../../config/db');
const env = require('../../config/env');
const { AppError } = require('../../middlewares/error.middleware');
const { validateAndPriceGiftBox, resolveComboCard } = require('../giftbox/giftbox.service');
const { evaluateVoucher } = require('../voucher/voucher.service');
const { calculateShippingFee, resolveZoneFromHub } = require('../shipping/shipping.service');
const {
  getOrCreateCartId,
  buildLiveCartPayload,
  evaluateComboAvailability,
  evaluateCustomBoxAvailability,
} = require('../cart/cart.service');
const {
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  RESTOCK_STATUSES,
  CANCEL_WINDOW_MINUTES,
  PAYMENT_EXPIRE_MINUTES,
  canTransition,
} = require('../../utils/stateMachine');
const vnpay = require('../../utils/vnpay');
const { logAdminAudit } = require('../../utils/auditLog');
const { sendNewOrderAdminAlertEmail, sendAdminUrgentAlertEmail } = require('../../utils/mailer');
const { notifyCustomer, createAdminNotification } = require('../../utils/orderNotifier');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');
const { parseBankDetails } = require('../../utils/bank');
const { isHcmc, findHcmcWard, resolveDeliveryHub, isExpressExcluded } = require('../../utils/deliveryAreas');
const { getSettings } = require('../../utils/settings');
const orderRepo = require('./order.repository');
const paymentRepo = require('./payment.repository');

const COST_FIELDS = ['unit_cost_price', 'box_cost_price', 'card_cost_price', 'wrap_cost_price'];
const PAYMENT_GRACE_MINUTES = 2;
const MAX_REDELIVERIES = 2;

// FIX-31: parcels that have not been handed over yet, so an online payment can still replace cash on delivery
const COD_NOT_COLLECTED_STATUSES = new Set([
  ORDER_STATUSES.PENDING_CONFIRMATION,
  ORDER_STATUSES.CONFIRMED,
  ORDER_STATUSES.PACKING,
  ORDER_STATUSES.SHIPPING,
]);

// FIX-61: only the return requests screen moves an order through these
const RETURN_FLOW_STATUSES = new Set([
  ORDER_STATUSES.RETURN_REQUESTED,
  ORDER_STATUSES.REFUNDING,
  ORDER_STATUSES.REFUNDED,
]);

// FIX-31: cash was already collected, so a VNPay payment on top of it is a second payment
const COD_COLLECTED_STATUSES = new Set([
  ORDER_STATUSES.COMPLETED,
  ORDER_STATUSES.RETURN_REQUESTED,
  ORDER_STATUSES.REFUNDING,
]);

function hideCosts(rows, role) {
  if (role === 'admin') return rows;
  return rows.map((row) => {
    const safe = { ...row };
    for (const field of COST_FIELDS) delete safe[field];
    return safe;
  });
}

// Refunds are handled by the admin only
function hideBank(order, role) {
  if (role !== 'staff') return order;
  const { refund_bank_name, refund_bank_account, refund_bank_holder, ...safe } = order;
  return safe;
}

function getVietnamNowParts(nowMs = Date.now()) {
  const vnMs = nowMs + 7 * 3600 * 1000;
  const vnDate = new Date(vnMs);
  const todayVn = vnDate.toISOString().slice(0, 10);
  const tomorrowVn = new Date(vnMs + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const hours = vnDate.getUTCHours();
  const minutes = vnDate.getUTCMinutes();
  const minutesOfDay = hours * 60 + minutes;
  return { todayVn, tomorrowVn, hours, minutes, minutesOfDay };
}

// FIX-08: Strict Vietnam-time (UTC+7) delivery date & time-slot cutoff (+2h prep) validation
function validateInnerCityDeliverySchedule({ shipRes, deliveryDate, deliveryTimeSlot }) {
  if (!deliveryDate || !shipRes) {
    return;
  }
  const { todayVn, minutesOfDay } = getVietnamNowParts();
  const cleanDate = String(deliveryDate).trim();
  if (shipRes.zone !== 'inner_city') {
    if (cleanDate === todayVn) {
      throw new AppError(400, 'Đơn ngoại tỉnh không thể giao trong ngày hôm nay. Vui lòng chọn từ ngày mai trở đi.');
    }
    return;
  }
  if (cleanDate < todayVn) {
    throw new AppError(400, 'Ngày giao hàng không được nằm trong quá khứ.');
  }
  if (cleanDate !== todayVn) {
    return;
  }

  const methodCode = String(shipRes.method?.code || '').trim().toUpperCase();
  if (methodCode !== 'INNER_EXP') {
    throw new AppError(
      400,
      'Phương thức giao tiêu chuẩn nội thành (1–2 ngày) không hỗ trợ giao trong ngày hôm nay. Vui lòng chọn từ ngày mai trở đi hoặc đổi sang Giao hỏa tốc.'
    );
  }

  const normSlot = String(deliveryTimeSlot || '').replace(/[–—]/g, '-').trim();
  if (!normSlot) {
    if (minutesOfDay >= 19 * 60) {
      throw new AppError(
        400,
        'Đã quá giờ nhận đơn Giao hỏa tốc trong ngày (sau 19:00 giờ VN). Vui lòng chọn ngày mai.'
      );
    }
    return;
  }

  let cutoffMinutes = null;
  if (/08:00\s*-\s*12:00/.test(normSlot)) {
    cutoffMinutes = 10 * 60; // 10:00 VN
  } else if (/13:00\s*-\s*17:00/.test(normSlot)) {
    cutoffMinutes = 15 * 60; // 15:00 VN
  } else if (/17:00\s*-\s*21:00/.test(normSlot)) {
    cutoffMinutes = 19 * 60; // 19:00 VN
  } else {
    const m = normSlot.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (!m) {
      throw new AppError(400, 'Khung giờ giao hàng không hợp lệ.');
    }
    const endHour = Number(m[3]);
    const endMin = Number(m[4]);
    cutoffMinutes = (endHour - 2) * 60 + endMin;
  }

  if (minutesOfDay >= cutoffMinutes) {
    throw new AppError(
      400,
      'Khung giờ giao hỏa tốc bạn chọn cho hôm nay đã quá hạn nhận đơn (cần tối thiểu 2 giờ chuẩn bị). Vui lòng chọn khung giờ muộn hơn hoặc chuyển sang ngày mai.'
    );
  }
}

// Ward + province is the current format. District + province still works for addresses saved before 01/07/2025.
function resolveAndValidateShippingAddress({ shipping_address, shipping_province, shipping_district, shipping_ward, shipping_street }) {
  const hasStructured = [shipping_province, shipping_district, shipping_ward, shipping_street].some((v) => v !== undefined);

  if (hasStructured) {
    const province = sanitizePlainText(shipping_province || '', { maxLength: 100 });
    const district = sanitizePlainText(shipping_district || '', { maxLength: 100 });
    let ward = sanitizePlainText(shipping_ward || '', { maxLength: 100 });
    const street = sanitizePlainText(shipping_street || '', { maxLength: 200 });
    if (province.length < 2) {
      throw new AppError(400, 'Vui lòng chọn Tỉnh / Thành phố giao hàng.');
    }
    if (ward.length < 2 && district.length < 2) {
      throw new AppError(400, 'Vui lòng chọn hoặc nhập Phường / Xã giao hàng.');
    }
    if (street.length < 4) {
      throw new AppError(400, 'Vui lòng nhập số nhà và tên đường (tối thiểu 4 ký tự).');
    }
    if (ward && !district && isHcmc(province)) {
      const found = findHcmcWard(ward);
      if (!found) throw new AppError(400, 'Phường / Xã này không có trong danh sách của TP. Hồ Chí Minh. Vui lòng chọn lại.');
      ward = found.ward;
    }
    return { fullAddress: [street, ward, district, province].filter(Boolean).join(', '), province, district, ward, street };
  }

  const raw = sanitizePlainText(shipping_address || '', { maxLength: 300 });
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 3) {
    throw new AppError(400, 'Địa chỉ giao hàng chưa đầy đủ. Vui lòng nhập đủ số nhà và tên đường, Phường/Xã, Tỉnh/Thành phố.');
  }
  const province = parts[parts.length - 1];
  const area = parts[parts.length - 2];
  const street = parts.slice(0, -2).join(', ');
  if (street.length < 3 || area.length < 2 || province.length < 2) {
    throw new AppError(400, 'Địa chỉ giao hàng chưa hợp lệ. Vui lòng ghi rõ số nhà và tên đường, Phường/Xã, Tỉnh/Thành phố.');
  }
  const found = isHcmc(province) ? findHcmcWard(area) : null;
  return {
    fullAddress: `${street}, ${area}, ${province}`,
    province,
    district: found ? '' : area,
    ward: found ? found.ward : '',
    street,
  };
}

function parseRecipientPhone(value) {
  const phone = String(value || '').trim().replace(/[\s.-]/g, '');
  if (!/^\+?\d{9,15}$/.test(phone) || (phone.startsWith('0') && (phone.length < 10 || phone.length > 11))) {
    throw new AppError(400, 'Số điện thoại người nhận không hợp lệ.');
  }
  return phone;
}

// FIX-45: a typing slip such as 2050 must not create an order nobody will ever deliver
function assertDeliveryDate(value, maxDays) {
  if (!value) return;
  const date = String(value);
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new AppError(400, 'Ngày giao hàng không hợp lệ.');
  }
  const { todayVn } = getVietnamNowParts();
  if (date < todayVn) throw new AppError(400, 'Ngày giao hàng không được nằm trong quá khứ.');
  if (ms - Date.parse(`${todayVn}T00:00:00Z`) > maxDays * 86400000) {
    throw new AppError(400, `GiftCraft nhận đặt trước tối đa ${maxDays} ngày. Vui lòng chọn ngày giao gần hơn.`);
  }
}

// FIX-40: 2–4 hours is only promised where the shop can really do it
function assertExpressArea(method, address, settings) {
  if (String(method?.code || '').toUpperCase() !== 'INNER_EXP') return;
  if (isExpressExcluded(address, settings.express_excluded_areas)) {
    throw new AppError(400, `${address.ward || address.district} ở xa nên chưa có giao hỏa tốc. Vui lòng chọn Giao tiêu chuẩn.`);
  }
}

async function deductStockAggregated(tx, productId, totalQty, logs, orderId, actorId) {
  const locked = await orderRepo.lockProductById(productId, tx);
  if (!locked || !Number(locked.is_active) || Number(locked.stock) < totalQty) {
    const label = locked ? locked.name : `ID ${productId}`;
    throw new AppError(409, `Sản phẩm "${label}" đã hết hàng hoặc không đủ tồn kho.`);
  }
  const affected = await orderRepo.deductProductStock(productId, totalQty, tx);
  if (!affected) {
    throw new AppError(409, `Sản phẩm "${locked.name}" đã hết hàng hoặc không đủ tồn kho.`);
  }
  for (const entry of logs) {
    await orderRepo.insertInventoryLog(
      { productId, changeQty: -entry.qty, reason: entry.reason, refOrderId: orderId, actorId },
      tx
    );
  }

  // FIX-25: alert once, at the moment this deduction crosses the product's own threshold
  const left = Number(locked.stock) - totalQty;
  const threshold = Number(locked.low_stock_threshold ?? 5);
  if (left <= threshold && left + totalQty > threshold) {
    await createAdminNotification(tx, {
      type: 'LOW_STOCK',
      title: `Sắp hết hàng: ${locked.name}`,
      message: `"${locked.name}" chỉ còn ${left} (ngưỡng cảnh báo ${threshold}). Vui lòng nhập thêm hàng.`,
    });
  }
}

async function deductStock(tx, productId, qty, reason, orderId, actorId) {
  return deductStockAggregated(tx, productId, qty, [{ qty, reason }], orderId, actorId);
}

// Compute aggregated product quantities belonging to an order (used to validate item-level return receipt restocking)
async function getOrderProductQuantities(tx, orderId) {
  const qtyByProduct = new Map();
  const addQty = (pid, qty) => {
    const id = Number(pid);
    const q = Number(qty || 0);
    if (id > 0 && q > 0) {
      qtyByProduct.set(id, (qtyByProduct.get(id) || 0) + q);
    }
  };

  const singleItems = await orderRepo.findOrderItemsQuantities(orderId, tx);
  for (const it of singleItems) addQty(it.product_id, it.quantity);

  const boxes = await orderRepo.findOrderGiftBoxes(orderId, tx);
  for (const b of boxes) {
    const boxQty = Number(b.quantity || 1);
    if (b.box_product_id) addQty(b.box_product_id, boxQty);
    if (b.card_product_id) addQty(b.card_product_id, boxQty);
    if (b.wrap_product_id) addQty(b.wrap_product_id, boxQty);
    const boxItems = await orderRepo.findOrderGiftBoxItemsQuantities(b.id, tx);
    for (const bi of boxItems) addQty(bi.product_id, Number(bi.quantity) * boxQty);
  }

  const orderCombos = await orderRepo.findOrderCombosQuantities(orderId, tx);
  for (const oc of orderCombos) {
    // Snapshot of what was sold; combo_items only for orders older than the snapshot
    let cItems = await orderRepo.findOrderComboItemsQuantities(oc.id, tx);
    if (!cItems.length) {
      cItems = await orderRepo.findComboItemsQuantities(oc.combo_id, tx);
    }
    for (const ci of cItems) addQty(ci.product_id, Number(ci.quantity) * Number(oc.quantity));
    addQty(oc.card_product_id, oc.quantity);
  }

  return qtyByProduct;
}

// AUD-09 + FIX-22: give the voucher use back WITHOUT overriding an Admin manual lock (is_manually_locked = 1).
// Callers run this exactly once per order, on its terminal transition.
async function restoreOrderVoucher(tx, order) {
  if (!order.voucher_id) return;
  const voucher = await orderRepo.lockVoucherById(order.voucher_id, tx);
  const uv = await orderRepo.findUserVoucher(order.user_id, order.voucher_id, tx);
  let wasInWallet = 0;
  if (uv && Number(uv.used_count) > 0) {
    wasInWallet = 1;
    await orderRepo.restoreUserVoucher({ id: uv.id, orderId: order.id }, tx);
  }
  if (voucher) {
    const notExpired = new Date() <= new Date(voucher.end_at);
    const shouldReactivate = !Number(voucher.is_manually_locked) && notExpired ? 1 : Number(voucher.is_active);
    await orderRepo.restoreVoucherUsage({ voucherId: voucher.id, wasInWallet, shouldReactivate }, tx);
  }
}

async function restoreOrderStock(tx, orderId, reason, actorId, { restoreVoucher = true } = {}) {
  const orderRow = await orderRepo.lockStockRestoreState(orderId, tx);
  if (!orderRow || Number(orderRow.stock_restored) === 1) {
    return false;
  }

  const qtyMap = await getOrderProductQuantities(tx, orderId);
  const sortedRestoreIds = Array.from(qtyMap.keys()).sort((a, b) => a - b);
  for (const productId of sortedRestoreIds) {
    const qty = qtyMap.get(productId);
    await orderRepo.addProductStock(productId, qty, tx);
    await orderRepo.insertInventoryLog({ productId, changeQty: qty, reason, refOrderId: orderId, actorId }, tx);
  }

  if (restoreVoucher) {
    await restoreOrderVoucher(tx, orderRow);
  }

  await orderRepo.markStockRestored(orderId, tx);
  return true;
}

function parseOrderUtcMs(ts) {
  if (!ts) return Date.now();
  if (ts instanceof Date) return ts.getTime();
  const str = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    return Date.parse(str.replace(' ', 'T') + 'Z');
  }
  return Date.parse(str);
}

const paymentDeadlineMs = (order) => parseOrderUtcMs(order.created_at) + PAYMENT_EXPIRE_MINUTES * 60 * 1000;

// FIX-43: a prepaid order is confirmed by the payment itself, not by the shop, so the customer may still change their mind
function customerCancelDeadlineMs(order) {
  if (order.status === ORDER_STATUSES.PENDING_PAYMENT) return Infinity;
  const untouchedPrepaid =
    order.status === ORDER_STATUSES.CONFIRMED &&
    order.payment_method === 'VNPAY' &&
    order.payment_status === 'PAID' &&
    !order.replacement_for_order_id;
  if (order.status !== ORDER_STATUSES.PENDING_CONFIRMATION && !untouchedPrepaid) return 0;
  return parseOrderUtcMs(order.created_at) + CANCEL_WINDOW_MINUTES * 60 * 1000;
}

// Deadlines are computed here once, so every screen shows the same rule
function withDeadlines(order) {
  return {
    ...order,
    can_cancel: Date.now() < customerCancelDeadlineMs(order),
    can_pay:
      order.status === ORDER_STATUSES.PENDING_PAYMENT && order.payment_status === 'UNPAID' && Date.now() < paymentDeadlineMs(order),
  };
}

// Auto-expire unpaid VNPay orders older than PAYMENT_EXPIRE_MINUTES (15 min) and release locked stock/voucher
async function expireUnpaidVnpayOrders(expireMinutes = PAYMENT_EXPIRE_MINUTES) {
  const candidates = await orderRepo.findPendingUnpaidVnpayCandidates(db);
  const cutoffMs = Date.now() - (expireMinutes + PAYMENT_GRACE_MINUTES) * 60 * 1000;
  let expiredCount = 0;

  for (const row of candidates) {
    const createdMs = parseOrderUtcMs(row.created_at);
    if (createdMs <= cutoffMs) {
      await db.withTransaction(async (tx) => {
        const locked = await orderRepo.lockPendingPaymentById(row.id, tx);
        if (!locked) return;
        await orderRepo.markPaymentFailed(row.id, tx);
        await paymentRepo.failPendingByOrderId(row.id, 'TIMEOUT', tx);
        await restoreOrderStock(tx, row.id, `Tự động hoàn kho do quá hạn thanh toán VNPay (${expireMinutes} phút)`, null, {
          restoreVoucher: true,
        });
        await orderRepo.insertStatusHistory(
          {
            orderId: row.id,
            status: ORDER_STATUSES.PAYMENT_FAILED,
            locationNote: `Đơn hàng tự động hủy do quá hạn thanh toán VNPay ${expireMinutes} phút. Đã hoàn kho & hoàn voucher.`,
          },
          tx
        );
        expiredCount += 1;
      });
    }
  }
  return expiredCount;
}

// FIX-03: Throttled wrapper for healthcheck / cart / order entrypoints (deduplicates concurrent sweeps)
let lastExpireSweepMs = 0;
let activeExpirePromise = null;

async function expireUnpaidVnpayOrdersThrottled(intervalMs = 60000) {
  const effectiveInterval = env.nodeEnv === 'test' ? 0 : Math.max(0, Number(intervalMs) || 0);
  if (activeExpirePromise) return activeExpirePromise;
  const now = Date.now();
  if (effectiveInterval > 0 && now - lastExpireSweepMs < effectiveInterval) {
    return 0;
  }
  lastExpireSweepMs = now;
  activeExpirePromise = expireUnpaidVnpayOrders().finally(() => {
    activeExpirePromise = null;
  });
  return activeExpirePromise;
}

const newOrderCode = () => `GC${Date.now().toString().slice(-8)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

function isDuplicateIdempotencyError(err) {
  const msg = String(err && err.message ? err.message : '');
  return (
    (err && err.code === 'ER_DUP_ENTRY' && msg.includes('uq_orders_user_idem')) ||
    msg.includes('UNIQUE constraint failed: orders.user_id, orders.idempotency_key')
  );
}

// FIX-31: the customer switched to COD but the VNPay payment went through. Keep the order, record it as prepaid and
// stop the cash collection. Queueing a refund here would ship the parcel for free.
async function applyVnpayPaymentToCodOrder(tx, { order, pay, providerTxnNo, query }) {
  const slipMayBePrinted = order.status !== ORDER_STATUSES.PENDING_CONFIRMATION;
  const nextStatus = slipMayBePrinted ? order.status : ORDER_STATUSES.CONFIRMED;
  const amountText = `${Number(pay.amount).toLocaleString('vi-VN')}đ`;

  await orderRepo.updateOrderToVnpayPaid(order.id, nextStatus, tx);
  await paymentRepo.markSuccessById(
    {
      id: pay.id,
      providerTxnNo,
      responseCode: '00',
      rawPayload: JSON.stringify(query),
      setProviderVnpay: true,
    },
    tx
  );
  await paymentRepo.failOtherPendingByOrderId(order.id, pay.id, 'REPLACED_BY_VNPAY', tx);
  await orderRepo.insertStatusHistory(
    {
      orderId: order.id,
      status: nextStatus,
      locationNote: `Khách đã trả ${amountText} qua VNPay sau khi đổi sang COD (Mã GD: ${providerTxnNo || pay.txn_ref}). Đơn chuyển thành đã thanh toán, không thu tiền khi giao.`,
    },
    tx
  );

  const title = `Không thu COD đơn ${order.order_code}`;
  const todo =
    order.status === ORDER_STATUSES.SHIPPING
      ? 'Đơn đang giao: báo ngay đơn vị vận chuyển không thu tiền khách.'
      : slipMayBePrinted
        ? 'Nếu đã in phiếu giao, vui lòng in lại phiếu mới.'
        : 'Đơn đã tự xác nhận, không cần hoàn tiền.';
  const message = `Khách đã trả ${amountText} qua VNPay cho đơn từng đổi sang COD. ${todo}`;
  await createAdminNotification(tx, {
    type: 'COD_PAID_ONLINE',
    orderId: order.id,
    orderCode: order.order_code,
    title,
    message,
    amount: pay.amount,
  });

  const refreshed = await orderRepo.findById(order.id, tx);
  return {
    outcome: { already_processed: false, payment_status: 'SUCCESS', order: refreshed },
    alert: slipMayBePrinted
      ? { type: 'COD_PAID_ONLINE', title, message, orderCode: order.order_code, amount: Number(pay.amount) }
      : null,
  };
}

async function staleConfirmationCutoff() {
  const { confirm_alert_hours: hours } = await getSettings();
  return new Date(Date.now() - hours * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function daysLate(order, todayVn) {
  const active = ['PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING', 'SHIPPING'].includes(order.status);
  if (!active || !order.delivery_date || order.delivery_date >= todayVn) return 0;
  return Math.round((Date.parse(todayVn) - Date.parse(String(order.delivery_date).slice(0, 10))) / 86400000);
}

const formatDay = (ymd) => String(ymd || '').slice(0, 10).split('-').reverse().join('/');

// UC12 & UC13: Create order with atomic transaction, backend-only pricing & immutable snapshots
async function createOrder({ user, body, idempotencyKey, ipAddr, frontendOrigin }) {
  // FIX-03: Release expired unpaid VNPay holds before checking stock
  await expireUnpaidVnpayOrdersThrottled(60000);

  const {
    items = [],
    custom_boxes = [],
    combos = [],
    voucher_code = '',
    shipping_method_id = null,
    payment_method = 'COD',
    recipient_name,
    recipient_phone,
    shipping_address,
    shipping_province,
    shipping_district,
    shipping_ward,
    shipping_street,
    hide_price = false,
    delivery_hub = 'Ho Chi Minh',
    delivery_date = null,
    delivery_time_slot = null,
    is_gift_for_other = false,
    sender_name = '',
    sender_phone = '',
    delivery_note = '',
    save_address = false,
    cart_item_ids = null,
  } = body;

  const cleanRecipientName = sanitizePlainText(recipient_name || '', {
    rejectHtml: true,
    fieldLabel: 'Tên người nhận',
    maxLength: 120,
  });
  if (!cleanRecipientName || !String(recipient_phone || '').trim()) {
    throw new AppError(400, 'Vui lòng nhập đầy đủ tên người nhận và số điện thoại.');
  }
  const cleanPhone = parseRecipientPhone(recipient_phone);
  const cleanSenderName = sanitizePlainText(sender_name || '', { maxLength: 120 });
  const cleanSenderPhone = String(sender_phone || '').trim().replace(/[\s.-]/g, '').slice(0, 25);
  const cleanDeliveryNote = sanitizePlainText(delivery_note || '', { maxLength: 300 });

  const resolvedAddress = resolveAndValidateShippingAddress({
    shipping_address,
    shipping_province,
    shipping_district,
    shipping_ward,
    shipping_street,
  });
  const settings = await getSettings();
  // The address decides the delivery price, not what the browser claims
  const effectiveDeliveryHub =
    !shipping_province && isHcmc(resolvedAddress.province) && resolveZoneFromHub(delivery_hub) !== 'inner_city'
      ? String(delivery_hub).trim()
      : resolveDeliveryHub(resolvedAddress);
  if (!['COD', 'VNPAY'].includes(payment_method)) {
    throw new AppError(400, 'Phương thức thanh toán chỉ hỗ trợ COD hoặc VNPAY.');
  }
  if (hide_price && payment_method === 'COD') {
    throw new AppError(
      400,
      'Đơn gửi tặng trực tiếp (ẩn giá trên phiếu giao hàng) không hỗ trợ COD. Vui lòng thanh toán trước qua VNPay.'
    );
  }
  assertDeliveryDate(delivery_date, settings.delivery_max_days);
  if (
    (!Array.isArray(items) || !items.length) &&
    (!Array.isArray(custom_boxes) || !custom_boxes.length) &&
    (!Array.isArray(combos) || !combos.length)
  ) {
    throw new AppError(400, 'Đơn hàng phải có ít nhất 1 sản phẩm, combo hoặc hộp quà.');
  }

  // Fast-path idempotency check
  if (idempotencyKey) {
    const existing = await orderRepo.findByUserIdAndIdempotencyKey(user.id, idempotencyKey, db);
    if (existing) {
      return {
        statusCode: 200,
        message: 'Yêu cầu đã được xử lý trước đó (idempotent).',
        data: { order: existing, idempotent_replay: true },
      };
    }
  }

  let result;
  try {
    result = await db.withTransaction(async (tx) => {
      // FIX-60: MySQL freezes what a transaction can see at its first plain SELECT. Waiting for the voucher before that
      // lets the per-customer count below include orders sent at the same moment.
      if (voucher_code) {
        await orderRepo.lockVoucherByCode(String(voucher_code).trim().toUpperCase(), tx);
      }

      // 1. Resolve & price all single items strictly from DB (ignore any client price; locks acquired in sorted product_id order in Step 6)
      let subtotal = 0;
      const resolvedSingles = [];
      for (const it of items) {
        const qty = Number(it.quantity || 1);
        if (!Number.isInteger(qty) || qty < 1) throw new AppError(400, 'Số lượng sản phẩm không hợp lệ.');
        const p = await orderRepo.findActiveProductById(Number(it.product_id), tx);
        if (!p) throw new AppError(404, `Sản phẩm ID ${it.product_id} không tồn tại hoặc đã ngừng bán.`);
        if (Number(p.stock) < qty) {
          throw new AppError(409, `Sản phẩm "${p.name}" chỉ còn ${p.stock} trong kho.`);
        }
        const lineTotal = Number(p.price) * qty;
        subtotal += lineTotal;
        resolvedSingles.push({ product: p, quantity: qty, lineTotal });
      }

      // 2. Resolve & validate all custom gift boxes strictly from DB (with internal cost_price snapshots)
      const resolvedBoxes = [];
      for (const cb of custom_boxes) {
        const boxQty = Number(cb.quantity || 1);
        if (!Number.isInteger(boxQty) || boxQty < 1) throw new AppError(400, 'Số lượng hộp quà không hợp lệ.');
        const priced = await validateAndPriceGiftBox(cb, tx, { includeCost: true, boxQuantity: boxQty });
        subtotal += priced.total_box_price * boxQty;
        resolvedBoxes.push({ priced, quantity: boxQty });
      }

      // 2b. Resolve curated gift box combos strictly from DB (with component price & cost_price snapshots!)
      const resolvedCombos = [];
      for (const c of combos) {
        const cQty = Number(c.quantity || 1);
        if (!Number.isInteger(cQty) || cQty < 1) throw new AppError(400, 'Số lượng combo không hợp lệ.');
        const rawCMsg = String(c.card_message || '');
        if (rawCMsg.length > 100) throw new AppError(400, 'Lời chúc kèm combo không được vượt quá 100 ký tự.');
        const cMsg = sanitizePlainText(rawCMsg);
        const combo = await orderRepo.findActiveComboById(Number(c.combo_id), tx);
        if (!combo) throw new AppError(404, `Combo ID ${c.combo_id} không tồn tại hoặc đã ngừng bán.`);
        const cItems = await orderRepo.findComboItemsWithProductDetails(combo.id, tx);
        if (!cItems.length) throw new AppError(400, `Combo "${combo.name}" không có sản phẩm thành phần hợp lệ.`);
        const lineTotal = Number(combo.price) * cQty;
        subtotal += lineTotal;

        // FIX-47: paid upgrades (card, LED wrap) belong to this box, so they are packed with it
        const upgrades = [];
        for (const upgradeId of [...new Set((Array.isArray(c.upgrade_ids) ? c.upgrade_ids : []).map(Number))]) {
          const upgrade = await orderRepo.findActiveUpgradeProductById(upgradeId, tx);
          if (!upgrade) throw new AppError(404, `Món nâng cấp của "${combo.name}" đã ngừng bán. Vui lòng bỏ chọn món này.`);
          upgrades.push(upgrade);
          subtotal += Number(upgrade.price) * cQty;
        }
        // The message goes on the chosen card, or on a free one that is taken from stock like any other item
        const paidCard = upgrades.find((u) => u.item_type === 'card');
        const freeCard = cMsg && !paidCard ? await resolveComboCard(tx, combo, cQty) : null;
        resolvedCombos.push({ combo, items: cItems, quantity: cQty, card_message: cMsg, lineTotal, upgrades, freeCard, card: paidCard || freeCard });
      }

      // 3. Evaluate voucher atomically (AUD-03: is_active evaluated BEFORE used_count increment for MySQL left-to-right safety!)
      let voucherId = null;
      let appliedVoucherCode = null;
      let discountAmount = 0;
      let usedClaimedVoucher = false;
      let voucherPerUserLimit = 1;
      if (voucher_code && String(voucher_code).trim()) {
        const vRes = await evaluateVoucher({ code: voucher_code, subtotal, userId: user.id }, tx);
        voucherId = vRes.voucher.id;
        appliedVoucherCode = vRes.voucher.code;
        discountAmount = vRes.discount_amount;
        usedClaimedVoucher = Boolean(vRes.user_voucher);
        voucherPerUserLimit = Number(vRes.voucher.per_user_limit || 1);

        const vUpd = await orderRepo.incrementVoucherUsage({ voucherId, usedClaimedVoucher }, tx);
        if (!vUpd) {
          throw new AppError(409, `Mã voucher "${appliedVoucherCode}" vừa hết lượt sử dụng hoặc đã bị khóa.`);
        }
      }

      // 4. FIX-06: Calculate shipping fee on POST-DISCOUNT net amount & persist shipping_subsidy
      const netAfterDiscount = Math.max(0, subtotal - discountAmount);
      const shipRes = await calculateShippingFee(shipping_method_id, netAfterDiscount, tx, effectiveDeliveryHub);

      // FIX-08: Validate inner-city delivery date & express time slot cutoff (VN UTC+7)
      validateInnerCityDeliverySchedule({
        shipRes,
        deliveryDate: delivery_date,
        deliveryTimeSlot: delivery_time_slot,
      });

      assertExpressArea(shipRes.method, resolvedAddress, settings);

      const shippingFee = shipRes.shipping_fee;
      const shippingSubsidy = Number(shipRes.shipping_subsidy || 0);
      const totalAmount = Math.max(0, netAfterDiscount + shippingFee);
      // FIX-44: a price, voucher or fee that changed while the page was open needs the customer's consent first
      if (body.expected_total !== undefined && Math.round(Number(body.expected_total)) !== Math.round(totalAmount)) {
        throw new AppError(409, 'Giá đơn hàng vừa thay đổi. Vui lòng xem lại tổng tiền mới trước khi đặt.', {
          code: 'TOTAL_CHANGED',
          expected_total: Number(body.expected_total) || 0,
          total_amount: totalAmount,
          subtotal,
          discount_amount: discountAmount,
          shipping_fee: shippingFee,
        });
      }
      const normalizedTimeSlot =
        shipRes.zone === 'outer_province' ? 'Giờ hành chính (theo ĐVVC)' : delivery_time_slot || null;

      // 5. Insert order (FIX-06: 0đ VNPay order enters PENDING_CONFIRMATION for shop review before packing)
      const orderCode = newOrderCode();
      const isZeroAmountVnpay = payment_method === 'VNPAY' && totalAmount === 0;
      const initialStatus =
        payment_method === 'VNPAY'
          ? isZeroAmountVnpay
            ? ORDER_STATUSES.PENDING_CONFIRMATION
            : ORDER_STATUSES.PENDING_PAYMENT
          : ORDER_STATUSES.PENDING_CONFIRMATION;
      const initialPayStatus = isZeroAmountVnpay ? 'PAID' : 'UNPAID';

      const orderId = await orderRepo.createOrder(
        {
          orderCode,
          userId: user.id,
          idempotencyKey,
          status: initialStatus,
          paymentMethod: payment_method,
          paymentStatus: initialPayStatus,
          voucherId,
          voucherCode: appliedVoucherCode,
          shippingMethodId: shipRes.method ? shipRes.method.id : null,
          shippingMethodName: shipRes.method ? shipRes.method.name : 'Tiêu chuẩn',
          subtotal,
          discountAmount,
          shippingFee,
          shippingSubsidy,
          totalAmount,
          recipientName: cleanRecipientName,
          recipientPhone: cleanPhone,
          shippingAddress: resolvedAddress.fullAddress,
          hidePrice: hide_price ? 1 : 0,
          deliveryHub: effectiveDeliveryHub,
          deliveryDate: delivery_date || null,
          deliveryTimeSlot: normalizedTimeSlot,
          isGiftForOther: is_gift_for_other ? 1 : 0,
          senderName: cleanSenderName,
          senderPhone: cleanSenderPhone,
          deliveryNote: cleanDeliveryNote,
        },
        tx
      );

      // AUD-09: Update wallet voucher usage count & flip USED only when reaching per_user_limit (MySQL left-to-right safe!)
      if (voucherId && usedClaimedVoucher) {
        await orderRepo.incrementUserVoucherUsage(
          { userId: user.id, voucherId, orderId, perUserLimit: voucherPerUserLimit },
          tx
        );
      }

      // 6. Aggregate all required product quantities across single items, custom boxes, and combos,
      // then lock & deduct stock in deterministic ascending product_id order to prevent MySQL InnoDB deadlocks
      // while preserving exact per-line inventory_logs and behavior.
      const stockPlan = new Map();
      const planDeduction = (productId, qty, reason) => {
        const pid = Number(productId);
        const q = Number(qty || 0);
        if (pid <= 0 || q <= 0) return;
        let entry = stockPlan.get(pid);
        if (!entry) {
          entry = { totalQty: 0, logs: [] };
          stockPlan.set(pid, entry);
        }
        entry.totalQty += q;
        entry.logs.push({ qty: q, reason });
      };

      for (const s of resolvedSingles) {
        planDeduction(s.product.id, s.quantity, `Đặt đơn ${orderCode}`);
      }
      for (const b of resolvedBoxes) {
        const p = b.priced;
        const boxQty = b.quantity;
        planDeduction(p.box.id, boxQty, `Đặt hộp quà đơn ${orderCode}`);
        if (p.card) planDeduction(p.card.id, boxQty, `Thiệp đơn ${orderCode}`);
        if (p.wrap) planDeduction(p.wrap.id, boxQty, `Gói quà đơn ${orderCode}`);
        for (const it of p.items) {
          planDeduction(it.product_id, it.quantity * boxQty, `Thành phần hộp quà đơn ${orderCode}`);
        }
      }
      for (const rc of resolvedCombos) {
        if (rc.freeCard) {
          planDeduction(rc.freeCard.id, rc.quantity, `Thiệp tặng kèm combo ${rc.combo.code} đơn ${orderCode}`);
        }
        for (const u of rc.upgrades) {
          planDeduction(u.id, rc.quantity, `Nâng cấp combo ${rc.combo.code} đơn ${orderCode}`);
        }
        for (const ci of rc.items) {
          planDeduction(ci.product_id, Number(ci.quantity) * rc.quantity, `Thành phần combo ${rc.combo.code} đơn ${orderCode}`);
        }
      }

      const sortedProductIds = Array.from(stockPlan.keys()).sort((a, b) => a - b);
      for (const productId of sortedProductIds) {
        const entry = stockPlan.get(productId);
        await deductStockAggregated(tx, productId, entry.totalQty, entry.logs, orderId, user.id);
      }

      // Store immutable order line snapshots (all referenced product rows are already locked in ascending order)
      for (const s of resolvedSingles) {
        await orderRepo.insertOrderItem(
          {
            orderId,
            productId: s.product.id,
            productName: s.product.name,
            unitPrice: Number(s.product.price),
            unitCostPrice: Number(s.product.cost_price || 0),
            quantity: s.quantity,
            lineTotal: s.lineTotal,
          },
          tx
        );
      }

      for (const b of resolvedBoxes) {
        const p = b.priced;
        const boxQty = b.quantity;

        const ogbId = await orderRepo.insertOrderGiftBox(
          {
            orderId,
            boxProductId: p.box.id,
            boxName: p.box.name,
            boxPrice: p.box.price,
            boxCostPrice: Number(p.box.cost_price || 0),
            cardProductId: p.card ? p.card.id : null,
            cardName: p.card ? p.card.name : null,
            cardFee: p.card_fee,
            cardCostPrice: p.card ? Number(p.card.cost_price || 0) : 0,
            cardMessage: p.card_message,
            wrapProductId: p.wrap ? p.wrap.id : null,
            wrapName: p.wrap ? p.wrap.name : null,
            wrapFee: p.wrap_fee,
            wrapCostPrice: p.wrap ? Number(p.wrap.cost_price || 0) : 0,
            quantity: boxQty,
            totalBoxPrice: p.total_box_price,
          },
          tx
        );

        for (const it of p.items) {
          await orderRepo.insertOrderGiftBoxItem(
            {
              orderGiftBoxId: ogbId,
              productId: it.product_id,
              productName: it.name,
              unitPrice: it.price,
              unitCostPrice: Number(it.cost_price || 0),
              quantity: it.quantity,
            },
            tx
          );
        }
      }

      for (const rc of resolvedCombos) {
        const ocId = await orderRepo.insertOrderCombo(
          {
            orderId,
            comboId: rc.combo.id,
            comboName: rc.combo.name,
            unitPrice: Number(rc.combo.price),
            quantity: rc.quantity,
            cardMessage: rc.card_message,
            lineTotal: rc.lineTotal,
            cardProductId: rc.freeCard ? rc.freeCard.id : null,
            cardName: rc.card ? rc.card.name : null,
            cardCostPrice: rc.freeCard ? Number(rc.freeCard.cost_price || 0) : 0,
          },
          tx
        );
        for (const u of rc.upgrades) {
          await orderRepo.insertOrderItem(
            {
              orderId,
              productId: u.id,
              productName: u.name,
              unitPrice: Number(u.price),
              unitCostPrice: Number(u.cost_price || 0),
              quantity: rc.quantity,
              lineTotal: Number(u.price) * rc.quantity,
              orderComboId: ocId,
            },
            tx
          );
        }
        for (const ci of rc.items) {
          await orderRepo.insertOrderComboItem(
            {
              orderComboId: ocId,
              productId: ci.product_id,
              productName: ci.product_name,
              unitPrice: Number(ci.unit_price),
              unitCostPrice: Number(ci.unit_cost_price || 0),
              quantity: Number(ci.quantity),
            },
            tx
          );
        }
      }

      // 7. Create tracking log & payment record
      const initNote = isZeroAmountVnpay
        ? 'Đơn hàng 0đ (sau ưu đãi voucher) đã ghi nhận thanh toán — chờ cửa hàng duyệt và kiểm tra trước khi đóng gói.'
        : 'Đơn hàng đã được khởi tạo trên hệ thống GiftCraft';
      await orderRepo.insertStatusHistory(
        { orderId, status: initialStatus, locationNote: initNote, changedBy: user.id },
        tx
      );

      const txnRef = `VNP${orderCode}`;
      await paymentRepo.createPayment(
        {
          orderId,
          txnRef,
          provider: payment_method,
          amount: totalAmount,
          status: isZeroAmountVnpay ? 'SUCCESS' : 'PENDING',
          responseCode: isZeroAmountVnpay ? '00_ZERO' : null,
        },
        tx
      );

      // 8. Clear user's DB cart if requested
      if (body.clear_cart !== false) {
        const cartRow = await orderRepo.findCartByUserId(user.id, tx);
        if (cartRow && Array.isArray(cart_item_ids)) {
          // FIX-27: partial checkout only removes the lines that were actually ordered
          const ids = cart_item_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
          if (ids.length) {
            await orderRepo.deleteCartItemsByIds(cartRow.id, ids, tx);
          }
        } else if (cartRow) {
          await orderRepo.deleteAllCartItems(cartRow.id, tx);
        }
      }

      // 8b. FIX-21: remember this address (max 3 per customer, skips duplicates)
      if (save_address) {
        const saved = await orderRepo.findUserAddresses(user.id, tx);
        const duplicate = saved.some(
          (s) => ['province', 'district', 'ward', 'street'].every((part) => (s[part] || '') === resolvedAddress[part])
        );
        if (!duplicate && saved.length < 3) {
          await orderRepo.insertUserAddress(
            {
              userId: user.id,
              label: is_gift_for_other ? `Tặng ${cleanRecipientName}`.slice(0, 60) : 'Địa chỉ của tôi',
              recipientName: cleanRecipientName,
              recipientPhone: cleanPhone,
              province: resolvedAddress.province,
              district: resolvedAddress.district,
              ward: resolvedAddress.ward,
              street: resolvedAddress.street,
              isDefault: saved.length ? 0 : 1,
            },
            tx
          );
        }
      }

      // 9. Create persistent Admin Notification for new order
      const notifTitle = `Đơn hàng mới ${orderCode}`;
      const notifMessage = `${cleanRecipientName} vừa đặt đơn (${payment_method}) trị giá ${totalAmount.toLocaleString('vi-VN')}đ giao tới ${resolvedAddress.province}.`;
      await orderRepo.insertAdminNotification(
        {
          type: 'NEW_ORDER',
          orderId,
          orderCode,
          title: notifTitle,
          message: notifMessage,
          totalAmount,
        },
        tx
      );

      const createdOrder = await orderRepo.findById(orderId, tx);
      const paymentUrl =
        payment_method === 'VNPAY' && !isZeroAmountVnpay
          ? vnpay.buildPaymentUrl({
              txnRef,
              amount: totalAmount,
              orderInfo: `Thanh toan don hang ${orderCode}`,
              expiresAtMs: paymentDeadlineMs(createdOrder),
              ipAddr: ipAddr || '127.0.0.1',
              frontendOrigin: frontendOrigin || '',
            })
          : null;

      return {
        order: createdOrder,
        txn_ref: txnRef,
        payment_url: paymentUrl,
        vnpay_mode: vnpay.isDemoSandboxMode() ? 'demo_sandbox' : 'vnpay_sandbox_live',
      };
    });
  } catch (txErr) {
    // AUD-13: Handle concurrent duplicate Idempotency-Key gracefully instead of HTTP 500
    if (idempotencyKey && isDuplicateIdempotencyError(txErr)) {
      const existing = await orderRepo.findByUserIdAndIdempotencyKey(user.id, idempotencyKey, db);
      if (existing) {
        return {
          statusCode: 200,
          message: 'Yêu cầu đã được xử lý trước đó (idempotent).',
          data: { order: existing, idempotent_replay: true },
        };
      }
    }
    throw txErr;
  }

  // Best-effort async Gmail alert to Admin (never slows down or breaks checkout)
  sendNewOrderAdminAlertEmail({
    order: result.order,
    customerName: user.full_name,
  }).catch(() => {});
  // VNPay orders are emailed once the payment succeeds (see payment.service)
  if (result.order.status === ORDER_STATUSES.PENDING_CONFIRMATION) notifyCustomer(result.order.id, 'CREATED');

  return {
    statusCode: 201,
    message: 'Đặt hàng thành công.',
    data: result,
  };
}

// UC14: List current customer's orders (lazily expires overdue unpaid VNPay orders first)
async function listMyOrders(userId) {
  await expireUnpaidVnpayOrders();
  const orders = await orderRepo.findByUserId(userId, db);
  return orders.map(withDeadlines);
}

// Admin Notifications: list latest notifications, unread count & unread counts by type
async function getAdminNotifications(rawLimit) {
  const limit = Math.min(Math.max(Math.trunc(Number(rawLimit) || 25), 1), 100);
  const unreadCount = await orderRepo.getNotificationUnreadCount(db);
  const typeRows = await orderRepo.getNotificationUnreadCountsByType(db);
  const countsByType = {};
  for (const tr of typeRows) {
    countsByType[tr.type] = Number(tr.cnt || 0);
  }
  const rows = await orderRepo.listRecentNotifications(limit, db);
  // FIX-25: live work queues drive the per-tab badges (they clear when handled, not when read)
  const { orderQueue, returnQueue, reviewQueue, stockQueue } = await orderRepo.getAdminActionQueueCounts(
    { todayVn: getVietnamNowParts().todayVn, staleCutoff: await staleConfirmationCutoff() },
    db
  );

  return {
    action_counts: {
      pending_confirmation: Number(orderQueue.pending_confirmation || 0),
      pending_refund: Number(orderQueue.pending_refund || 0),
      return_stock_pending: Number(orderQueue.return_stock_pending || 0),
      overdue: Number(orderQueue.overdue || 0),
      stale_confirmation: Number(orderQueue.stale_confirmation || 0),
      returns: Number(returnQueue.n || 0),
      low_ratings: Number(reviewQueue.n || 0),
      low_stock: Number(stockQueue.n || 0),
    },
    unread_count: unreadCount,
    counts_by_type: countsByType,
    notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
  };
}

async function markAllNotificationsRead() {
  await orderRepo.markAllNotificationsRead(db);
}

async function markNotificationRead(rawNotifId) {
  const notifId = parsePositiveInt(rawNotifId, 'ID thông báo');
  const affected = await orderRepo.markNotificationReadById(notifId, db);
  if (!affected) {
    throw new AppError(404, 'Không tìm thấy thông báo.');
  }
}

async function triggerExpireUnpaidVnpayOrders() {
  const expired = await expireUnpaidVnpayOrders();
  return expired;
}

// UC18 & FIX-09: Admin list orders with simulated isolation, search, warehouse priority filters & sorting
async function listAdminOrders({ query, userRole }) {
  await expireUnpaidVnpayOrders();
  const {
    status,
    q,
    include_simulated = '0',
    urgent_today,
    hide_price,
    delivery_slot,
    refund_status,
    return_stock_pending,
    overdue,
    stale_confirmation,
    sort = 'newest',
    page = 1,
    limit = 30,
  } = query;

  const { todayVn } = getVietnamNowParts();
  const staleCutoff = String(stale_confirmation || '') === '1' ? await staleConfirmationCutoff() : null;
  const lim = Math.min(Math.max(Math.trunc(Number(limit) || 30), 1), 100);
  const pg = Math.max(Math.trunc(Number(page) || 1), 1);
  const offset = (pg - 1) * lim;

  const { total, rows } = await orderRepo.findAdminOrders(
    {
      filters: {
        status,
        q,
        include_simulated,
        urgent_today,
        hide_price,
        delivery_slot,
        refund_status,
        return_stock_pending,
        overdue,
        stale_confirmation,
      },
      todayVn,
      staleCutoff,
      sort,
      limit: lim,
      offset,
    },
    db
  );

  return {
    data: rows.map((o) => ({ ...hideBank(o, userRole), days_late: daysLate(o, todayVn) })),
    pagination: { total, page: pg, limit: lim, total_pages: Math.ceil(total / lim) },
  };
}

// UC18 + FIX-05 + FIX-09 + FIX-10: Admin update order status, carrier, strict tracking code & refund queue
async function updateAdminOrderStatus({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const { status, location_note = '', carrier_name, tracking_code } = body;
  if (!status) throw new AppError(400, 'Vui lòng chọn trạng thái mới.');
  const cleanNote = sanitizePlainText(location_note, { maxLength: 255 });

  let urgentAlert = null;
  let milestone = null;

  const updated = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');

    if (RETURN_FLOW_STATUSES.has(status)) {
      throw new AppError(400, 'Đổi trả và hoàn tiền phải xử lý ở mục Đổi trả, khiếu nại để ghi lại số tiền và mã giao dịch.');
    }

    if (status !== order.status && !canTransition(order.status, status)) {
      throw new AppError(
        400,
        `Không được phép chuyển trạng thái từ "${ORDER_STATUS_LABELS[order.status] || order.status}" sang "${ORDER_STATUS_LABELS[status] || status}".`
      );
    }

    // AUD-05: Never allow manual admin confirmation of an UNPAID VNPay order!
    if (order.status === ORDER_STATUSES.PENDING_PAYMENT && status === ORDER_STATUSES.CONFIRMED && order.payment_status !== 'PAID') {
      throw new AppError(
        400,
        'Không thể xác nhận thủ công đơn VNPay chưa thanh toán. Đơn chỉ được xác nhận qua callback VNPay hợp lệ.'
      );
    }

    // Re-sending the current status may only edit carrier/tracking. Repeating its side effects would reopen the
    // 48h return window (completed_at) or ask the warehouse to restock the same parcel twice.
    const isTransition = status !== order.status;

    // FIX-61: these steps move money, so they only happen where the amount and the reference are recorded
    if (isTransition && RETURN_FLOW_STATUSES.has(order.status)) {
      throw new AppError(400, 'Đổi trả và hoàn tiền phải xử lý ở mục Đổi trả, khiếu nại để ghi lại số tiền và mã giao dịch.');
    }

    const nextCarrier = carrier_name !== undefined ? String(carrier_name || '').trim() : order.carrier_name;
    const nextTracking = tracking_code !== undefined ? String(tracking_code || '').trim() : order.tracking_code;

    // FIX-09: Require real non-empty tracking code when moving to SHIPPING unless carrier is 'Nội bộ GiftCraft'
    if (status === ORDER_STATUSES.SHIPPING) {
      if (String(nextCarrier || '').trim() !== 'Nội bộ GiftCraft' && !String(nextTracking || '').trim()) {
        throw new AppError(
          400,
          'Vui lòng nhập mã vận đơn thực tế từ đơn vị vận chuyển trước khi chuyển sang Đang giao (hoặc chọn "Nội bộ GiftCraft").'
        );
      }
    }

    const needsPendingRefund =
      isTransition &&
      (status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.DELIVERY_FAILED) &&
      order.payment_status === 'PAID' &&
      Number(order.total_amount) > 0;

    let nextPayStatus = order.payment_status;
    let nextRefundStatus = order.refund_status || 'NONE';
    let nextReturnStockPending = Number(order.return_stock_pending || 0);

    if (status === ORDER_STATUSES.COMPLETED && order.payment_method === 'COD') {
      nextPayStatus = 'PAID';
    } else if (needsPendingRefund) {
      // FIX-10: Keep orders.payment_status = 'PAID' until refund is actually completed by Admin!
      nextPayStatus = 'PAID';
      nextRefundStatus = 'PENDING_REFUND';
    } else if (status === ORDER_STATUSES.CANCELLED && order.payment_status === 'UNPAID') {
      nextPayStatus = 'FAILED';
    }

    // FIX-05: DELIVERY_FAILED does NOT auto-restock — marks return_stock_pending = 1 until warehouse confirms physical receipt
    if (isTransition && status === ORDER_STATUSES.DELIVERY_FAILED) {
      nextReturnStockPending = 1;
    }

    await orderRepo.updateAdminOrderStatus(
      {
        orderId,
        status,
        paymentStatus: nextPayStatus,
        refundStatus: nextRefundStatus,
        returnStockPending: nextReturnStockPending,
        carrierName: nextCarrier,
        trackingCode: nextTracking,
        setCompletedAt: isTransition && status === ORDER_STATUSES.COMPLETED,
      },
      tx
    );

    // Keep payments table 100% consistent
    if (status === ORDER_STATUSES.COMPLETED && order.payment_method === 'COD') {
      await paymentRepo.markCodPaidByOrderId(orderId, tx);
    } else if (needsPendingRefund) {
      await paymentRepo.markSuccessToPendingRefundByOrderId(
        orderId,
        status === ORDER_STATUSES.DELIVERY_FAILED ? 'DELIVERY_FAILED_PENDING_REFUND' : 'CANCEL_PENDING_REFUND',
        tx
      );
      const notifTitle = `Cần hoàn tiền VNPay: ${order.order_code}`;
      const notifMessage = `Đơn hàng đã thanh toán trước (${Number(order.total_amount).toLocaleString('vi-VN')}đ) vừa chuyển sang "${ORDER_STATUS_LABELS[status]}". Vui lòng đối soát và xác nhận hoàn tiền cho khách.`;
      await orderRepo.insertAdminNotification(
        {
          type: 'PENDING_REFUND',
          orderId,
          orderCode: order.order_code,
          title: notifTitle,
          message: notifMessage,
          totalAmount: Number(order.total_amount),
        },
        tx
      );
      urgentAlert = {
        type: 'PENDING_REFUND',
        title: notifTitle,
        message: notifMessage,
        orderCode: order.order_code,
        amount: Number(order.total_amount),
      };
    } else if (status === ORDER_STATUSES.CANCELLED && order.payment_status === 'UNPAID') {
      await paymentRepo.failPendingByOrderId(orderId, 'CANCELLED', tx);
    }

    // Only CANCELLED & PAYMENT_FAILED are in RESTOCK_STATUSES (DELIVERY_FAILED waits for confirm-return-receipt!)
    if (RESTOCK_STATUSES.has(status)) {
      await restoreOrderStock(tx, orderId, `Hoàn kho khi đơn chuyển sang "${ORDER_STATUS_LABELS[status]}"`, user.id, {
        restoreVoucher: status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.PAYMENT_FAILED,
      });
    }

    let defaultNote = `Shop cập nhật đơn: ${ORDER_STATUS_LABELS[status] || status}.`;
    if (status === ORDER_STATUSES.DELIVERY_FAILED) {
      defaultNote = needsPendingRefund
        ? 'Giao hàng thất bại. Shop đang chờ nhận lại kiện hàng và sẽ hoàn tiền đã trả trước.'
        : 'Giao hàng thất bại. Shop đang chờ nhận lại kiện hàng.';
    } else if (status === ORDER_STATUSES.CANCELLED && needsPendingRefund) {
      defaultNote = 'Shop đã hủy đơn. Khoản đã trả trước đang chờ hoàn lại.';
    }

    await orderRepo.insertStatusHistory(
      { orderId, status, locationNote: cleanNote || defaultNote, changedBy: user.id },
      tx
    );

    const ord = await orderRepo.findById(orderId, tx);
    milestone = isTransition && ['SHIPPING', 'COMPLETED', 'CANCELLED', 'DELIVERY_FAILED'].includes(status) ? status : null;
    return ord;
  });

  if (urgentAlert) {
    sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
  }
  if (milestone) notifyCustomer(orderId, milestone, { reason: cleanNote });

  return updated;
}

// FIX-05: Admin confirms physical return receipt after DELIVERY_FAILED and restocks ONLY intact items
async function confirmReturnReceipt({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const rawRestockItems = body?.restock_items ?? [];
  const damagedNote = sanitizePlainText(body?.damaged_note || '', { maxLength: 255 });

  if (!Array.isArray(rawRestockItems)) {
    throw new AppError(400, 'Danh sách sản phẩm nhập kho (restock_items) phải là mảng.');
  }

  return db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');

    if (order.status !== ORDER_STATUSES.DELIVERY_FAILED) {
      throw new AppError(400, 'Chỉ được xác nhận nhận hàng hoàn đối với đơn hàng ở trạng thái Giao thất bại.');
    }
    if (Number(order.return_stock_pending) !== 1) {
      throw new AppError(409, 'Đơn hàng này đã được xác nhận nhận hàng hoàn trước đó hoặc không ở trạng thái chờ nhập kho.');
    }

    const allowedByProduct = await getOrderProductQuantities(tx, orderId);
    const mergedRestock = new Map();
    for (const item of rawRestockItems) {
      const pid = Number(item?.product_id);
      const qty = Number(item?.quantity);
      if (!Number.isInteger(pid) || pid < 1 || !Number.isInteger(qty) || qty < 1) {
        throw new AppError(400, 'Thông tin sản phẩm hoặc số lượng nhập kho không hợp lệ.');
      }
      mergedRestock.set(pid, (mergedRestock.get(pid) || 0) + qty);
    }

    const restockedSummary = [];
    let totalUnitsRestocked = 0;
    for (const [pid, qty] of mergedRestock.entries()) {
      const maxQty = allowedByProduct.get(pid) || 0;
      if (maxQty === 0) {
        throw new AppError(400, `Sản phẩm ID ${pid} không thuộc đơn hàng ${order.order_code}.`);
      }
      if (qty > maxQty) {
        throw new AppError(400, `Số lượng nhập kho sản phẩm ID ${pid} (${qty}) vượt quá số lượng đã giao trong đơn (${maxQty}).`);
      }
      await orderRepo.addProductStock(pid, qty, tx);
      await orderRepo.insertInventoryLog(
        { productId: pid, changeQty: qty, reason: `Nhập kho hàng hoàn nguyên vẹn đơn ${order.order_code}`, refOrderId: orderId, actorId: user.id },
        tx
      );
      restockedSummary.push({ product_id: pid, quantity: qty });
      totalUnitsRestocked += qty;
    }

    await orderRepo.confirmReturnStockReceipt(orderId, tx);
    // FIX-62: until the parcel is back it can still go out again, so the voucher is only given back here
    await restoreOrderVoucher(tx, order);

    const historyNote =
      totalUnitsRestocked > 0
        ? `Kho đã xác nhận nhận hàng hoàn và nhập lại ${totalUnitsRestocked} sản phẩm còn nguyên vẹn.${damagedNote ? ` Ghi chú hư hỏng: ${damagedNote}` : ''}`
        : `Kho đã xác nhận nhận hàng hoàn (không nhập lại tồn kho do hàng hư hỏng/không thể tái bán).${damagedNote ? ` Ghi chú: ${damagedNote}` : ''}`;

    await orderRepo.insertStatusHistory({ orderId, status: order.status, locationNote: historyNote, changedBy: user.id }, tx);

    const ord = await orderRepo.findById(orderId, tx);
    return { order: ord, restocked_items: restockedSummary, total_units_restocked: totalUnitsRestocked };
  });
}

// FIX-38: the customer was not home; the same parcel goes out again on a new day
async function redeliverOrder({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const date = String(body?.delivery_date || '');
  const slot = sanitizePlainText(body?.delivery_time_slot || '', { maxLength: 40 });
  const note = sanitizePlainText(body?.note || '', { maxLength: 255 });
  const settings = await getSettings();
  if (!date) throw new AppError(400, 'Vui lòng chọn ngày giao lại.');
  assertDeliveryDate(date, settings.delivery_max_days);

  const updated = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');
    if (order.status !== ORDER_STATUSES.DELIVERY_FAILED) throw new AppError(400, 'Chỉ hẹn giao lại được đơn giao thất bại.');
    if (Number(order.redelivery_count) >= MAX_REDELIVERIES) {
      throw new AppError(400, `Đơn này đã hẹn giao lại ${MAX_REDELIVERIES} lần. Vui lòng nhận hàng hoàn về kho.`);
    }
    if (Number(order.return_stock_pending) !== 1) {
      throw new AppError(400, 'Hàng của đơn này đã nhập lại kho nên không hẹn giao lại được. Vui lòng tạo đơn mới.');
    }
    if (order.refund_status === 'REFUNDED') throw new AppError(400, 'Đơn đã hoàn tiền cho khách nên không hẹn giao lại được.');

    // One payment covers the parcel that goes out again; a second payment by mistake is still owed to the customer
    const owed = await paymentRepo.findPendingRefundIdsPrioritized(orderId, tx);
    await orderRepo.updateOrderRedelivery(
      {
        orderId,
        status: ORDER_STATUSES.PACKING,
        deliveryDate: date,
        deliveryTimeSlot: slot || order.delivery_time_slot,
        refundStatus: owed.length > 1 ? 'PENDING_REFUND' : 'NONE',
      },
      tx
    );
    if (owed.length) await paymentRepo.markSuccessSimpleById(owed[0].id, '00', tx);
    await orderRepo.insertStatusHistory(
      {
        orderId,
        status: ORDER_STATUSES.PACKING,
        locationNote: `Hẹn giao lại lần ${Number(order.redelivery_count) + 1}: ${formatDay(date)}${slot ? `, ${slot}` : ''}.${note ? ` ${note}` : ''}`,
        changedBy: user.id,
      },
      tx
    );
    return orderRepo.findById(orderId, tx);
  });
  notifyCustomer(orderId, 'REDELIVERY');
  return updated;
}

// FIX-39: small corrections before packing, instead of cancelling and placing the order again
async function updateAdminOrderDetails({ rawOrderId, body = {}, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const settings = await getSettings();

  const result = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');
    if (![ORDER_STATUSES.PENDING_CONFIRMATION, ORDER_STATUSES.CONFIRMED].includes(order.status)) {
      throw new AppError(400, 'Chỉ sửa được thông tin trước khi đơn vào bước đóng gói.');
    }

    const next = {};
    if (body.recipient_name !== undefined) {
      next.recipient_name = sanitizePlainText(body.recipient_name, { rejectHtml: true, fieldLabel: 'Tên người nhận', maxLength: 120 });
      if (next.recipient_name.length < 2) throw new AppError(400, 'Vui lòng nhập tên người nhận.');
    }
    if (body.recipient_phone !== undefined) next.recipient_phone = parseRecipientPhone(body.recipient_phone);
    if (body.delivery_note !== undefined) next.delivery_note = sanitizePlainText(body.delivery_note, { maxLength: 300 });

    const method = await orderRepo.findShippingMethodById(order.shipping_method_id || 0, tx);
    const zone = resolveZoneFromHub(order.delivery_hub);
    if (body.shipping_province !== undefined) {
      const address = resolveAndValidateShippingAddress(body);
      const hub = resolveDeliveryHub(address);
      if (resolveZoneFromHub(hub) !== zone) {
        throw new AppError(
          400,
          'Địa chỉ mới thuộc khu vực có phí giao hàng khác nên không sửa trực tiếp được. Vui lòng hủy đơn và đặt lại.'
        );
      }
      assertExpressArea(method, address, settings);
      next.shipping_address = address.fullAddress;
      next.delivery_hub = hub;
    }

    const wantedDate = body.delivery_date !== undefined ? body.delivery_date || null : order.delivery_date;
    const wantedSlot =
      body.delivery_time_slot !== undefined && zone === 'inner_city'
        ? sanitizePlainText(body.delivery_time_slot || '', { maxLength: 40 }) || null
        : order.delivery_time_slot;
    if (wantedDate !== order.delivery_date || wantedSlot !== order.delivery_time_slot) {
      assertDeliveryDate(wantedDate, settings.delivery_max_days);
      validateInnerCityDeliverySchedule({ shipRes: { method, zone }, deliveryDate: wantedDate, deliveryTimeSlot: wantedSlot });
      next.delivery_date = wantedDate;
      next.delivery_time_slot = wantedSlot;
    }

    const labels = {
      recipient_name: 'tên người nhận',
      recipient_phone: 'số điện thoại người nhận',
      shipping_address: 'địa chỉ',
      delivery_date: 'ngày giao',
      delivery_time_slot: 'khung giờ',
      delivery_note: 'ghi chú giao hàng',
    };
    const show = (field, value) => (field === 'delivery_date' ? formatDay(value) : value) || 'trống';
    const changes = Object.keys(next)
      .filter((field) => String(next[field] ?? '') !== String(order[field] ?? ''))
      .map((field) => ({ field, note: labels[field] && `${labels[field]}: ${show(field, order[field])} → ${show(field, next[field])}` }));
    for (const { field } of changes) {
      await orderRepo.updateOrderField(orderId, field, next[field], tx);
    }

    const messages = [];
    for (const entry of Array.isArray(body.card_messages) ? body.card_messages.slice(0, 50) : []) {
      if (entry?.kind !== 'box' && entry?.kind !== 'combo') {
        throw new AppError(400, 'Lời chúc cần sửa không hợp lệ.');
      }
      const lineId = parsePositiveInt(entry.id, 'Hộp quà');
      const text = String(entry.card_message || '');
      if (text.length > 100) throw new AppError(400, 'Lời chúc không được vượt quá 100 ký tự.');
      const message = sanitizePlainText(text);
      const line = await orderRepo.findCardMessageLine(entry.kind, lineId, orderId, tx);
      if (!line) throw new AppError(404, 'Không tìm thấy hộp quà cần sửa lời chúc.');
      if (message === (line.card_message || '')) continue;
      if (message && entry.kind === 'box' && !line.card_product_id) {
        throw new AppError(400, 'Hộp quà này không có thiệp nên không ghi lời chúc được.');
      }
      if (message && entry.kind === 'combo' && !line.card_name) {
        const comboRow = await orderRepo.findComboCardProductId(line.combo_id, tx);
        const card = await resolveComboCard(
          tx,
          { name: line.combo_name, card_product_id: comboRow?.card_product_id },
          Number(line.quantity)
        );
        await deductStock(tx, card.id, Number(line.quantity), `Thiệp tặng kèm đơn ${order.order_code}`, orderId, user.id);
        await orderRepo.updateOrderComboCard(
          { lineId, cardProductId: card.id, cardName: card.name, cardCostPrice: Number(card.cost_price || 0) },
          tx
        );
      }
      // FIX-64: without a message the free card stays in the shop (a card the customer paid for has no card_product_id here)
      if (!message && entry.kind === 'combo' && line.card_product_id) {
        await orderRepo.addProductStock(line.card_product_id, Number(line.quantity), tx);
        await orderRepo.insertInventoryLog(
          {
            productId: line.card_product_id,
            changeQty: Number(line.quantity),
            reason: `Bỏ thiệp tặng kèm đơn ${order.order_code}`,
            refOrderId: orderId,
            actorId: user.id,
          },
          tx
        );
        await orderRepo.updateOrderComboCard(
          { lineId, cardProductId: null, cardName: null, cardCostPrice: 0 },
          tx
        );
      }
      await orderRepo.updateCardMessage(entry.kind, lineId, message, tx);
      messages.push(`lời chúc: ${line.card_message || 'trống'} → ${message || 'trống'}`);
    }

    const notes = [...changes.map((c) => c.note).filter(Boolean), ...messages];
    if (!notes.length) throw new AppError(400, 'Bạn chưa thay đổi thông tin nào.');
    for (const note of notes) {
      await orderRepo.insertStatusHistory(
        { orderId, status: order.status, locationNote: `Cửa hàng sửa ${note}`.slice(0, 800), changedBy: user.id },
        tx
      );
    }
    const ord = await orderRepo.findById(orderId, tx);
    return { order: ord, changes: notes };
  });
  notifyCustomer(orderId, 'UPDATED', { changes: result.changes });
  return result.order;
}

// FIX-10: Admin completes pending refund with actual refunded amount & transfer reference
async function completeOrderRefund({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const rawActual = body?.refund_amount_actual;
  const refundRef = sanitizePlainText(body?.refund_reference || '', { maxLength: 120 });
  const note = sanitizePlainText(body?.note || '', { maxLength: 255 });

  const { order: updated, amount } = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');

    if (order.refund_status !== 'PENDING_REFUND') {
      throw new AppError(400, 'Đơn hàng này không nằm trong hàng chờ hoàn tiền.');
    }
    // FIX-31: never give the money back while the parcel is still on its way to the customer
    const paid = await paymentRepo.getRefundSummaryByOrderId(orderId, tx);
    const paidTwice = Number(paid.kept) > 0;
    if (COD_NOT_COLLECTED_STATUSES.has(order.status) && !paidTwice) {
      throw new AppError(400, 'Đơn vẫn đang được xử lý hoặc đang giao. Vui lòng hủy đơn hoặc chờ giao xong trước khi hoàn tiền.');
    }
    // A completed order in this queue was paid twice: only the extra VNPay payment goes back, the sale stays paid
    const keepsSale = COD_COLLECTED_STATUSES.has(order.status) || COD_NOT_COLLECTED_STATUSES.has(order.status);
    const refundable = Number(paid.waiting) || Number(order.total_amount);

    const actualAmount =
      rawActual !== undefined && rawActual !== null && rawActual !== ''
        ? Number(rawActual)
        : refundable;

    if (!Number.isFinite(actualAmount) || actualAmount <= 0 || actualAmount > refundable) {
      throw new AppError(400, `Số tiền thực hoàn phải từ 1đ đến ${refundable.toLocaleString('vi-VN')}đ.`);
    }

    await orderRepo.completeOrderRefund(
      { orderId, paymentStatus: keepsSale ? 'PAID' : 'REFUNDED', actualAmount, refundRef },
      tx
    );

    await paymentRepo.markRefundedManualByOrderId(orderId, keepsSale, tx);

    const historyNote = `Quản trị viên xác nhận đã hoàn tiền ${actualAmount.toLocaleString('vi-VN')}đ${refundRef ? ` (Mã giao dịch hoàn: ${refundRef})` : ''}${note ? ` — ${note}` : ''}.`;
    await orderRepo.insertStatusHistory({ orderId, status: order.status, locationNote: historyNote, changedBy: user.id }, tx);

    const ord = await orderRepo.findById(orderId, tx);
    return { order: ord, amount: actualAmount };
  });

  notifyCustomer(orderId, 'REFUNDED', { amount });
  await logAdminAudit({
    actor: user,
    action: 'ORDER_REFUND',
    entityType: 'order',
    entityId: orderId,
    summary: `Ghi nhận đã hoàn ${amount.toLocaleString('vi-VN')}đ cho đơn ${updated.order_code}`,
    after: { refund_amount: amount, refund_reference: refundRef },
  });
  return updated;
}

// FIX-33: pay again while the order is still held. A cancelled or failed attempt gets a new transaction code,
// because the gateway refuses to reuse one that already ended.
async function retryOrderPayment({ rawOrderId, user, ipAddr, frontendOrigin }) {
  await expireUnpaidVnpayOrders();
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const { order, txnRef, amount } = await db.withTransaction(async (tx) => {
    const current = await orderRepo.lockById(orderId, tx);
    if (!current) throw new AppError(404, 'Không tìm thấy đơn hàng.');
    if (user.role !== 'admin' && Number(current.user_id) !== Number(user.id)) {
      throw new AppError(403, 'Bạn không có quyền thao tác đơn hàng này.');
    }
    if (current.payment_method !== 'VNPAY' || !withDeadlines(current).can_pay) {
      throw new AppError(400, 'Đơn hàng này không còn chờ thanh toán VNPay hoặc đã quá 15 phút giữ hàng.');
    }
    const attempts = await paymentRepo.findVnpayAttemptsByOrderId(orderId, tx);
    const open = attempts.find((p) => p.status === 'PENDING');
    if (open) return { order: current, txnRef: open.txn_ref, amount: Number(open.amount) };
    const nextRef = `VNP${current.order_code}R${attempts.length + 1}`;
    await paymentRepo.createPendingVnpayAttempt({ orderId, txnRef: nextRef, amount: Number(current.total_amount) }, tx);
    return { order: current, txnRef: nextRef, amount: Number(current.total_amount) };
  });

  return {
    payment_url: vnpay.buildPaymentUrl({
      txnRef,
      amount,
      orderInfo: `Thanh toan don hang ${order.order_code}`,
      expiresAtMs: paymentDeadlineMs(order),
      ipAddr: ipAddr || '127.0.0.1',
      frontendOrigin: frontendOrigin || '',
    }),
    txn_ref: txnRef,
    vnpay_mode: vnpay.isDemoSandboxMode() ? 'demo_sandbox' : 'vnpay_sandbox_live',
  };
}

// FIX-12: Convert own unpaid PENDING_PAYMENT VNPay order (hide_price = 0, within 15 min) to COD
async function switchOrderToCod({ rawOrderId, user }) {
  await expireUnpaidVnpayOrders();
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');

  const updated = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Không tìm thấy đơn hàng.');

    if (user.role !== 'admin' && Number(order.user_id) !== Number(user.id)) {
      throw new AppError(403, 'Bạn không có quyền thao tác đơn hàng này.');
    }
    if (order.payment_method !== 'VNPAY' || order.status !== ORDER_STATUSES.PENDING_PAYMENT || order.payment_status !== 'UNPAID') {
      throw new AppError(400, 'Chỉ có thể đổi sang COD cho đơn VNPay đang ở trạng thái chờ thanh toán.');
    }
    if (Number(order.hide_price) === 1) {
      throw new AppError(400, 'Đơn gửi tặng ẩn giá không hỗ trợ thanh toán COD. Vui lòng tiếp tục thanh toán qua VNPay.');
    }
    const createdMs = parseOrderUtcMs(order.created_at);
    if (Date.now() >= createdMs + PAYMENT_EXPIRE_MINUTES * 60 * 1000) {
      throw new AppError(400, 'Đơn hàng đã quá thời hạn 15 phút giữ hàng VNPay, không thể chuyển sang COD.');
    }

    await orderRepo.switchOrderToCod(orderId, ORDER_STATUSES.PENDING_CONFIRMATION, tx);
    const converted = await paymentRepo.convertPendingToCodByOrderId(orderId, tx);
    if (!converted) {
      await paymentRepo.createPayment(
        {
          orderId,
          txnRef: `COD${order.order_code}`,
          provider: 'COD',
          amount: Number(order.total_amount),
          status: 'PENDING',
          responseCode: 'SWITCHED_TO_COD',
        },
        tx
      );
    }
    await orderRepo.insertStatusHistory(
      {
        orderId,
        status: ORDER_STATUSES.PENDING_CONFIRMATION,
        locationNote: 'Khách hàng đã chuyển đổi phương thức thanh toán từ VNPay sang COD (Thanh toán khi nhận hàng).',
        changedBy: user.id,
      },
      tx
    );

    return orderRepo.findById(orderId, tx);
  });

  notifyCustomer(orderId, 'CREATED');
  return updated;
}

// FIX-12: Restore available single items, combos, and custom gift boxes from an existing order into DB cart
async function reorderIntoCart({ rawOrderId, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const order = await orderRepo.findById(orderId, db);
  if (!order) throw new AppError(404, 'Không tìm thấy đơn hàng.');

  if (user.role !== 'admin' && Number(order.user_id) !== Number(user.id)) {
    throw new AppError(403, 'Bạn không có quyền mua lại đơn hàng của người khác.');
  }

  const allItems = await orderRepo.findOrderItemsRaw(orderId, db);
  const singleItems = allItems.filter((it) => !it.order_combo_id);
  const orderCombos = await orderRepo.findOrderCombosRaw(orderId, db);
  const orderBoxes = await orderRepo.findOrderGiftBoxes(orderId, db);
  const boxItemsByBoxId = new Map();
  for (const b of orderBoxes) {
    const bItems = await orderRepo.findOrderGiftBoxItemsRaw(b.id, db);
    boxItemsByBoxId.set(b.id, bItems);
  }

  await orderRepo.ensureUserCart(user.id, db);

  const result = await db.withTransaction(async (tx) => {
    const cartId = await getOrCreateCartId(user.id, tx, { lockForUpdate: true });
    const reorderWarnings = [];
    let addedCount = 0;

    // 1. Restore single items
    for (const it of singleItems) {
      const prod = await orderRepo.findProductBasicById(it.product_id, tx);
      if (!prod || !Number(prod.is_active) || Number(prod.stock) < 1) {
        reorderWarnings.push(`Sản phẩm "${it.product_name}" hiện đã hết hàng hoặc ngừng kinh doanh.`);
        continue;
      }
      const liveStock = Number(prod.stock);
      const existing = await orderRepo.findCartProductItem(cartId, prod.id, tx);
      const desiredQty = (existing ? Number(existing.quantity) : 0) + Number(it.quantity || 1);
      const finalQty = Math.min(desiredQty, liveStock);
      if (finalQty < desiredQty) {
        reorderWarnings.push(`Sản phẩm "${prod.name}" chỉ còn ${liveStock} trong kho nên đã điều chỉnh số lượng.`);
      }
      if (existing) {
        await orderRepo.updateCartItemQuantity(existing.id, finalQty, tx);
      } else {
        await orderRepo.insertCartProductItem(cartId, prod.id, finalQty, tx);
      }
      addedCount += 1;
    }

    // 2. Restore combos
    for (const oc of orderCombos) {
      const combo = await orderRepo.findComboBasicById(oc.combo_id, tx);
      if (!combo || !Number(combo.is_active)) {
        reorderWarnings.push(`Combo "${oc.combo_name}" hiện đã ngừng kinh doanh.`);
        continue;
      }
      const avail = await evaluateComboAvailability(oc.combo_id, tx);
      if (!avail.available) {
        reorderWarnings.push(`Combo "${combo.name}" không còn đủ hàng (${avail.reason}).`);
        continue;
      }
      const desiredQty = Math.max(1, Number(oc.quantity || 1));
      const finalQty = Math.min(desiredQty, avail.max_qty);
      if (finalQty < desiredQty) {
        reorderWarnings.push(`Combo "${combo.name}" chỉ còn đủ ${finalQty} bộ nên đã điều chỉnh số lượng.`);
      }
      const upgradeIds = allItems.filter((it) => Number(it.order_combo_id) === Number(oc.id)).map((it) => Number(it.product_id));
      await orderRepo.insertCartComboItem(
        {
          cartId,
          comboId: oc.combo_id,
          quantity: finalQty,
          cardMessage: String(oc.card_message || '').slice(0, 100),
          upgradesJson: upgradeIds.length ? JSON.stringify(upgradeIds) : null,
        },
        tx
      );
      addedCount += 1;
    }

    // 3. Restore custom gift boxes
    for (const b of orderBoxes) {
      const bItems = boxItemsByBoxId.get(b.id) || [];
      const boxPayload = {
        box_product_id: b.box_product_id,
        items: bItems.map((x) => ({ product_id: x.product_id, quantity: Number(x.quantity || 1) })),
        card_product_id: b.card_product_id || null,
        card_message: b.card_message || '',
        wrap_product_id: b.wrap_product_id || null,
      };
      const avail = await evaluateCustomBoxAvailability(boxPayload, tx);
      if (!avail.available) {
        reorderWarnings.push(`Hộp quà "${b.box_name}" không thể đưa lại vào giỏ (${avail.reason}).`);
        continue;
      }
      const desiredQty = Math.max(1, Number(b.quantity || 1));
      const finalQty = Math.min(desiredQty, avail.max_qty);
      if (finalQty < desiredQty) {
        reorderWarnings.push(`Hộp quà "${b.box_name}" chỉ còn đủ ${finalQty} hộp nên đã điều chỉnh số lượng.`);
      }
      try {
        const priced = await validateAndPriceGiftBox(boxPayload, tx, {
          includeCost: false,
          boxQuantity: finalQty,
        });
        await orderRepo.insertCartCustomBoxItem({ cartId, quantity: finalQty, boxConfigJson: JSON.stringify(priced) }, tx);
        addedCount += 1;
      } catch (boxErr) {
        reorderWarnings.push(`Hộp quà "${b.box_name}" không thể đưa lại vào giỏ (${boxErr.message}).`);
      }
    }

    const cart = await buildLiveCartPayload(user.id, tx);
    const warnings = [...reorderWarnings, ...(cart.warnings || [])];
    return { cart, warnings, added_count: addedCount };
  });

  return {
    message:
      result.added_count > 0
        ? `Đã đưa lại ${result.added_count} mục còn hàng từ đơn ${order.order_code} vào giỏ hàng.`
        : `Không có sản phẩm nào trong đơn ${order.order_code} còn khả dụng để đưa vào giỏ.`,
    data: result,
  };
}

// UC14 & FIX-09: Order detail with SKUs on items/gift_boxes/combos, return_requests & shipping timeline (IDOR protected)
async function getOrderDetail({ rawOrderId, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const order = await orderRepo.findById(orderId, db);
  if (!order) throw new AppError(404, 'Không tìm thấy đơn hàng.');

  if (!['admin', 'staff'].includes(user.role) && Number(order.user_id) !== Number(user.id)) {
    throw new AppError(403, 'Bạn không có quyền xem đơn hàng của người khác.');
  }

  const items = await orderRepo.findOrderItemsWithSku(orderId, db);
  const boxes = await orderRepo.findOrderGiftBoxesWithSku(orderId, db);
  for (const b of boxes) {
    const bItems = await orderRepo.findOrderGiftBoxItemsWithSku(b.id, db);
    b.items = hideCosts(bItems, user.role);
  }
  const orderCombos = await orderRepo.findOrderCombosRaw(orderId, db);
  for (const oc of orderCombos) {
    let cItems = await orderRepo.findOrderComboItemsWithSku(oc.id, db);
    if (!cItems.length) {
      cItems = await orderRepo.findComboItemsWithSku(oc.combo_id, db);
    }
    oc.items = hideCosts(cItems, user.role);
    oc.upgrades = hideCosts(items.filter((it) => Number(it.order_combo_id) === Number(oc.id)), user.role);
  }
  const history = await orderRepo.findStatusHistoryWithUsers(orderId, db);
  // Who did what is for the shop's own follow-up, not for customers
  const timeline =
    user.role === 'customer' ? history.map(({ changed_by, changed_by_name, changed_by_role, ...row }) => row) : history;
  const linkedOrders = await orderRepo.findLinkedOrders(orderId, order.replacement_for_order_id, db);
  const payments = await paymentRepo.findByOrderId(orderId, db);
  const returnRequests = await orderRepo.findReturnRequestsByOrderId(orderId, db);
  const reviews = await orderRepo.findReviewsByOrderId(orderId, db);

  return {
    ...hideBank(withDeadlines(order), user.role),
    items: hideCosts(items.filter((it) => !it.order_combo_id), user.role),
    gift_boxes: hideCosts(boxes, user.role),
    combos: hideCosts(orderCombos, user.role),
    original_order: linkedOrders.find((o) => Number(o.id) === Number(order.replacement_for_order_id)) || null,
    replacement_orders: linkedOrders.filter((o) => Number(o.id) !== Number(order.replacement_for_order_id)),
    timeline,
    payments,
    return_requests:
      user.role === 'staff'
        ? returnRequests.map(({ bank_name, bank_account, bank_holder, ...safe }) => safe)
        : returnRequests,
    reviews,
  };
}

// UC14 & FIX-10: Customer/Admin cancel order (PAID order moves to PENDING_REFUND queue, keeps payment_status = PAID)
async function cancelOrder({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const reason =
    sanitizePlainText(String(body.reason || 'Khách hàng chủ động hủy đơn'), { maxLength: 255 }) ||
    'Khách hàng chủ động hủy đơn';

  let urgentAlert = null;

  const updated = await db.withTransaction(async (tx) => {
    const order = await orderRepo.lockById(orderId, tx);
    if (!order) throw new AppError(404, 'Đơn hàng không tồn tại.');
    const isAdmin = user.role === 'admin';
    if (!isAdmin && Number(order.user_id) !== Number(user.id)) {
      throw new AppError(403, 'Bạn không có quyền hủy đơn hàng này.');
    }

    const needsPendingRefund = order.payment_status === 'PAID' && Number(order.total_amount) > 0;
    let bank = { bank_name: '', bank_account: '', bank_holder: '' };
    if (!isAdmin) {
      const deadline = customerCancelDeadlineMs(order);
      if (!deadline) {
        throw new AppError(400, 'Đơn hàng đang được chuẩn bị nên bạn không thể tự hủy. Vui lòng liên hệ CSKH để được hỗ trợ.');
      }
      if (Date.now() >= deadline) {
        throw new AppError(
          400,
          `Đã quá thời hạn tự hủy đơn (${CANCEL_WINDOW_MINUTES} phút kể từ lúc đặt). Vui lòng liên hệ cửa hàng để được hỗ trợ.`
        );
      }
      // FIX-54: without an account number the shop has no way to return the money
      bank = parseBankDetails(body, { required: needsPendingRefund });
    } else {
      if (!['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(order.status)) {
        throw new AppError(400, `Không thể hủy đơn hàng đang ở trạng thái "${ORDER_STATUS_LABELS[order.status]}".`);
      }
      bank = parseBankDetails(body, { required: false });
    }

    const nextPayStatus = needsPendingRefund
      ? 'PAID'
      : order.payment_status === 'UNPAID'
        ? 'FAILED'
        : order.payment_status;
    const nextRefundStatus = needsPendingRefund ? 'PENDING_REFUND' : order.refund_status || 'NONE';
    const nextBankName = bank.bank_name || order.refund_bank_name || '';
    const nextBankAccount = bank.bank_account || order.refund_bank_account || '';
    const nextBankHolder = bank.bank_holder || order.refund_bank_holder || '';

    await orderRepo.cancelOrder(
      {
        orderId,
        status: ORDER_STATUSES.CANCELLED,
        paymentStatus: nextPayStatus,
        refundStatus: nextRefundStatus,
        bankName: nextBankName,
        bankAccount: nextBankAccount,
        bankHolder: nextBankHolder,
      },
      tx
    );

    if (needsPendingRefund) {
      await paymentRepo.markSuccessToPendingRefundByOrderId(orderId, 'CANCEL_PENDING_REFUND', tx);
      const notifTitle = `Cần hoàn tiền VNPay (hủy đơn) ${order.order_code}`;
      const notifMessage = `Đơn hàng đã thanh toán trước (${Number(order.total_amount).toLocaleString('vi-VN')}đ) vừa bị hủy (${reason}). Vui lòng đối soát và hoàn tiền cho khách.`;
      await orderRepo.insertAdminNotification(
        {
          type: 'PENDING_REFUND',
          orderId,
          orderCode: order.order_code,
          title: notifTitle,
          message: notifMessage,
          totalAmount: Number(order.total_amount),
        },
        tx
      );
      urgentAlert = {
        type: 'PENDING_REFUND',
        title: notifTitle,
        message: notifMessage,
        orderCode: order.order_code,
        amount: Number(order.total_amount),
      };
    } else if (order.payment_status === 'UNPAID') {
      // AUD-02: Also close PENDING payment record so late callbacks cannot resurrect cancelled order!
      await paymentRepo.failPendingByOrderId(orderId, 'CANCELLED', tx);
    }

    await restoreOrderStock(tx, orderId, `Hoàn kho hủy đơn ${order.order_code}`, user.id, { restoreVoucher: true });
    const cancelNote = needsPendingRefund
      ? `${reason} (Đơn đã thanh toán trước, đang chờ cửa hàng chuyển khoản hoàn tiền.)`
      : reason;
    await orderRepo.insertStatusHistory(
      { orderId, status: ORDER_STATUSES.CANCELLED, locationNote: cancelNote, changedBy: user.id },
      tx
    );
    return orderRepo.findById(orderId, tx);
  });

  if (urgentAlert) {
    sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
  }

  notifyCustomer(orderId, 'CANCELLED', { reason });
  return updated;
}

// FIX-54: the shop cancelled or could not deliver a prepaid order, so the customer still has to say where the money goes
async function updateRefundBank({ rawOrderId, body, user }) {
  const orderId = parsePositiveInt(rawOrderId, 'Mã đơn hàng');
  const bank = parseBankDetails(body, { required: true });
  const affected = await orderRepo.updateRefundBank(
    {
      orderId,
      userId: user.id,
      bankName: bank.bank_name,
      bankAccount: bank.bank_account,
      bankHolder: bank.bank_holder,
    },
    db
  );
  if (!affected) throw new AppError(400, 'Đơn này không chờ hoàn tiền.');
}

module.exports = {
  // Helper functions & constants (re-exported by order.routes.js and used by payment/return services)
  deductStockAggregated,
  restoreOrderStock,
  restoreOrderVoucher,
  getOrderProductQuantities,
  deductStock,
  newOrderCode,
  parseOrderUtcMs,
  withDeadlines,
  expireUnpaidVnpayOrders,
  expireUnpaidVnpayOrdersThrottled,
  COD_NOT_COLLECTED_STATUSES,
  COD_COLLECTED_STATUSES,
  applyVnpayPaymentToCodOrder,
  // Order use-cases
  createOrder,
  listMyOrders,
  getAdminNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  triggerExpireUnpaidVnpayOrders,
  listAdminOrders,
  updateAdminOrderStatus,
  confirmReturnReceipt,
  redeliverOrder,
  updateAdminOrderDetails,
  completeOrderRefund,
  retryOrderPayment,
  switchOrderToCod,
  reorderIntoCart,
  getOrderDetail,
  cancelOrder,
  updateRefundBank,
};
