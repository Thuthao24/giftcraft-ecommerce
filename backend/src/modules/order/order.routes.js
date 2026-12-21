const express = require('express');
const crypto = require('crypto');
const db = require('../../config/db');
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
const { sendNewOrderAdminAlertEmail } = require('../../utils/mailer');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');

const router = express.Router();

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

  // AUD-09: Restore voucher count & wallet usage WITHOUT overriding Admin manual lock (is_manually_locked = 1)!
  if (restoreVoucher && orderRows[0].voucher_id) {
    const [vRows] = await tx.query('SELECT * FROM vouchers WHERE id = ? FOR UPDATE', [orderRows[0].voucher_id]);
    const [uvRows] = await tx.query(
      'SELECT id, used_count FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
      [orderRows[0].user_id, orderRows[0].voucher_id]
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
        [orderId, uvRows[0].id]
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
        'Đơn gửi tặng trực tiếp (ẩn giá trên phiếu giao hàng) không hỗ trợ COD. Vui lòng thanh toán trước qua VNPay Sandbox.'
      );
    }
    if (delivery_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(delivery_date))) {
        throw new AppError(400, 'Định dạng ngày giao hàng không hợp lệ (YYYY-MM-DD).');
      }
      const todayVn = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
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

        // 4. Calculate shipping fee (strictly matched to delivery_hub zone!)
        const shipRes = await calculateShippingFee(shipping_method_id, subtotal, tx, effectiveDeliveryHub);
        const shippingFee = shipRes.shipping_fee;
        const totalAmount = Math.max(0, subtotal - discountAmount + shippingFee);
        const normalizedTimeSlot =
          shipRes.zone === 'outer_province' ? 'Giờ hành chính (theo ĐVVC)' : delivery_time_slot || null;

        // 5. Insert order (AUD-13: high-entropy order_code & zero-amount VNPay auto-confirmation)
        const orderCode = `GC${Date.now().toString().slice(-8)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const isZeroAmountVnpay = payment_method === 'VNPAY' && totalAmount === 0;
        const initialStatus =
          payment_method === 'VNPAY'
            ? isZeroAmountVnpay
              ? ORDER_STATUSES.CONFIRMED
              : ORDER_STATUSES.PENDING_PAYMENT
            : ORDER_STATUSES.PENDING_CONFIRMATION;
        const initialPayStatus = isZeroAmountVnpay ? 'PAID' : 'UNPAID';

        const [oRes] = await tx.query(
          `INSERT INTO orders (
            order_code, user_id, idempotency_key, status, payment_method, payment_status,
            voucher_id, voucher_code, shipping_method_id, shipping_method_name,
            subtotal, discount_amount, shipping_fee, total_amount,
            recipient_name, recipient_phone, shipping_address, hide_price, delivery_hub, delivery_date, delivery_time_slot
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
            totalAmount,
            cleanRecipientName,
            cleanPhone,
            resolvedAddress.fullAddress,
            hide_price ? 1 : 0,
            effectiveDeliveryHub,
            delivery_date || null,
            normalizedTimeSlot,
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
          ? 'Đơn hàng 0đ (sau ưu đãi voucher) đã tự động xác nhận thanh toán thành công.'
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
          if (cRows.length) {
            await tx.query('DELETE FROM cart_items WHERE cart_id = ?', [cRows[0].id]);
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

    res.status(201).json({
      success: true,
      message: 'Đặt hàng thành công.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

// UC13: VNPay Sandbox Return / IPN Callback (AUD-02 Fixed: Verifies HMAC-SHA512 + vnp_Amount + Blocks Zombie Paid Order resurrection!)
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

      // Idempotency: already succeeded or refunded
      if (pay.status === 'SUCCESS' || pay.status === 'REFUNDED') {
        return { already_processed: true, payment_status: pay.status, order };
      }

      // AUD-02: Guard against Zombie Paid Order (order was already CANCELLED / PAYMENT_FAILED and restocked!)
      if (order.status !== ORDER_STATUSES.PENDING_PAYMENT) {
        if (responseCode === '00') {
          await tx.query(
            "UPDATE payments SET status = 'REFUNDED', provider_txn_no = ?, response_code = '00_LATE_REFUND', raw_payload = ? WHERE id = ?",
            [providerTxnNo, JSON.stringify(query), pay.id]
          );
          await tx.query(
            'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
            [
              pay.order_id,
              order.status,
              `Cảnh báo đối soát: VNPay báo thành công muộn (Mã GD: ${providerTxnNo || txnRef}) sau khi đơn đã ở trạng thái ${order.status}. Không hồi sinh đơn để bảo vệ tồn kho — đã ghi nhận hoàn tiền tự động.`,
            ]
          );
          const [refreshed] = await tx.query('SELECT * FROM orders WHERE id = ?', [pay.order_id]);
          return {
            already_processed: false,
            late_payment_needs_refund: true,
            payment_status: 'REFUNDED',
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
          [pay.order_id, ORDER_STATUSES.CONFIRMED, `Thanh toán VNPay Sandbox thành công (Mã GD: ${providerTxnNo || txnRef})`]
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

// Demo VNPay Sandbox server-side callback signer (strictly disabled in production or when real VNPay keys are configured!)
router.post('/vnpay/sandbox-complete', async (req, res, next) => {
  try {
    if (!vnpay.isDemoSandboxMode()) {
      throw new AppError(
        403,
        'Cổng mô phỏng VNPay nội bộ đã tắt vì hệ thống đang kết nối cổng VNPay Sandbox chính thức.'
      );
    }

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
      `SELECT p.*, o.order_code
       FROM payments p JOIN orders o ON p.order_id = o.id
       WHERE p.txn_ref = ? AND p.provider = 'VNPAY'`,
      [txnRef]
    );
    if (!payRows.length) {
      throw new AppError(404, 'Không tìm thấy giao dịch VNPay tương ứng.');
    }
    const pay = payRows[0];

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

// UC14: Order detail with items, custom gift boxes, combo item snapshots, and shipping timeline (IDOR protected)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const [orders] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!orders.length) throw new AppError(404, 'Không tìm thấy đơn hàng.');
    const order = orders[0];

    if (req.user.role !== 'admin' && Number(order.user_id) !== Number(req.user.id)) {
      throw new AppError(403, 'Bạn không có quyền xem đơn hàng của người khác.');
    }

    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
    const [boxes] = await db.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
    for (const b of boxes) {
      const [bItems] = await db.query('SELECT * FROM order_gift_box_items WHERE order_gift_box_id = ?', [b.id]);
      b.items = bItems;
    }
    const [orderCombos] = await db.query('SELECT * FROM order_combos WHERE order_id = ?', [orderId]);
    for (const oc of orderCombos) {
      let [cItems] = await db.query('SELECT * FROM order_combo_items WHERE order_combo_id = ?', [oc.id]);
      if (!cItems.length) {
        [cItems] = await db.query(
          'SELECT ci.product_id, p.name AS product_name, p.price AS unit_price, ci.quantity FROM combo_items ci JOIN products p ON ci.product_id = p.id WHERE ci.combo_id = ?',
          [oc.combo_id]
        );
      }
      oc.items = cItems;
    }
    const [timeline] = await db.query(
      'SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC',
      [orderId]
    );
    const [payments] = await db.query('SELECT id, txn_ref, provider, amount, status, response_code, created_at FROM payments WHERE order_id = ?', [orderId]);

    res.json({ success: true, data: { ...order, items, gift_boxes: boxes, combos: orderCombos, timeline, payments } });
  } catch (err) {
    next(err);
  }
});

// UC14: Customer cancel order (STRICT: ONLY BEFORE shop clicks CONFIRMED and within 30 minutes!)
router.post('/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const reason = String(req.body.reason || 'Khách hàng chủ động hủy đơn').trim();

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

      const nextPayStatus =
        order.payment_status === 'PAID' ? 'REFUNDED' : order.payment_status === 'UNPAID' ? 'FAILED' : order.payment_status;
      await tx.query('UPDATE orders SET status = ?, payment_status = ? WHERE id = ?', [
        ORDER_STATUSES.CANCELLED,
        nextPayStatus,
        orderId,
      ]);
      if (order.payment_status === 'PAID') {
        await tx.query("UPDATE payments SET status = 'REFUNDED', response_code = 'CANCEL_REFUND' WHERE order_id = ? AND status = 'SUCCESS'", [orderId]);
      } else {
        // AUD-02: Also close PENDING payment record so late callbacks cannot resurrect cancelled order!
        await tx.query("UPDATE payments SET status = 'FAILED', response_code = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId]);
      }
      await restoreOrderStock(tx, orderId, `Hoàn kho hủy đơn ${order.order_code}`, req.user.id, { restoreVoucher: true });
      const cancelNote =
        order.payment_status === 'PAID'
          ? `${reason} (Đã khởi tạo hoàn tiền VNPay Sandbox & hoàn kho + hoàn lượt voucher)`
          : reason;
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, ORDER_STATUSES.CANCELLED, cancelNote, req.user.id]
      );
      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return ord[0];
    });

    res.json({ success: true, message: 'Đã hủy đơn hàng và hoàn kho thành công.', data: updated });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: list latest new-order notifications & unread count
router.get('/admin/notifications', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 25), 1), 100);
    const [countRows] = await db.query('SELECT COUNT(*) AS unread_count FROM admin_notifications WHERE is_read = 0');
    const [rows] = await db.query(
      `SELECT id, type, order_id, order_code, title, message, total_amount, is_read, created_at
       FROM admin_notifications
       ORDER BY id DESC
       LIMIT ${limit}`
    );
    res.json({
      success: true,
      data: {
        unread_count: Number(countRows[0]?.unread_count || 0),
        notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: mark all unread notifications as read
router.patch('/admin/notifications/read-all', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    await db.query('UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0');
    res.json({ success: true, message: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
  } catch (err) {
    next(err);
  }
});

// Admin Notifications: mark one notification as read
router.patch('/admin/notifications/:notifId/read', requireAuth, requireRole('admin'), async (req, res, next) => {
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

// UC18: Admin list orders (AUD-03 safe LIMIT/OFFSET + AUD-10 auto-expire & pagination)
router.get('/admin/all', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    await expireUnpaidVnpayOrders();
    const { status, q, page = 1, limit = 30 } = req.query;
    const conds = [];
    const params = [];
    if (status) {
      conds.push('o.status = ?');
      params.push(String(status));
    }
    if (q) {
      conds.push('(LOWER(o.order_code) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(o.recipient_phone) LIKE ?)');
      const kw = `%${String(q).trim().toLowerCase()}%`;
      params.push(kw, kw, kw);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const lim = Math.min(Math.max(Math.trunc(Number(limit) || 30), 1), 100);
    const pg = Math.max(Math.trunc(Number(page) || 1), 1);
    const offset = (pg - 1) * lim;

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM orders o JOIN users u ON o.user_id = u.id ${where}`,
      params
    );
    const [rows] = await db.query(
      `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email
       FROM orders o JOIN users u ON o.user_id = u.id
       ${where}
       ORDER BY o.id DESC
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

// UC18: Admin update order status, carrier, tracking code & timeline (AUD-05 Fixed!)
router.patch('/admin/:id/status', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.id, 'Mã đơn hàng');
    const { status, location_note = '', carrier_name, tracking_code } = req.body;
    if (!status) throw new AppError(400, 'Vui lòng chọn trạng thái mới.');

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

      let nextPayStatus = order.payment_status;
      if (status === ORDER_STATUSES.COMPLETED && order.payment_method === 'COD') {
        nextPayStatus = 'PAID';
      } else if ((status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.DELIVERY_FAILED) && order.payment_status === 'PAID') {
        nextPayStatus = 'REFUNDED';
      } else if (status === ORDER_STATUSES.CANCELLED && order.payment_status === 'UNPAID') {
        nextPayStatus = 'FAILED';
      }

      const completedSql = status === ORDER_STATUSES.COMPLETED ? ', completed_at = NOW()' : '';
      await tx.query(
        `UPDATE orders SET status = ?, payment_status = ?, carrier_name = ?, tracking_code = ?${completedSql} WHERE id = ?`,
        [
          status,
          nextPayStatus,
          carrier_name !== undefined ? carrier_name : order.carrier_name,
          tracking_code !== undefined ? tracking_code : order.tracking_code,
          orderId,
        ]
      );

      // AUD-05: Keep payments table 100% consistent with orders.payment_status!
      if (status === ORDER_STATUSES.COMPLETED && order.payment_method === 'COD') {
        await tx.query("UPDATE payments SET status = 'SUCCESS', response_code = 'COD_PAID' WHERE order_id = ? AND provider = 'COD'", [orderId]);
      } else if ((status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.DELIVERY_FAILED) && order.payment_status === 'PAID') {
        await tx.query(
          "UPDATE payments SET status = 'REFUNDED', response_code = ? WHERE order_id = ? AND status = 'SUCCESS'",
          [status === ORDER_STATUSES.DELIVERY_FAILED ? 'DELIVERY_FAILED_REFUND' : 'CANCEL_REFUND', orderId]
        );
      } else if (status === ORDER_STATUSES.CANCELLED && order.payment_status === 'UNPAID') {
        await tx.query("UPDATE payments SET status = 'FAILED', response_code = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId]);
      }

      if (RESTOCK_STATUSES.has(status)) {
        await restoreOrderStock(tx, orderId, `Hoàn kho khi đơn chuyển sang ${status}`, req.user.id, {
          restoreVoucher: status === ORDER_STATUSES.CANCELLED || status === ORDER_STATUSES.PAYMENT_FAILED,
        });
      }

      const defaultNote =
        status === ORDER_STATUSES.DELIVERY_FAILED && order.payment_status === 'PAID'
          ? 'Giao hàng thất bại – hoàn hàng về kho & khởi tạo hoàn tiền VNPay cho khách.'
          : `Quản trị viên cập nhật trạng thái: ${status}`;
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, status, location_note || defaultNote, req.user.id]
      );

      const [ord] = await tx.query('SELECT * FROM orders WHERE id = ?', [orderId]);
      return ord[0];
    });

    res.json({ success: true, message: 'Cập nhật đơn hàng thành công.', data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.restoreOrderStock = restoreOrderStock;
module.exports.expireUnpaidVnpayOrders = expireUnpaidVnpayOrders;
