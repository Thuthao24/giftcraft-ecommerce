const express = require('express');
const crypto = require('crypto');
const db = require('../../config/db');
const env = require('../../config/env');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { validateAndPriceGiftBox } = require('../giftbox/giftbox.routes');
const { evaluateVoucher } = require('../voucher/voucher.routes');
const { calculateShippingFee } = require('../shipping/shipping.routes');
const {
  ORDER_STATUSES,
  RESTOCK_STATUSES,
  CUSTOMER_CANCELLABLE,
  CANCEL_WINDOW_MINUTES,
  PAYMENT_EXPIRE_MINUTES,
  canTransition,
} = require('../../utils/stateMachine');
const vnpay = require('../../utils/vnpay');
const { sendNewOrderAdminAlertEmail, sendAdminUrgentAlertEmail } = require('../../utils/mailer');
const { notifyCustomer, createAdminNotification } = require('../../utils/orderNotifier');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');

const router = express.Router();

// FIX-29: packing staff can process orders; refunds and everything financial stay admin-only
const requireStaff = requireRole('admin', 'staff');
const COST_FIELDS = ['unit_cost_price', 'box_cost_price', 'card_cost_price', 'wrap_cost_price'];

function hideCosts(rows, role) {
  if (role === 'admin') return rows;
  return rows.map((row) => {
    const safe = { ...row };
    for (const field of COST_FIELDS) delete safe[field];
    return safe;
  });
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

function resolveAndValidateShippingAddress({ shipping_address, shipping_province, shipping_district, shipping_street }) {
  const hasStructured =
    shipping_province !== undefined || shipping_district !== undefined || shipping_street !== undefined;

  if (hasStructured) {
    const province = sanitizePlainText(shipping_province || '', { maxLength: 100 });
    const district = sanitizePlainText(shipping_district || '', { maxLength: 100 });
    const street = sanitizePlainText(shipping_street || '', { maxLength: 200 });
    if (province.length < 2) {
      throw new AppError(400, 'Vui lòng chọn hoặc nhập đầy đủ Tỉnh / Thành phố giao hàng.');
    }
    if (district.length < 2) {
      throw new AppError(400, 'Vui lòng chọn hoặc nhập đầy đủ Quận / Huyện / Thị xã giao hàng.');
    }
    if (street.length < 4) {
      throw new AppError(400, 'Vui lòng nhập đầy đủ địa chỉ nhà cụ thể (số nhà, tên đường, phường/xã — tối thiểu 4 ký tự).');
    }
    return {
      fullAddress: `${street}, ${district}, ${province}`,
      province,
      district,
      street,
    };
  }

  const raw = sanitizePlainText(shipping_address || '', { maxLength: 300 });
  if (!raw) {
    throw new AppError(400, 'Vui lòng nhập đầy đủ địa chỉ giao hàng gồm: Số nhà/tên đường, Quận/Huyện và Tỉnh/Thành phố.');
  }
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 3) {
    throw new AppError(
      400,
      'Địa chỉ giao hàng chưa đầy đủ. Vui lòng nhập đủ 3 phần: Địa chỉ nhà/đường, Quận/Huyện và Tỉnh/Thành phố.'
    );
  }
  const province = parts[parts.length - 1];
  const district = parts[parts.length - 2];
  const street = parts.slice(0, -2).join(', ');
  if (street.length < 3 || district.length < 2 || province.length < 2) {
    throw new AppError(
      400,
      'Địa chỉ giao hàng chưa hợp lệ. Vui lòng ghi rõ số nhà/tên đường, tên Quận/Huyện và tên Tỉnh/Thành phố.'
    );
  }
  return { fullAddress: `${street}, ${district}, ${province}`, province, district, street };
}

function normalizeHubFromProvince(province, fallbackHub) {
  const clean = String(province || '').trim().toLowerCase();
  if (!clean) return String(fallbackHub || 'Ho Chi Minh').trim();
  if (clean.includes('hồ chí minh') || clean === 'ho chi minh' || clean === 'tp.hcm' || clean === 'hcm') {
    return 'Ho Chi Minh';
  }
  return String(province).trim();
}

async function deductStock(tx, productId, qty, reason, orderId, actorId) {
  const [res] = await tx.query(
    'UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?',
    [qty, productId, qty]
  );
  if (!res.affectedRows) {
    const [p] = await tx.query('SELECT name, stock, is_active FROM products WHERE id = ?', [productId]);
    const label = p.length ? p[0].name : `ID ${productId}`;
    throw new AppError(409, `Sản phẩm "${label}" đã hết hàng hoặc không đủ tồn kho.`);
  }
  await tx.query(
    'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
    [productId, -qty, reason, orderId, actorId]
  );

  // FIX-25: alert once, at the moment this deduction crosses the product's own threshold
  const [after] = await tx.query('SELECT name, stock, low_stock_threshold FROM products WHERE id = ?', [productId]);
  const left = Number(after[0].stock);
  const threshold = Number(after[0].low_stock_threshold ?? 5);
  if (left <= threshold && left + qty > threshold) {
    await createAdminNotification(tx, {
      type: 'LOW_STOCK',
      title: `Sắp hết hàng: ${after[0].name}`,
      message: `"${after[0].name}" chỉ còn ${left} (ngưỡng cảnh báo ${threshold}). Vui lòng nhập thêm hàng.`,
    });
  }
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

  const [singleItems] = await tx.query('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const it of singleItems) addQty(it.product_id, it.quantity);

  const [boxes] = await tx.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
  for (const b of boxes) {
    const boxQty = Number(b.quantity || 1);
    if (b.box_product_id) addQty(b.box_product_id, boxQty);
    if (b.card_product_id) addQty(b.card_product_id, boxQty);
    if (b.wrap_product_id) addQty(b.wrap_product_id, boxQty);
    const [boxItems] = await tx.query('SELECT product_id, quantity FROM order_gift_box_items WHERE order_gift_box_id = ?', [b.id]);
    for (const bi of boxItems) addQty(bi.product_id, Number(bi.quantity) * boxQty);
  }

  const [orderCombos] = await tx.query('SELECT id, combo_id, quantity FROM order_combos WHERE order_id = ?', [orderId]);
  for (const oc of orderCombos) {
    let [cItems] = await tx.query('SELECT product_id, quantity FROM order_combo_items WHERE order_combo_id = ?', [oc.id]);
    if (!cItems.length) {
      [cItems] = await tx.query('SELECT product_id, quantity FROM combo_items WHERE combo_id = ?', [oc.combo_id]);
    }
    for (const ci of cItems) addQty(ci.product_id, Number(ci.quantity) * Number(oc.quantity));
  }

  return qtyByProduct;
}

// AUD-09 + FIX-22: give the voucher use back WITHOUT overriding an Admin manual lock (is_manually_locked = 1).
// Callers run this exactly once per order, on its terminal transition.
async function restoreOrderVoucher(tx, order) {
  if (!order.voucher_id) return;
  const [vRows] = await tx.query('SELECT * FROM vouchers WHERE id = ? FOR UPDATE', [order.voucher_id]);
  const [uvRows] = await tx.query(
    'SELECT id, used_count FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
    [order.user_id, order.voucher_id]
  );
  let wasInWallet = 0;
  if (uvRows.length && Number(uvRows[0].used_count) > 0) {
    wasInWallet = 1;
    await tx.query(
      `UPDATE user_vouchers
       SET status = 'SAVED',
           used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
           used_at = CASE WHEN used_count <= 1 THEN NULL ELSE used_at END,
           used_order_id = CASE WHEN used_order_id = ? THEN NULL ELSE used_order_id END
       WHERE id = ?`,
      [order.id, uvRows[0].id]
    );
  }
  if (vRows.length) {
    const v = vRows[0];
    const notExpired = new Date() <= new Date(v.end_at);
    const shouldReactivate = !Number(v.is_manually_locked) && notExpired ? 1 : Number(v.is_active);
    await tx.query(
      `UPDATE vouchers
       SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
           claimed_count = CASE WHEN ? = 0 AND distribution_type = 'CLAIMABLE' AND claimed_count > 0 THEN claimed_count - 1 ELSE claimed_count END,
           is_active = ?
       WHERE id = ?`,
      [wasInWallet, shouldReactivate, v.id]
    );
  }
}

async function restoreOrderStock(tx, orderId, reason, actorId, { restoreVoucher = true } = {}) {
  const [orderRows] = await tx.query('SELECT id, user_id, stock_restored, voucher_id FROM orders WHERE id = ? FOR UPDATE', [orderId]);
  if (!orderRows.length || Number(orderRows[0].stock_restored) === 1) {
    return false;
  }

  // Restore single order_items
  const [singleItems] = await tx.query('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const it of singleItems) {
    await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [it.quantity, it.product_id]);
    await tx.query(
      'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
      [it.product_id, it.quantity, reason, orderId, actorId]
    );
  }

  // Restore gift box components (box + card + wrap + inner items)
  const [boxes] = await tx.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
  for (const b of boxes) {
    const boxQty = Number(b.quantity || 1);
    const componentIds = [b.box_product_id, b.card_product_id, b.wrap_product_id].filter(Boolean);
    for (const pid of componentIds) {
      await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [boxQty, pid]);
      await tx.query(
        'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
        [pid, boxQty, reason, orderId, actorId]
      );
    }
    const [boxItems] = await tx.query('SELECT product_id, quantity FROM order_gift_box_items WHERE order_gift_box_id = ?', [b.id]);
    for (const bi of boxItems) {
      const restoreQty = Number(bi.quantity) * boxQty;
      await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [restoreQty, bi.product_id]);
      await tx.query(
        'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
        [bi.product_id, restoreQty, reason, orderId, actorId]
      );
    }
  }

  // AUD-07: Restore curated combo components from IMMUTABLE snapshot order_combo_items (fallback to combo_items only for legacy rows)
  const [orderCombos] = await tx.query('SELECT id, combo_id, quantity FROM order_combos WHERE order_id = ?', [orderId]);
  for (const oc of orderCombos) {
    let [cItems] = await tx.query('SELECT product_id, quantity FROM order_combo_items WHERE order_combo_id = ?', [oc.id]);
    if (!cItems.length) {
      [cItems] = await tx.query('SELECT product_id, quantity FROM combo_items WHERE combo_id = ?', [oc.combo_id]);
    }
    for (const ci of cItems) {
      const restoreQty = Number(ci.quantity) * Number(oc.quantity);
      await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [restoreQty, ci.product_id]);
      await tx.query(
        'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
        [ci.product_id, restoreQty, reason, orderId, actorId]
      );
    }
  }

  if (restoreVoucher) {
    await restoreOrderVoucher(tx, orderRows[0]);
  }

  await tx.query('UPDATE orders SET stock_restored = 1 WHERE id = ?', [orderId]);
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

// Auto-expire unpaid VNPay orders older than PAYMENT_EXPIRE_MINUTES (15 min) and release locked stock/voucher
async function expireUnpaidVnpayOrders(expireMinutes = PAYMENT_EXPIRE_MINUTES) {
  const [candidates] = await db.query(
    "SELECT id, order_code, created_at FROM orders WHERE status = 'PENDING_PAYMENT' AND payment_status = 'UNPAID'"
  );
  const cutoffMs = Date.now() - expireMinutes * 60 * 1000;
  let expiredCount = 0;

  for (const row of candidates) {
    const createdMs = parseOrderUtcMs(row.created_at);
    if (createdMs <= cutoffMs) {
      await db.withTransaction(async (tx) => {
        const [locked] = await tx.query(
          "SELECT id, order_code, status FROM orders WHERE id = ? AND status = 'PENDING_PAYMENT' FOR UPDATE",
          [row.id]
        );
        if (!locked.length) return;
        await tx.query("UPDATE orders SET status = 'PAYMENT_FAILED', payment_status = 'FAILED' WHERE id = ?", [row.id]);
        await tx.query("UPDATE payments SET status = 'FAILED', response_code = 'TIMEOUT' WHERE order_id = ? AND status = 'PENDING'", [row.id]);
        await restoreOrderStock(tx, row.id, `Tự động hoàn kho do quá hạn thanh toán VNPay (${expireMinutes} phút)`, null, {
          restoreVoucher: true,
        });
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
          [row.id, ORDER_STATUSES.PAYMENT_FAILED, `Đơn hàng tự động hủy do quá hạn thanh toán VNPay ${expireMinutes} phút. Đã hoàn kho & hoàn voucher.`]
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

function isDuplicateIdempotencyError(err) {
  const msg = String(err && err.message ? err.message : '');
  return (
    (err && err.code === 'ER_DUP_ENTRY' && msg.includes('uq_orders_user_idem')) ||
    msg.includes('UNIQUE constraint failed: orders.user_id, orders.idempotency_key')
  );
}

// UC12 & UC13: Create order with atomic transaction, backend-only pricing & immutable snapshots
router.post('/', requireAuth, async (req, res, next) => {
  try {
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
    } = req.body;

    const idempotencyKey = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']).slice(0, 80) : null;

    const cleanRecipientName = sanitizePlainText(recipient_name || '', {
      rejectHtml: true,
      fieldLabel: 'Tên người nhận',
      maxLength: 120,
    });
    if (!cleanRecipientName || !String(recipient_phone || '').trim()) {
      throw new AppError(400, 'Vui lòng nhập đầy đủ tên người nhận và số điện thoại.');
    }
    const cleanPhone = String(recipient_phone).trim().replace(/[\s.-]/g, '');
    if (!/^\+?\d{9,15}$/.test(cleanPhone) || (cleanPhone.startsWith('0') && (cleanPhone.length < 10 || cleanPhone.length > 11))) {
      throw new AppError(400, 'Số điện thoại người nhận không hợp lệ.');
    }
    const cleanSenderName = sanitizePlainText(sender_name || '', { maxLength: 120 });
    const cleanSenderPhone = String(sender_phone || '').trim().replace(/[\s.-]/g, '').slice(0, 25);
    const cleanDeliveryNote = sanitizePlainText(delivery_note || '', { maxLength: 300 });

    const resolvedAddress = resolveAndValidateShippingAddress({
      shipping_address,
      shipping_province,
      shipping_district,
      shipping_street,
    });
    const effectiveDeliveryHub = shipping_province
      ? normalizeHubFromProvince(resolvedAddress.province, delivery_hub)
      : String(delivery_hub || 'Ho Chi Minh').trim();
    if (!['COD', 'VNPAY'].includes(payment_method)) {
      throw new AppError(400, 'Phương thức thanh toán chỉ hỗ trợ COD hoặc VNPAY.');
    }
    if (hide_price && payment_method === 'COD') {
      throw new AppError(
        400,
        'Đơn gửi tặng trực tiếp (ẩn giá trên phiếu giao hàng) không hỗ trợ COD. Vui lòng thanh toán trước qua VNPay.'
      );
    }
    if (delivery_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(delivery_date))) {
        throw new AppError(400, 'Định dạng ngày giao hàng không hợp lệ (YYYY-MM-DD).');
      }
      const { todayVn } = getVietnamNowParts();
      if (String(delivery_date) < todayVn) {
        throw new AppError(400, 'Ngày giao hàng không được nằm trong quá khứ.');
      }
    }
    if (
      (!Array.isArray(items) || !items.length) &&
      (!Array.isArray(custom_boxes) || !custom_boxes.length) &&
      (!Array.isArray(combos) || !combos.length)
    ) {
      throw new AppError(400, 'Đơn hàng phải có ít nhất 1 sản phẩm, combo hoặc hộp quà.');
    }

    // Fast-path idempotency check
    if (idempotencyKey) {
      const [existing] = await db.query(
        'SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?',
        [req.user.id, idempotencyKey]
      );
      if (existing.length) {
        return res.status(200).json({
          success: true,
          message: 'Yêu cầu đã được xử lý trước đó (idempotent).',
          data: { order: existing[0], idempotent_replay: true },
        });
      }
    }

    let result;
    try {
      result = await db.withTransaction(async (tx) => {
        // 1. Resolve & price all single items strictly from DB (ignore any client price!)
        let subtotal = 0;
        const resolvedSingles = [];
        for (const it of items) {
          const qty = Number(it.quantity || 1);
          if (!Number.isInteger(qty) || qty < 1) throw new AppError(400, 'Số lượng sản phẩm không hợp lệ.');
          const [pRows] = await tx.query('SELECT * FROM products WHERE id = ? AND is_active = 1 FOR UPDATE', [Number(it.product_id)]);
          if (!pRows.length) throw new AppError(404, `Sản phẩm ID ${it.product_id} không tồn tại hoặc đã ngừng bán.`);
          const p = pRows[0];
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
          const [cRows] = await tx.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [Number(c.combo_id)]);
          if (!cRows.length) throw new AppError(404, `Combo ID ${c.combo_id} không tồn tại hoặc đã ngừng bán.`);
          const combo = cRows[0];
          const [cItems] = await tx.query(
            `SELECT ci.product_id, ci.quantity, p.name AS product_name, p.price AS unit_price, p.cost_price AS unit_cost_price
             FROM combo_items ci JOIN products p ON ci.product_id = p.id
             WHERE ci.combo_id = ?`,
            [combo.id]
          );
          if (!cItems.length) throw new AppError(400, `Combo "${combo.name}" không có sản phẩm thành phần hợp lệ.`);
          const lineTotal = Number(combo.price) * cQty;
          subtotal += lineTotal;
          resolvedCombos.push({ combo, items: cItems, quantity: cQty, card_message: cMsg, lineTotal });
        }

        // 3. Evaluate voucher atomically (AUD-03: is_active evaluated BEFORE used_count increment for MySQL left-to-right safety!)
        let voucherId = null;
        let appliedVoucherCode = null;
        let discountAmount = 0;
        let usedClaimedVoucher = false;
        let voucherPerUserLimit = 1;
        if (voucher_code && String(voucher_code).trim()) {
          const vRes = await evaluateVoucher({ code: voucher_code, subtotal, userId: req.user.id }, tx);
          voucherId = vRes.voucher.id;
          appliedVoucherCode = vRes.voucher.code;
          discountAmount = vRes.discount_amount;
          usedClaimedVoucher = Boolean(vRes.user_voucher);
          voucherPerUserLimit = Number(vRes.voucher.per_user_limit || 1);

          const [vUpd] = await tx.query(
            `UPDATE vouchers
             SET is_active = CASE WHEN used_count + 1 >= usage_limit THEN 0 ELSE is_active END,
                 claimed_count = CASE WHEN distribution_type = 'CLAIMABLE' AND ? = 0 AND claimed_count < usage_limit THEN claimed_count + 1 ELSE claimed_count END,
                 used_count = used_count + 1
             WHERE id = ? AND is_active = 1 AND is_manually_locked = 0 AND used_count < usage_limit`,
            [usedClaimedVoucher ? 1 : 0, voucherId]
          );
          if (!vUpd.affectedRows) {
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

        const shippingFee = shipRes.shipping_fee;
        const shippingSubsidy = Number(shipRes.shipping_subsidy || 0);
        const totalAmount = Math.max(0, netAfterDiscount + shippingFee);
        const normalizedTimeSlot =
          shipRes.zone === 'outer_province' ? 'Giờ hành chính (theo ĐVVC)' : delivery_time_slot || null;

        // 5. Insert order (FIX-06: 0đ VNPay order enters PENDING_CONFIRMATION for shop review before packing)
        const orderCode = `GC${Date.now().toString().slice(-8)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const isZeroAmountVnpay = payment_method === 'VNPAY' && totalAmount === 0;
        const initialStatus =
          payment_method === 'VNPAY'
            ? isZeroAmountVnpay
              ? ORDER_STATUSES.PENDING_CONFIRMATION
              : ORDER_STATUSES.PENDING_PAYMENT
            : ORDER_STATUSES.PENDING_CONFIRMATION;
        const initialPayStatus = isZeroAmountVnpay ? 'PAID' : 'UNPAID';

        const [oRes] = await tx.query(
          `INSERT INTO orders (
            order_code, user_id, idempotency_key, status, payment_method, payment_status,
            voucher_id, voucher_code, shipping_method_id, shipping_method_name,
            subtotal, discount_amount, shipping_fee, shipping_subsidy, total_amount,
            recipient_name, recipient_phone, shipping_address, hide_price,
            delivery_hub, delivery_date, delivery_time_slot,
            is_gift_for_other, sender_name, sender_phone, delivery_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderCode,
            req.user.id,
            idempotencyKey,
            initialStatus,
            payment_method,
            initialPayStatus,
            voucherId,
            appliedVoucherCode,
            shipRes.method ? shipRes.method.id : null,
            shipRes.method ? shipRes.method.name : 'Tiêu chuẩn',
            subtotal,
            discountAmount,
            shippingFee,
            shippingSubsidy,
            totalAmount,
            cleanRecipientName,
            cleanPhone,
            resolvedAddress.fullAddress,
            hide_price ? 1 : 0,
            effectiveDeliveryHub,
            delivery_date || null,
            normalizedTimeSlot,
            is_gift_for_other ? 1 : 0,
            cleanSenderName,
            cleanSenderPhone,
            cleanDeliveryNote,
          ]
        );
        const orderId = oRes.insertId;

        // AUD-09: Update wallet voucher usage count & flip USED only when reaching per_user_limit (MySQL left-to-right safe!)
        if (voucherId && usedClaimedVoucher) {
          await tx.query(
            `UPDATE user_vouchers
             SET status = CASE WHEN used_count + 1 >= ? THEN 'USED' ELSE 'SAVED' END,
                 used_count = used_count + 1,
                 used_order_id = ?,
                 used_at = NOW()
             WHERE user_id = ? AND voucher_id = ?`,
            [voucherPerUserLimit, orderId, req.user.id, voucherId]
          );
        }

        // 6. Deduct stock atomically & store immutable cost_price snapshots
        for (const s of resolvedSingles) {
          await deductStock(tx, s.product.id, s.quantity, `Đặt đơn ${orderCode}`, orderId, req.user.id);
          await tx.query(
            'INSERT INTO order_items (order_id, product_id, product_name, unit_price, unit_cost_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [orderId, s.product.id, s.product.name, Number(s.product.price), Number(s.product.cost_price || 0), s.quantity, s.lineTotal]
          );
        }

        for (const b of resolvedBoxes) {
          const p = b.priced;
          const boxQty = b.quantity;
          await deductStock(tx, p.box.id, boxQty, `Đặt hộp quà đơn ${orderCode}`, orderId, req.user.id);
          if (p.card) await deductStock(tx, p.card.id, boxQty, `Thiệp đơn ${orderCode}`, orderId, req.user.id);
          if (p.wrap) await deductStock(tx, p.wrap.id, boxQty, `Gói quà đơn ${orderCode}`, orderId, req.user.id);

          const [ogbRes] = await tx.query(
            `INSERT INTO order_gift_boxes (
              order_id, box_product_id, box_name, box_price, box_cost_price,
              card_product_id, card_name, card_fee, card_cost_price, card_message,
              wrap_product_id, wrap_name, wrap_fee, wrap_cost_price, quantity, total_box_price
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orderId,
              p.box.id,
              p.box.name,
              p.box.price,
              Number(p.box.cost_price || 0),
              p.card ? p.card.id : null,
              p.card ? p.card.name : null,
              p.card_fee,
              p.card ? Number(p.card.cost_price || 0) : 0,
              p.card_message,
              p.wrap ? p.wrap.id : null,
              p.wrap ? p.wrap.name : null,
              p.wrap_fee,
              p.wrap ? Number(p.wrap.cost_price || 0) : 0,
              boxQty,
              p.total_box_price,
            ]
          );

          for (const it of p.items) {
            await deductStock(tx, it.product_id, it.quantity * boxQty, `Thành phần hộp quà đơn ${orderCode}`, orderId, req.user.id);
            await tx.query(
              'INSERT INTO order_gift_box_items (order_gift_box_id, product_id, product_name, unit_price, unit_cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?)',
              [ogbRes.insertId, it.product_id, it.name, it.price, Number(it.cost_price || 0), it.quantity]
            );
          }
        }

        for (const rc of resolvedCombos) {
          const [ocRes] = await tx.query(
            'INSERT INTO order_combos (order_id, combo_id, combo_name, unit_price, quantity, card_message, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [orderId, rc.combo.id, rc.combo.name, Number(rc.combo.price), rc.quantity, rc.card_message, rc.lineTotal]
          );
          for (const ci of rc.items) {
            await deductStock(tx, ci.product_id, Number(ci.quantity) * rc.quantity, `Thành phần combo ${rc.combo.code} đơn ${orderCode}`, orderId, req.user.id);
            await tx.query(
              'INSERT INTO order_combo_items (order_combo_id, product_id, product_name, unit_price, unit_cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?)',
              [ocRes.insertId, ci.product_id, ci.product_name, Number(ci.unit_price), Number(ci.unit_cost_price || 0), Number(ci.quantity)]
            );
          }
        }

        // 7. Create tracking log & payment record
        const initNote = isZeroAmountVnpay
          ? 'Đơn hàng 0đ (sau ưu đãi voucher) đã ghi nhận thanh toán — chờ cửa hàng duyệt và kiểm tra trước khi đóng gói.'
          : 'Đơn hàng đã được khởi tạo trên hệ thống GiftCraft';
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
          [orderId, initialStatus, initNote, req.user.id]
        );

        const txnRef = `VNP${orderCode}`;
        await tx.query(
          'INSERT INTO payments (order_id, txn_ref, provider, amount, status, response_code) VALUES (?, ?, ?, ?, ?, ?)',
          [orderId, txnRef, payment_method, totalAmount, isZeroAmountVnpay ? 'SUCCESS' : 'PENDING', isZeroAmountVnpay ? '00_ZERO' : null]
        );

        // 8. Clear user's DB cart if requested
        if (req.body.clear_cart !== false) {
          const [cRows] = await tx.query('SELECT id FROM carts WHERE user_id = ?', [req.user.id]);
          if (cRows.length && Array.isArray(cart_item_ids)) {
            // FIX-27: partial checkout only removes the lines that were actually ordered
            const ids = cart_item_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
            if (ids.length) {
              await tx.query(
                `DELETE FROM cart_items WHERE cart_id = ? AND id IN (${ids.map(() => '?').join(', ')})`,
                [cRows[0].id, ...ids]
              );
            }
          } else if (cRows.length) {
            await tx.query('DELETE FROM cart_items WHERE cart_id = ?', [cRows[0].id]);
          }
        }

        // 8b. FIX-21: remember this address (max 3 per customer, skips duplicates)
        if (save_address) {
          const [saved] = await tx.query('SELECT province, district, street FROM user_addresses WHERE user_id = ?', [req.user.id]);
          const duplicate = saved.some(
            (s) => s.province === resolvedAddress.province && s.district === resolvedAddress.district && s.street === resolvedAddress.street
          );
          if (!duplicate && saved.length < 3) {
            await tx.query(
              `INSERT INTO user_addresses (user_id, label, recipient_name, recipient_phone, province, district, street, is_default)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                req.user.id,
                is_gift_for_other ? `Tặng ${cleanRecipientName}`.slice(0, 60) : 'Địa chỉ của tôi',
                cleanRecipientName,
                cleanPhone,
                resolvedAddress.province,
                resolvedAddress.district,
                resolvedAddress.street,
                saved.length ? 0 : 1,
              ]
            );
          }
        }

        // 9. Create persistent Admin Notification for new order
        const notifTitle = `Đơn hàng mới ${orderCode}`;
        const notifMessage = `${cleanRecipientName} vừa đặt đơn (${payment_method}) trị giá ${totalAmount.toLocaleString('vi-VN')}đ giao tới ${resolvedAddress.province}.`;
        await tx.query(
          `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
           VALUES ('NEW_ORDER', ?, ?, ?, ?, ?, 0)`,
          [orderId, orderCode, notifTitle, notifMessage, totalAmount]
        );

        const [orderRows] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
        const paymentUrl =
          payment_method === 'VNPAY' && !isZeroAmountVnpay
            ? vnpay.buildPaymentUrl({
                txnRef,
                amount: totalAmount,
                orderInfo: `Thanh toan don hang ${orderCode}`,
                ipAddr: req.headers['x-forwarded-for'] || req.ip || '127.0.0.1',
                frontendOrigin: req.headers.origin || '',
              })
            : null;

        return {
          order: orderRows[0],
          txn_ref: txnRef,
          payment_url: paymentUrl,
          vnpay_mode: vnpay.isDemoSandboxMode() ? 'demo_sandbox' : 'vnpay_sandbox_live',
        };
      });
    } catch (txErr) {
      // AUD-13: Handle concurrent duplicate Idempotency-Key gracefully instead of HTTP 500
      if (idempotencyKey && isDuplicateIdempotencyError(txErr)) {
        const [existing] = await db.query(
          'SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?',
          [req.user.id, idempotencyKey]
        );
        if (existing.length) {
          return res.status(200).json({
            success: true,
            message: 'Yêu cầu đã được xử lý trước đó (idempotent).',
            data: { order: existing[0], idempotent_replay: true },
          });
        }
      }
      throw txErr;
    }

    // Best-effort async Gmail alert to Admin (never slows down or breaks checkout)
    sendNewOrderAdminAlertEmail({
      order: result.order,
      customerName: req.user.full_name,
    }).catch(() => {});
    // VNPay orders are emailed once the payment succeeds (see handleVnpayCallback)
    if (result.order.status === ORDER_STATUSES.PENDING_CONFIRMATION) notifyCustomer(result.order.id, 'CREATED');

    res.status(201).json({
      success: true,
      message: 'Đặt hàng thành công.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

// UC13: VNPay Sandbox Return / IPN Callback (AUD-02 + FIX-10: Late callback goes to PENDING_REFUND queue!)
async function handleVnpayCallback(req, res, next) {
  try {
    const query = req.query;
    const isValidSig = vnpay.verifyReturnParams(query);
    if (!isValidSig) {
      throw new AppError(400, 'Chữ ký bảo mật VNPay không hợp lệ.');
    }

    const txnRef = String(query.vnp_TxnRef || '');
    const responseCode = String(query.vnp_ResponseCode || '');
    const providerTxnNo = String(query.vnp_TransactionNo || '');
    const vnpAmountRaw = Number(query.vnp_Amount);

    let urgentAlert = null;

    const outcome = await db.withTransaction(async (tx) => {
      const [payRows] = await tx.query('SELECT * FROM payments WHERE txn_ref = ? FOR UPDATE', [txnRef]);
      if (!payRows.length) throw new AppError(404, 'Không tìm thấy giao dịch thanh toán.');
      const pay = payRows[0];

      // AUD-02: Mandatory VNPay amount verification (vnp_Amount is amount * 100)
      const expectedVnpAmount = Math.round(Number(pay.amount) * 100);
      if (!Number.isFinite(vnpAmountRaw) || vnpAmountRaw !== expectedVnpAmount) {
        throw new AppError(400, 'Số tiền thanh toán VNPay (vnp_Amount) không khớp với giá trị đơn hàng.');
      }

      const [ordRows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [pay.order_id]);
      if (!ordRows.length) throw new AppError(404, 'Không tìm thấy đơn hàng tương ứng.');
      const order = ordRows[0];

      // Idempotency: already succeeded, pending refund, or refunded
      if (pay.status === 'SUCCESS' || pay.status === 'REFUNDED' || pay.status === 'PENDING_REFUND') {
        return { already_processed: true, payment_status: pay.status, order };
      }

      // AUD-02 & FIX-10: Guard against Zombie Paid Order — move late payment to PENDING_REFUND queue (NEVER fake REFUNDED!)
      if (order.status !== ORDER_STATUSES.PENDING_PAYMENT) {
        if (responseCode === '00') {
          await tx.query(
            "UPDATE orders SET payment_status = 'PAID', refund_status = 'PENDING_REFUND' WHERE id = ?",
            [pay.order_id]
          );
          await tx.query(
            "UPDATE payments SET status = 'PENDING_REFUND', provider_txn_no = ?, response_code = '00_LATE_PENDING_REFUND', raw_payload = ? WHERE id = ?",
            [providerTxnNo, JSON.stringify(query), pay.id]
          );
          const notifTitle = `Cần hoàn tiền VNPay (trả muộn) ${order.order_code}`;
          const notifMessage = `VNPay báo thu tiền muộn (Mã GD: ${providerTxnNo || txnRef}, ${Number(pay.amount).toLocaleString('vi-VN')}đ) sau khi đơn đã ở trạng thái ${order.status}. Vui lòng đối soát và hoàn tiền cho khách.`;
          await tx.query(
            `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
             VALUES ('PENDING_REFUND', ?, ?, ?, ?, ?, 0)`,
            [pay.order_id, order.order_code, notifTitle, notifMessage, Number(pay.amount)]
          );
          await tx.query(
            'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
            [
              pay.order_id,
              order.status,
              `Cảnh báo đối soát: VNPay báo thành công muộn (Mã GD: ${providerTxnNo || txnRef}) sau khi đơn đã ở trạng thái ${order.status}. Không hồi sinh đơn để bảo vệ tồn kho — đã chuyển sang hàng chờ hoàn tiền (PENDING_REFUND).`,
            ]
          );
          urgentAlert = {
            type: 'PENDING_REFUND',
            title: notifTitle,
            message: notifMessage,
            orderCode: order.order_code,
            amount: Number(pay.amount),
          };
          const [refreshed] = await tx.query('SELECT * FROM orders WHERE id = ?', [pay.order_id]);
          return {
            already_processed: false,
            late_payment_needs_refund: true,
            payment_status: 'PENDING_REFUND',
            refund_status: 'PENDING_REFUND',
            order: refreshed[0],
          };
        }
        return { already_processed: true, payment_status: pay.status, order };
      }

      if (pay.status === 'FAILED') {
        return { already_processed: true, payment_status: pay.status, order };
      }

      if (responseCode === '00') {
        await tx.query(
          "UPDATE payments SET status = 'SUCCESS', provider_txn_no = ?, response_code = ?, raw_payload = ? WHERE id = ?",
          [providerTxnNo, responseCode, JSON.stringify(query), pay.id]
        );
        await tx.query(
          "UPDATE orders SET payment_status = 'PAID', status = ? WHERE id = ?",
          [ORDER_STATUSES.CONFIRMED, pay.order_id]
        );
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
          [pay.order_id, ORDER_STATUSES.CONFIRMED, `Thanh toán VNPay thành công (Mã GD: ${providerTxnNo || txnRef})`]
        );
      } else {
        await tx.query(
          "UPDATE payments SET status = 'FAILED', provider_txn_no = ?, response_code = ?, raw_payload = ? WHERE id = ?",
          [providerTxnNo, responseCode, JSON.stringify(query), pay.id]
        );
        await tx.query(
          "UPDATE orders SET payment_status = 'FAILED', status = ? WHERE id = ?",
          [ORDER_STATUSES.PAYMENT_FAILED, pay.order_id]
        );
        await restoreOrderStock(tx, pay.order_id, `Hoàn kho do thanh toán VNPay thất bại/hủy (${responseCode})`, null);
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
          [pay.order_id, ORDER_STATUSES.PAYMENT_FAILED, `Thanh toán VNPay thất bại hoặc bị hủy (mã ${responseCode}). Đã tự động hoàn kho.`]
        );
      }

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [pay.order_id]);
      return { already_processed: false, payment_status: responseCode === '00' ? 'SUCCESS' : 'FAILED', order: ord[0] };
    });

    if (urgentAlert) {
      sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
    }
    if (!outcome.already_processed && outcome.payment_status === 'SUCCESS') notifyCustomer(outcome.order.id, 'CREATED');

    res.json({ success: true, data: outcome });
  } catch (err) {
    next(err);
  }
}

router.get('/vnpay/return', handleVnpayCallback);
router.get('/vnpay/ipn', handleVnpayCallback);

// Public VNPay gateway mode status (zero secrets exposed)
router.get('/vnpay/mode', (req, res) => {
  const demoMode = vnpay.isDemoSandboxMode();
  res.json({
    success: true,
    data: {
      mode: demoMode ? 'demo_sandbox' : 'vnpay_sandbox_live',
      is_demo_sandbox: demoMode,
    },
  });
});

// FIX-03: Authoritative server-side VNPay payment session & countdown computed from orders.created_at + 15 min
router.get('/vnpay/session/:txnRef', async (req, res, next) => {
  try {
    await expireUnpaidVnpayOrders();
    const txnRef = String(req.params.txnRef || '').trim();
    if (!txnRef) {
      throw new AppError(400, 'Thiếu mã giao dịch VNPay (txnRef).');
    }
    const [rows] = await db.query(
      `SELECT p.txn_ref, p.amount, p.status AS payment_record_status,
              o.id AS order_id, o.order_code, o.status AS order_status, o.payment_status, o.created_at
       FROM payments p
       JOIN orders o ON p.order_id = o.id
       WHERE p.txn_ref = ? AND p.provider = 'VNPAY'`,
      [txnRef]
    );
    if (!rows.length) {
      throw new AppError(404, 'Không tìm thấy phiên thanh toán VNPay tương ứng.');
    }
    const row = rows[0];
    const createdMs = parseOrderUtcMs(row.created_at);
    const expiresMs = createdMs + PAYMENT_EXPIRE_MINUTES * 60 * 1000;
    const rawRemaining = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
    const isPendingUnpaid = row.order_status === ORDER_STATUSES.PENDING_PAYMENT && row.payment_status === 'UNPAID';
    const remainingSeconds = isPendingUnpaid ? rawRemaining : 0;
    const isExpired = !isPendingUnpaid || rawRemaining <= 0;

    res.json({
      success: true,
      data: {
        txn_ref: row.txn_ref,
        order_id: row.order_id,
        order_code: row.order_code,
        amount: Number(row.amount),
        order_status: row.order_status,
        payment_status: row.payment_status,
        created_at: new Date(createdMs).toISOString(),
        expires_at: new Date(expiresMs).toISOString(),
        remaining_seconds: remainingSeconds,
        is_expired: isExpired,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Demo VNPay Sandbox server-side callback signer (FIX-03: expires overdue orders first & blocks expired/non-PENDING_PAYMENT)
router.post('/vnpay/sandbox-complete', async (req, res, next) => {
  try {
    if (!vnpay.isDemoSandboxMode()) {
      throw new AppError(
        403,
        'Cổng mô phỏng VNPay nội bộ đã tắt vì hệ thống đang kết nối cổng VNPay Sandbox chính thức.'
      );
    }

    await expireUnpaidVnpayOrders();

    const txnRef = String(req.body?.vnp_TxnRef || '').trim();
    const bankCode = String(req.body?.vnp_BankCode || 'NCB').trim().toUpperCase();
    const responseCode = String(req.body?.vnp_ResponseCode || '24').trim();

    if (!txnRef) {
      throw new AppError(400, 'Thiếu mã giao dịch VNPay (vnp_TxnRef).');
    }
    if (!['00', '24', '51'].includes(responseCode)) {
      throw new AppError(400, 'Mã kết quả mô phỏng VNPay không hợp lệ.');
    }

    const [payRows] = await db.query(
      `SELECT p.*, o.order_code, o.status AS order_status, o.payment_status, o.created_at AS order_created_at
       FROM payments p JOIN orders o ON p.order_id = o.id
       WHERE p.txn_ref = ? AND p.provider = 'VNPAY'`,
      [txnRef]
    );
    if (!payRows.length) {
      throw new AppError(404, 'Không tìm thấy giao dịch VNPay tương ứng.');
    }
    const pay = payRows[0];

    const createdMs = parseOrderUtcMs(pay.order_created_at);
    const isExpired = Date.now() >= createdMs + PAYMENT_EXPIRE_MINUTES * 60 * 1000;
    if (isExpired || pay.order_status !== ORDER_STATUSES.PENDING_PAYMENT) {
      throw new AppError(
        400,
        'Phiên thanh toán VNPay đã hết hạn (quá 15 phút) hoặc đơn hàng không còn ở trạng thái chờ thanh toán.'
      );
    }

    const signedQuery = vnpay.buildSignedReturnQuery({
      txnRef: pay.txn_ref,
      amount: Number(pay.amount),
      orderInfo: `Thanh toan don hang ${pay.order_code}`,
      bankCode,
      responseCode,
    });

    res.json({
      success: true,
      data: {
        return_url: `/payment-result?${signedQuery}`,
        response_code: responseCode,
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC14: List current customer's orders (lazily expires overdue unpaid VNPay orders first)
router.get('/my', requireAuth, async (req, res, next) => {
  try {
    await expireUnpaidVnpayOrders();
    const [orders] = await db.query(
      'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC',
      [req.user.id]
    );
    res.json({ success: true, data: orders });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: list latest notifications, unread count & unread counts by type
router.get('/admin/notifications', requireAuth, requireStaff, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 25), 1), 100);
    const [countRows] = await db.query('SELECT COUNT(*) AS unread_count FROM admin_notifications WHERE is_read = 0');
    const [typeRows] = await db.query(
      'SELECT type, COUNT(*) AS cnt FROM admin_notifications WHERE is_read = 0 GROUP BY type'
    );
    const countsByType = {};
    for (const tr of typeRows) {
      countsByType[tr.type] = Number(tr.cnt || 0);
    }
    const [rows] = await db.query(
      `SELECT id, type, order_id, order_code, title, message, total_amount, is_read, created_at
       FROM admin_notifications
       ORDER BY id DESC
       LIMIT ${limit}`
    );
    // FIX-25: live work queues drive the per-tab badges (they clear when handled, not when read)
    const [[orderQueue], [returnQueue], [reviewQueue], [stockQueue]] = (
      await Promise.all([
        db.query(
          `SELECT COUNT(CASE WHEN status = 'PENDING_CONFIRMATION' THEN 1 END) AS pending_confirmation,
                  COUNT(CASE WHEN refund_status = 'PENDING_REFUND' THEN 1 END) AS pending_refund,
                  COUNT(CASE WHEN return_stock_pending = 1 THEN 1 END) AS return_stock_pending
           FROM orders WHERE is_simulated = 0`
        ),
        db.query(
          `SELECT COUNT(*) AS n FROM return_requests rr JOIN orders o ON rr.order_id = o.id
           WHERE o.is_simulated = 0 AND rr.status IN ('PENDING', 'APPROVED')`
        ),
        db.query(
          `SELECT COUNT(*) AS n FROM reviews r JOIN orders o ON r.order_id = o.id
           WHERE o.is_simulated = 0 AND r.rating <= 3 AND (r.admin_reply IS NULL OR r.admin_reply = '')`
        ),
        db.query('SELECT COUNT(*) AS n FROM products WHERE is_active = 1 AND stock <= COALESCE(low_stock_threshold, 5)'),
      ])
    ).map(([queueRows]) => queueRows);

    res.json({
      success: true,
      data: {
        action_counts: {
          pending_confirmation: Number(orderQueue.pending_confirmation || 0),
          pending_refund: Number(orderQueue.pending_refund || 0),
          return_stock_pending: Number(orderQueue.return_stock_pending || 0),
          returns: Number(returnQueue.n || 0),
          low_ratings: Number(reviewQueue.n || 0),
          low_stock: Number(stockQueue.n || 0),
        },
        unread_count: Number(countRows[0]?.unread_count || 0),
        counts_by_type: countsByType,
        notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: mark all unread notifications as read
router.patch('/admin/notifications/read-all', requireAuth, requireStaff, async (req, res, next) => {
  try {
    await db.query('UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0');
    res.json({ success: true, message: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: mark one notification as read
router.patch('/admin/notifications/:notifId/read', requireAuth, requireStaff, async (req, res, next) => {
  try {
    const notifId = parsePositiveInt(req.params.notifId, 'ID thông báo');
    const [upd] = await db.query('UPDATE admin_notifications SET is_read = 1 WHERE id = ?', [notifId]);
    if (!upd.affectedRows) {
      throw new AppError(404, 'Không tìm thấy thông báo.');
    }
    res.json({ success: true, message: 'Đã đánh dấu đã đọc.' });
  } catch (err) {
    next(err);
  }
});

// Admin endpoint to trigger unpaid VNPay expiry sweep
router.post('/admin/expire-unpaid', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const expired = await expireUnpaidVnpayOrders();
    res.json({ success: true, message: `Đã tự động hủy và hoàn kho ${expired} đơn VNPay quá hạn 15 phút.`, data: { expired_count: expired } });
  } catch (err) {
    next(err);
  }
});

// UC18 & FIX-09: Admin list orders with simulated isolation, search, warehouse priority filters & sorting
router.get('/admin/all', requireAuth, requireStaff, async (req, res, next) => {
  try {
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
      sort = 'newest',
      page = 1,
      limit = 30,
    } = req.query;

    const conds = [];
    const params = [];

    // FIX-01 & FIX-09: Isolate simulated orders by default unless ?include_simulated=1
    if (String(include_simulated) !== '1') {
      conds.push('o.is_simulated = 0');
    }
    if (status) {
      conds.push('o.status = ?');
      params.push(String(status));
    }
    if (q) {
      conds.push(
        "(LOWER(o.order_code) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(o.recipient_name) LIKE ? OR LOWER(o.recipient_phone) LIKE ? OR LOWER(COALESCE(o.tracking_code, '')) LIKE ?)"
      );
      const kw = `%${String(q).trim().toLowerCase()}%`;
      params.push(kw, kw, kw, kw, kw);
    }
    if (String(urgent_today || '') === '1') {
      const { todayVn } = getVietnamNowParts();
      conds.push(
        "(o.delivery_date = ? OR (o.delivery_date IS NULL AND o.shipping_method_id IN (SELECT id FROM shipping_methods WHERE code = 'INNER_EXP'))) AND o.status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING', 'SHIPPING')"
      );
      params.push(todayVn);
    }
    if (String(hide_price || '') === '1') {
      conds.push('o.hide_price = 1');
    }
    if (delivery_slot) {
      const normSlot = String(delivery_slot).replace(/[–—]/g, '-').trim();
      conds.push("REPLACE(REPLACE(COALESCE(o.delivery_time_slot, ''), '–', '-'), '—', '-') LIKE ?");
      params.push(`%${normSlot}%`);
    }
    if (refund_status) {
      conds.push('o.refund_status = ?');
      params.push(String(refund_status).trim().toUpperCase());
    }
    if (String(return_stock_pending || '') === '1') {
      conds.push('o.return_stock_pending = 1');
    }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const lim = Math.min(Math.max(Math.trunc(Number(limit) || 30), 1), 100);
    const pg = Math.max(Math.trunc(Number(page) || 1), 1);
    const offset = (pg - 1) * lim;

    const orderBy =
      String(sort) === 'delivery_asc'
        ? "CASE WHEN o.delivery_date IS NULL OR o.delivery_date = '' THEN 1 ELSE 0 END ASC, o.delivery_date ASC, CASE WHEN o.delivery_time_slot IS NULL OR o.delivery_time_slot = '' THEN 1 ELSE 0 END ASC, o.delivery_time_slot ASC, o.id DESC"
        : 'o.id DESC';

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM orders o JOIN users u ON o.user_id = u.id ${where}`,
      params
    );
    const [rows] = await db.query(
      `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email
       FROM orders o JOIN users u ON o.user_id = u.id
       ${where}
       ORDER BY ${orderBy}
       LIMIT ${lim} OFFSET ${offset}`,
      params
    );
    const total = Number(countRows[0].total || 0);
    res.json({
      success: true,
      data: rows,
      pagination: { total, page: pg, limit: lim, total_pages: Math.ceil(total / lim) },
    });
  } catch (err) {
    next(err);
  }
});

// UC18 + FIX-05 + FIX-09 + FIX-10: Admin update order status, carrier, strict tracking code & refund queue
router.patch('/admin/:id/status', requireAuth, requireStaff, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const { status, location_note = '', carrier_name, tracking_code } = req.body;
    if (!status) throw new AppError(400, 'Vui lòng chọn trạng thái mới.');
    const cleanNote = sanitizePlainText(location_note, { maxLength: 255 });

    let urgentAlert = null;
    let milestone = null;

    const updated = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new AppError(404, 'Đơn hàng không tồn tại.');
      const order = rows[0];

      if (status !== order.status && !canTransition(order.status, status)) {
        throw new AppError(400, `Không được phép chuyển trạng thái từ ${order.status} sang ${status}.`);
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

      const completedSql = isTransition && status === ORDER_STATUSES.COMPLETED ? ', completed_at = NOW()' : '';
      await tx.query(
        `UPDATE orders
         SET status = ?, payment_status = ?, refund_status = ?, return_stock_pending = ?, carrier_name = ?, tracking_code = ?${completedSql}
         WHERE id = ?`,
        [
          status,
          nextPayStatus,
          nextRefundStatus,
          nextReturnStockPending,
          nextCarrier,
          nextTracking,
          orderId,
        ]
      );

      // Keep payments table 100% consistent
      if (status === ORDER_STATUSES.COMPLETED && order.payment_method === 'COD') {
        await tx.query("UPDATE payments SET status = 'SUCCESS', response_code = 'COD_PAID' WHERE order_id = ? AND provider = 'COD'", [orderId]);
      } else if (needsPendingRefund) {
        await tx.query(
          "UPDATE payments SET status = 'PENDING_REFUND', response_code = ? WHERE order_id = ? AND status = 'SUCCESS'",
          [status === ORDER_STATUSES.DELIVERY_FAILED ? 'DELIVERY_FAILED_PENDING_REFUND' : 'CANCEL_PENDING_REFUND', orderId]
        );
        const notifTitle = `Cần hoàn tiền VNPay: ${order.order_code}`;
        const notifMessage = `Đơn hàng đã thanh toán trước (${Number(order.total_amount).toLocaleString('vi-VN')}đ) vừa chuyển sang ${status}. Vui lòng đối soát và xác nhận hoàn tiền cho khách.`;
        await tx.query(
          `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
           VALUES ('PENDING_REFUND', ?, ?, ?, ?, ?, 0)`,
          [orderId, order.order_code, notifTitle, notifMessage, Number(order.total_amount)]
        );
        urgentAlert = {
          type: 'PENDING_REFUND',
          title: notifTitle,
          message: notifMessage,
          orderCode: order.order_code,
          amount: Number(order.total_amount),
        };
      } else if (status === ORDER_STATUSES.CANCELLED && order.payment_status === 'UNPAID') {
        await tx.query("UPDATE payments SET status = 'FAILED', response_code = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId]);
      }

      // Only CANCELLED & PAYMENT_FAILED are in RESTOCK_STATUSES (DELIVERY_FAILED waits for confirm-return-receipt!)
      if (RESTOCK_STATUSES.has(status)) {
        await restoreOrderStock(tx, orderId, `Hoàn kho khi đơn chuyển sang ${status}`, req.user.id, {
          restoreVoucher: status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.PAYMENT_FAILED,
        });
      }

      // FIX-22: a failed delivery is terminal, so the customer gets the voucher use back
      if (isTransition && status === ORDER_STATUSES.DELIVERY_FAILED) {
        await restoreOrderVoucher(tx, order);
      }

      let defaultNote = `Quản trị viên cập nhật trạng thái: ${status}`;
      if (status === ORDER_STATUSES.DELIVERY_FAILED) {
        defaultNote = needsPendingRefund
          ? 'Giao hàng thất bại – đang chờ nhận kiện hoàn về kho kiểm tra trước khi nhập kho & đã chuyển sang hàng chờ hoàn tiền VNPay (PENDING_REFUND).'
          : 'Giao hàng thất bại – đang chờ nhận kiện hàng hoàn về kho kiểm tra trước khi nhập kho.';
      } else if (status === ORDER_STATUSES.CANCELLED && needsPendingRefund) {
        defaultNote = 'Quản trị viên hủy đơn đã thanh toán trước – đã hoàn kho và chuyển sang hàng chờ hoàn tiền VNPay (PENDING_REFUND).';
      }

      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, status, cleanNote || defaultNote, req.user.id]
      );

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      milestone = isTransition && ['SHIPPING', 'COMPLETED', 'CANCELLED'].includes(status) ? status : null;
      return ord[0];
    });

    if (urgentAlert) {
      sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
    }
    if (milestone) notifyCustomer(orderId, milestone, { reason: cleanNote });

    res.json({ success: true, message: 'Cập nhật đơn hàng thành công.', data: updated });
  } catch (err) {
    next(err);
  }
});

// FIX-05: Admin confirms physical return receipt after DELIVERY_FAILED and restocks ONLY intact items
router.post('/admin/:id/confirm-return-receipt', requireAuth, requireStaff, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const rawRestockItems = req.body?.restock_items ?? [];
    const damagedNote = sanitizePlainText(req.body?.damaged_note || '', { maxLength: 255 });

    if (!Array.isArray(rawRestockItems)) {
      throw new AppError(400, 'Danh sách sản phẩm nhập kho (restock_items) phải là mảng.');
    }

    const result = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new AppError(404, 'Đơn hàng không tồn tại.');
      const order = rows[0];

      if (order.status !== ORDER_STATUSES.DELIVERY_FAILED) {
        throw new AppError(400, 'Chỉ được xác nhận nhận hàng hoàn đối với đơn hàng ở trạng thái Giao thất bại (DELIVERY_FAILED).');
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
        await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [qty, pid]);
        await tx.query(
          'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
          [pid, qty, `Nhập kho hàng hoàn nguyên vẹn đơn ${order.order_code}`, orderId, req.user.id]
        );
        restockedSummary.push({ product_id: pid, quantity: qty });
        totalUnitsRestocked += qty;
      }

      await tx.query('UPDATE orders SET return_stock_pending = 0, stock_restored = 1 WHERE id = ?', [orderId]);

      const historyNote =
        totalUnitsRestocked > 0
          ? `Kho đã xác nhận nhận hàng hoàn và nhập lại ${totalUnitsRestocked} sản phẩm còn nguyên vẹn.${damagedNote ? ` Ghi chú hư hỏng: ${damagedNote}` : ''}`
          : `Kho đã xác nhận nhận hàng hoàn (không nhập lại tồn kho do hàng hư hỏng/không thể tái bán).${damagedNote ? ` Ghi chú: ${damagedNote}` : ''}`;

      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, order.status, historyNote, req.user.id]
      );

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return { order: ord[0], restocked_items: restockedSummary, total_units_restocked: totalUnitsRestocked };
    });

    res.json({
      success: true,
      message: 'Đã xác nhận nhận hàng hoàn về kho thành công.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

// FIX-10: Admin completes pending refund with actual refunded amount & transfer reference
router.post('/admin/:id/complete-refund', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const rawActual = req.body?.refund_amount_actual;
    const refundRef = sanitizePlainText(req.body?.refund_reference || '', { maxLength: 120 });
    const note = sanitizePlainText(req.body?.note || '', { maxLength: 255 });

    const updated = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new AppError(404, 'Đơn hàng không tồn tại.');
      const order = rows[0];

      if (order.refund_status !== 'PENDING_REFUND') {
        throw new AppError(400, 'Đơn hàng này không nằm trong hàng chờ hoàn tiền (PENDING_REFUND).');
      }

      const actualAmount =
        rawActual !== undefined && rawActual !== null && rawActual !== ''
          ? Number(rawActual)
          : Number(order.total_amount);

      if (!Number.isFinite(actualAmount) || actualAmount < 0 || actualAmount > Number(order.total_amount)) {
        throw new AppError(400, 'Số tiền thực hoàn không hợp lệ (phải từ 0 đến tổng giá trị đơn hàng).');
      }

      await tx.query(
        `UPDATE orders
         SET refund_status = 'REFUNDED',
             payment_status = 'REFUNDED',
             refund_amount_actual = ?,
             refund_reference = ?
         WHERE id = ?`,
        [actualAmount, refundRef, orderId]
      );

      await tx.query(
        "UPDATE payments SET status = 'REFUNDED', response_code = 'REFUNDED_MANUAL' WHERE order_id = ? AND status IN ('PENDING_REFUND', 'SUCCESS')",
        [orderId]
      );

      const historyNote = `Quản trị viên xác nhận đã hoàn tiền ${actualAmount.toLocaleString('vi-VN')}đ${refundRef ? ` (Mã giao dịch hoàn: ${refundRef})` : ''}${note ? ` — ${note}` : ''}.`;
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, order.status, historyNote, req.user.id]
      );

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return ord[0];
    });

    notifyCustomer(orderId, 'REFUNDED');
    res.json({
      success: true,
      message: 'Đã xác nhận hoàn tiền thành công.',
      data: updated,
    });
  } catch (err) {
    next(err);
  }
});

// Customer retry payment for an unpaid PENDING_PAYMENT VNPay order (within 15-minute window)
router.post('/:id/retry-payment', requireAuth, async (req, res, next) => {
  try {
    await expireUnpaidVnpayOrders();
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const [rows] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy đơn hàng.');
    const order = rows[0];
    if (req.user.role !== 'admin' && Number(order.user_id) !== Number(req.user.id)) {
      throw new AppError(403, 'Bạn không có quyền thao tác đơn hàng này.');
    }
    if (order.payment_method !== 'VNPAY' || order.status !== ORDER_STATUSES.PENDING_PAYMENT || order.payment_status !== 'UNPAID') {
      throw new AppError(400, 'Đơn hàng này không ở trạng thái chờ thanh toán VNPay.');
    }
    const [payRows] = await db.query(
      "SELECT txn_ref, amount FROM payments WHERE order_id = ? AND provider = 'VNPAY' AND status = 'PENDING' ORDER BY id DESC LIMIT 1",
      [orderId]
    );
    if (!payRows.length) {
      throw new AppError(400, 'Không tìm thấy giao dịch VNPay đang chờ thanh toán.');
    }
    const paymentUrl = vnpay.buildPaymentUrl({
      txnRef: payRows[0].txn_ref,
      amount: Number(payRows[0].amount),
      orderInfo: `Thanh toan don hang ${order.order_code}`,
      ipAddr: req.headers['x-forwarded-for'] || req.ip || '127.0.0.1',
      frontendOrigin: req.headers.origin || '',
    });
    res.json({
      success: true,
      data: {
        payment_url: paymentUrl,
        txn_ref: payRows[0].txn_ref,
        vnpay_mode: vnpay.isDemoSandboxMode() ? 'demo_sandbox' : 'vnpay_sandbox_live',
      },
    });
  } catch (err) {
    next(err);
  }
});

// FIX-12: Convert own unpaid PENDING_PAYMENT VNPay order (hide_price = 0, within 15 min) to COD
router.post('/:id/switch-to-cod', requireAuth, async (req, res, next) => {
  try {
    await expireUnpaidVnpayOrders();
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');

    const updated = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new AppError(404, 'Không tìm thấy đơn hàng.');
      const order = rows[0];

      if (req.user.role !== 'admin' && Number(order.user_id) !== Number(req.user.id)) {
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

      await tx.query(
        "UPDATE orders SET payment_method = 'COD', status = ?, payment_status = 'UNPAID' WHERE id = ?",
        [ORDER_STATUSES.PENDING_CONFIRMATION, orderId]
      );
      await tx.query(
        "UPDATE payments SET provider = 'COD', status = 'PENDING', response_code = 'SWITCHED_TO_COD' WHERE order_id = ? AND status = 'PENDING'",
        [orderId]
      );
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [
          orderId,
          ORDER_STATUSES.PENDING_CONFIRMATION,
          'Khách hàng đã chuyển đổi phương thức thanh toán từ VNPay sang COD (Thanh toán khi nhận hàng).',
          req.user.id,
        ]
      );

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return ord[0];
    });

    notifyCustomer(orderId, 'CREATED');
    res.json({
      success: true,
      message: 'Đã chuyển đơn hàng sang thanh toán khi nhận hàng (COD) thành công.',
      data: updated,
    });
  } catch (err) {
    next(err);
  }
});

// FIX-12: Restore available single items, combos, and custom gift boxes from an existing order into DB cart
router.post('/:id/reorder', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const [orders] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!orders.length) throw new AppError(404, 'Không tìm thấy đơn hàng.');
    const order = orders[0];

    if (req.user.role !== 'admin' && Number(order.user_id) !== Number(req.user.id)) {
      throw new AppError(403, 'Bạn không có quyền mua lại đơn hàng của người khác.');
    }

    const {
      getOrCreateCartId,
      buildLiveCartPayload,
      evaluateComboAvailability,
      evaluateCustomBoxAvailability,
    } = require('../cart/cart.routes');

    const [singleItems] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
    const [orderCombos] = await db.query('SELECT * FROM order_combos WHERE order_id = ?', [orderId]);
    const [orderBoxes] = await db.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
    const boxItemsByBoxId = new Map();
    for (const b of orderBoxes) {
      const [bItems] = await db.query('SELECT * FROM order_gift_box_items WHERE order_gift_box_id = ?', [b.id]);
      boxItemsByBoxId.set(b.id, bItems);
    }

    await db.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [req.user.id]);

    const result = await db.withTransaction(async (tx) => {
      const cartId = await getOrCreateCartId(req.user.id, tx, { lockForUpdate: true });
      const reorderWarnings = [];
      let addedCount = 0;

      // 1. Restore single items
      for (const it of singleItems) {
        const [pRows] = await tx.query('SELECT id, name, stock, is_active FROM products WHERE id = ?', [it.product_id]);
        if (!pRows.length || !Number(pRows[0].is_active) || Number(pRows[0].stock) < 1) {
          reorderWarnings.push(`Sản phẩm "${it.product_name}" hiện đã hết hàng hoặc ngừng kinh doanh.`);
          continue;
        }
        const prod = pRows[0];
        const liveStock = Number(prod.stock);
        const [existing] = await tx.query(
          "SELECT id, quantity FROM cart_items WHERE cart_id = ? AND item_kind = 'product' AND product_id = ?",
          [cartId, prod.id]
        );
        const desiredQty = (existing.length ? Number(existing[0].quantity) : 0) + Number(it.quantity || 1);
        const finalQty = Math.min(desiredQty, liveStock);
        if (finalQty < desiredQty) {
          reorderWarnings.push(`Sản phẩm "${prod.name}" chỉ còn ${liveStock} trong kho nên đã điều chỉnh số lượng.`);
        }
        if (existing.length) {
          await tx.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [finalQty, existing[0].id]);
        } else {
          await tx.query(
            "INSERT INTO cart_items (cart_id, item_kind, product_id, quantity) VALUES (?, 'product', ?, ?)",
            [cartId, prod.id, finalQty]
          );
        }
        addedCount += 1;
      }

      // 2. Restore combos
      for (const oc of orderCombos) {
        const [cRows] = await tx.query('SELECT id, name, is_active FROM combos WHERE id = ?', [oc.combo_id]);
        if (!cRows.length || !Number(cRows[0].is_active)) {
          reorderWarnings.push(`Combo "${oc.combo_name}" hiện đã ngừng kinh doanh.`);
          continue;
        }
        const avail = await evaluateComboAvailability(oc.combo_id, tx);
        if (!avail.available) {
          reorderWarnings.push(`Combo "${cRows[0].name}" không còn đủ hàng (${avail.reason}).`);
          continue;
        }
        const desiredQty = Math.max(1, Number(oc.quantity || 1));
        const finalQty = Math.min(desiredQty, avail.max_qty);
        if (finalQty < desiredQty) {
          reorderWarnings.push(`Combo "${cRows[0].name}" chỉ còn đủ ${finalQty} bộ nên đã điều chỉnh số lượng.`);
        }
        await tx.query(
          "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message) VALUES (?, 'combo', ?, ?, ?)",
          [cartId, oc.combo_id, finalQty, String(oc.card_message || '').slice(0, 100)]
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
          await tx.query(
            "INSERT INTO cart_items (cart_id, item_kind, quantity, box_config_json) VALUES (?, 'custom_box', ?, ?)",
            [cartId, finalQty, JSON.stringify(priced)]
          );
          addedCount += 1;
        } catch (boxErr) {
          reorderWarnings.push(`Hộp quà "${b.box_name}" không thể đưa lại vào giỏ (${boxErr.message}).`);
        }
      }

      const cart = await buildLiveCartPayload(req.user.id, tx);
      const warnings = [...reorderWarnings, ...(cart.warnings || [])];
      return { cart, warnings, added_count: addedCount };
    });

    res.json({
      success: true,
      message:
        result.added_count > 0
          ? `Đã đưa lại ${result.added_count} mục còn hàng từ đơn ${order.order_code} vào giỏ hàng.`
          : `Không có sản phẩm nào trong đơn ${order.order_code} còn khả dụng để đưa vào giỏ.`,
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

// UC14 & FIX-09: Order detail with SKUs on items/gift_boxes/combos, return_requests & shipping timeline (IDOR protected)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const [orders] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!orders.length) throw new AppError(404, 'Không tìm thấy đơn hàng.');
    const order = orders[0];

    if (!['admin', 'staff'].includes(req.user.role) && Number(order.user_id) !== Number(req.user.id)) {
      throw new AppError(403, 'Bạn không có quyền xem đơn hàng của người khác.');
    }

    const [items] = await db.query(
      `SELECT oi.*, p.sku AS sku, p.sku AS product_sku
       FROM order_items oi
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE oi.order_id = ?`,
      [orderId]
    );
    const [boxes] = await db.query(
      `SELECT ogb.*,
              pb.sku AS box_sku,
              pc.sku AS card_sku,
              pw.sku AS wrap_sku
       FROM order_gift_boxes ogb
       LEFT JOIN products pb ON ogb.box_product_id = pb.id
       LEFT JOIN products pc ON ogb.card_product_id = pc.id
       LEFT JOIN products pw ON ogb.wrap_product_id = pw.id
       WHERE ogb.order_id = ?`,
      [orderId]
    );
    for (const b of boxes) {
      const [bItems] = await db.query(
        `SELECT ogbi.*, p.sku AS sku, p.sku AS product_sku
         FROM order_gift_box_items ogbi
         LEFT JOIN products p ON ogbi.product_id = p.id
         WHERE ogbi.order_gift_box_id = ?`,
        [b.id]
      );
      b.items = hideCosts(bItems, req.user.role);
    }
    const [orderCombos] = await db.query('SELECT * FROM order_combos WHERE order_id = ?', [orderId]);
    for (const oc of orderCombos) {
      let [cItems] = await db.query(
        `SELECT oci.*, p.sku AS sku, p.sku AS product_sku
         FROM order_combo_items oci
         LEFT JOIN products p ON oci.product_id = p.id
         WHERE oci.order_combo_id = ?`,
        [oc.id]
      );
      if (!cItems.length) {
        [cItems] = await db.query(
          `SELECT ci.product_id, p.name AS product_name, p.sku AS sku, p.sku AS product_sku, p.price AS unit_price, ci.quantity
           FROM combo_items ci JOIN products p ON ci.product_id = p.id
           WHERE ci.combo_id = ?`,
          [oc.combo_id]
        );
      }
      oc.items = hideCosts(cItems, req.user.role);
    }
    const [timeline] = await db.query(
      'SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC',
      [orderId]
    );
    const [payments] = await db.query(
      'SELECT id, txn_ref, provider, amount, status, response_code, created_at FROM payments WHERE order_id = ?',
      [orderId]
    );
    const [returnRequests] = await db.query(
      'SELECT * FROM return_requests WHERE order_id = ? ORDER BY id DESC',
      [orderId]
    );
    const [reviews] = await db.query(
      `SELECT id, product_id, combo_id, rating, packaging_rating, comment, image_url, admin_reply, edit_count, created_at
       FROM reviews WHERE order_id = ?`,
      [orderId]
    );

    res.json({
      success: true,
      data: {
        ...order,
        items: hideCosts(items, req.user.role),
        gift_boxes: hideCosts(boxes, req.user.role),
        combos: orderCombos,
        timeline,
        payments,
        return_requests:
          req.user.role === 'staff'
            ? returnRequests.map(({ bank_name, bank_account, bank_holder, ...safe }) => safe)
            : returnRequests,
        reviews,
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC14 & FIX-10: Customer/Admin cancel order (PAID order moves to PENDING_REFUND queue, keeps payment_status = PAID)
router.post('/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const reason = sanitizePlainText(String(req.body.reason || 'Khách hàng chủ động hủy đơn'), { maxLength: 255 }) || 'Khách hàng chủ động hủy đơn';

    let urgentAlert = null;

    const updated = await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new AppError(404, 'Đơn hàng không tồn tại.');
      const order = rows[0];
      const isAdmin = req.user.role === 'admin';
      if (!isAdmin && Number(order.user_id) !== Number(req.user.id)) {
        throw new AppError(403, 'Bạn không có quyền hủy đơn hàng này.');
      }

      if (!isAdmin) {
        if (!CUSTOMER_CANCELLABLE.has(order.status)) {
          throw new AppError(
            400,
            'Đơn hàng đã được cửa hàng xác nhận hoặc đang xử lý, bạn không thể tự hủy. Vui lòng liên hệ CSKH để được hỗ trợ.'
          );
        }
        if (order.status === ORDER_STATUSES.PENDING_CONFIRMATION) {
          const elapsedMinutes = (Date.now() - parseOrderUtcMs(order.created_at)) / 60000;
          if (elapsedMinutes > CANCEL_WINDOW_MINUTES) {
            throw new AppError(
              400,
              `Đã quá thời hạn tự hủy đơn (${CANCEL_WINDOW_MINUTES} phút kể từ lúc đặt). Vui lòng liên hệ cửa hàng để được hỗ trợ.`
            );
          }
        }
      } else if (!['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(order.status)) {
        throw new AppError(400, `Không thể hủy đơn hàng đang ở trạng thái ${order.status}.`);
      }

      const needsPendingRefund = order.payment_status === 'PAID' && Number(order.total_amount) > 0;
      const nextPayStatus = needsPendingRefund
        ? 'PAID'
        : order.payment_status === 'UNPAID'
          ? 'FAILED'
          : order.payment_status;
      const nextRefundStatus = needsPendingRefund ? 'PENDING_REFUND' : order.refund_status || 'NONE';

      await tx.query('UPDATE orders SET status = ?, payment_status = ?, refund_status = ? WHERE id = ?', [
        ORDER_STATUSES.CANCELLED,
        nextPayStatus,
        nextRefundStatus,
        orderId,
      ]);

      if (needsPendingRefund) {
        await tx.query(
          "UPDATE payments SET status = 'PENDING_REFUND', response_code = 'CANCEL_PENDING_REFUND' WHERE order_id = ? AND status = 'SUCCESS'",
          [orderId]
        );
        const notifTitle = `Cần hoàn tiền VNPay (hủy đơn) ${order.order_code}`;
        const notifMessage = `Đơn hàng đã thanh toán trước (${Number(order.total_amount).toLocaleString('vi-VN')}đ) vừa bị hủy (${reason}). Vui lòng đối soát và hoàn tiền cho khách.`;
        await tx.query(
          `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
           VALUES ('PENDING_REFUND', ?, ?, ?, ?, ?, 0)`,
          [orderId, order.order_code, notifTitle, notifMessage, Number(order.total_amount)]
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
        await tx.query("UPDATE payments SET status = 'FAILED', response_code = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId]);
      }

      await restoreOrderStock(tx, orderId, `Hoàn kho hủy đơn ${order.order_code}`, req.user.id, { restoreVoucher: true });
      const cancelNote = needsPendingRefund
        ? `${reason} (Đơn đã thanh toán trước — đã chuyển sang hàng chờ hoàn tiền PENDING_REFUND cho Admin xử lý & hoàn kho + hoàn lượt voucher)`
        : reason;
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, ORDER_STATUSES.CANCELLED, cancelNote, req.user.id]
      );
      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return ord[0];
    });

    if (urgentAlert) {
      sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
    }

    notifyCustomer(orderId, 'CANCELLED', { reason });
    res.json({ success: true, message: 'Đã hủy đơn hàng và hoàn kho thành công.', data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.restoreOrderStock = restoreOrderStock;
module.exports.restoreOrderVoucher = restoreOrderVoucher;
module.exports.expireUnpaidVnpayOrders = expireUnpaidVnpayOrders;
module.exports.expireUnpaidVnpayOrdersThrottled = expireUnpaidVnpayOrdersThrottled;
