const db = require('../../config/db');

// FIX-42: still in the shop's or the carrier's hands after the day promised to the customer
const OVERDUE_SQL =
  "delivery_date < ? AND delivery_date <> '' AND status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING', 'SHIPPING')";

const ALLOWED_ORDER_DETAIL_FIELDS = new Set([
  'recipient_name',
  'recipient_phone',
  'shipping_address',
  'delivery_hub',
  'delivery_date',
  'delivery_time_slot',
  'delivery_note',
]);

const CARD_MESSAGE_TABLES = {
  box: 'order_gift_boxes',
  combo: 'order_combos',
};

// --- Products, Stock & Inventory Logs ---

async function lockProductById(productId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, name, stock, low_stock_threshold, is_active FROM products WHERE id = ? FOR UPDATE',
    [productId]
  );
  return rows[0] || null;
}

async function deductProductStock(productId, qty, exec = db) {
  const [res] = await exec.query(
    'UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?',
    [qty, productId, qty]
  );
  return res.affectedRows;
}

async function addProductStock(productId, qty, exec = db) {
  await exec.query('UPDATE products SET stock = stock + ? WHERE id = ?', [qty, productId]);
}

async function insertInventoryLog({ productId, changeQty, reason, refOrderId, actorId }, exec = db) {
  await exec.query(
    'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
    [productId, changeQty, reason, refOrderId, actorId]
  );
}

async function findActiveProductById(productId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM products WHERE id = ? AND is_active = 1', [productId]);
  return rows[0] || null;
}

async function findProductBasicById(productId, exec = db) {
  const [rows] = await exec.query('SELECT id, name, stock, is_active FROM products WHERE id = ?', [productId]);
  return rows[0] || null;
}

async function findActiveUpgradeProductById(productId, exec = db) {
  const [rows] = await exec.query(
    "SELECT * FROM products WHERE id = ? AND is_active = 1 AND item_type IN ('card', 'wrap')",
    [productId]
  );
  return rows[0] || null;
}

// --- Combos & Combo Items ---

async function findActiveComboById(comboId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [comboId]);
  return rows[0] || null;
}

async function findComboBasicById(comboId, exec = db) {
  const [rows] = await exec.query('SELECT id, name, is_active FROM combos WHERE id = ?', [comboId]);
  return rows[0] || null;
}

async function findComboCardProductId(comboId, exec = db) {
  const [rows] = await exec.query('SELECT card_product_id FROM combos WHERE id = ?', [comboId]);
  return rows[0] || null;
}

async function findComboItemsWithProductDetails(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.product_id, ci.quantity, p.name AS product_name, p.price AS unit_price, p.cost_price AS unit_cost_price
     FROM combo_items ci JOIN products p ON ci.product_id = p.id
     WHERE ci.combo_id = ?`,
    [comboId]
  );
  return rows;
}

async function findComboItemsQuantities(comboId, exec = db) {
  const [rows] = await exec.query('SELECT product_id, quantity FROM combo_items WHERE combo_id = ?', [comboId]);
  return rows;
}

async function findComboItemsWithSku(comboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ci.product_id, p.name AS product_name, p.sku AS sku, p.sku AS product_sku, p.price AS unit_price, ci.quantity
     FROM combo_items ci JOIN products p ON ci.product_id = p.id
     WHERE ci.combo_id = ?`,
    [comboId]
  );
  return rows;
}

// --- Vouchers & User Vouchers ---

async function lockVoucherByCode(code, exec = db) {
  const [rows] = await exec.query('SELECT id FROM vouchers WHERE code = ? FOR UPDATE', [code]);
  return rows[0] || null;
}

async function lockVoucherById(voucherId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM vouchers WHERE id = ? FOR UPDATE', [voucherId]);
  return rows[0] || null;
}

async function findUserVoucher(userId, voucherId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, used_count FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
    [userId, voucherId]
  );
  return rows[0] || null;
}

async function restoreUserVoucher({ id, orderId }, exec = db) {
  await exec.query(
    `UPDATE user_vouchers
     SET status = 'SAVED',
         used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
         used_at = CASE WHEN used_count <= 1 THEN NULL ELSE used_at END,
         used_order_id = CASE WHEN used_order_id = ? THEN NULL ELSE used_order_id END
     WHERE id = ?`,
    [orderId, id]
  );
}

async function restoreVoucherUsage({ voucherId, wasInWallet, shouldReactivate }, exec = db) {
  await exec.query(
    `UPDATE vouchers
     SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
         claimed_count = CASE WHEN ? = 0 AND distribution_type = 'CLAIMABLE' AND claimed_count > 0 THEN claimed_count - 1 ELSE claimed_count END,
         is_active = ?
     WHERE id = ?`,
    [wasInWallet, shouldReactivate, voucherId]
  );
}

async function incrementVoucherUsage({ voucherId, usedClaimedVoucher }, exec = db) {
  const [res] = await exec.query(
    `UPDATE vouchers
     SET is_active = CASE WHEN used_count + 1 >= usage_limit THEN 0 ELSE is_active END,
         claimed_count = CASE WHEN distribution_type = 'CLAIMABLE' AND ? = 0 AND claimed_count < usage_limit THEN claimed_count + 1 ELSE claimed_count END,
         used_count = used_count + 1
     WHERE id = ? AND is_active = 1 AND is_manually_locked = 0 AND used_count < usage_limit`,
    [usedClaimedVoucher ? 1 : 0, voucherId]
  );
  return res.affectedRows;
}

async function incrementUserVoucherUsage({ userId, voucherId, orderId, perUserLimit }, exec = db) {
  await exec.query(
    `UPDATE user_vouchers
     SET status = CASE WHEN used_count + 1 >= ? THEN 'USED' ELSE 'SAVED' END,
         used_count = used_count + 1,
         used_order_id = ?,
         used_at = NOW()
     WHERE user_id = ? AND voucher_id = ?`,
    [perUserLimit, orderId, userId, voucherId]
  );
}

// --- Shipping Methods ---

async function findShippingMethodById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM shipping_methods WHERE id = ?', [id]);
  return rows[0] || null;
}

// --- Orders ---

async function findById(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM orders WHERE id = ?', [orderId]);
  return rows[0] || null;
}

async function lockById(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
  return rows[0] || null;
}

async function lockStockRestoreState(orderId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, user_id, stock_restored, voucher_id FROM orders WHERE id = ? FOR UPDATE',
    [orderId]
  );
  return rows[0] || null;
}

async function markStockRestored(orderId, exec = db) {
  await exec.query('UPDATE orders SET stock_restored = 1 WHERE id = ?', [orderId]);
}

async function findPendingUnpaidVnpayCandidates(exec = db) {
  const [rows] = await exec.query(
    "SELECT id, order_code, created_at FROM orders WHERE status = 'PENDING_PAYMENT' AND payment_status = 'UNPAID'"
  );
  return rows;
}

async function lockPendingPaymentById(orderId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id, order_code, status FROM orders WHERE id = ? AND status = 'PENDING_PAYMENT' FOR UPDATE",
    [orderId]
  );
  return rows[0] || null;
}

async function markPaymentFailed(orderId, exec = db) {
  await exec.query("UPDATE orders SET status = 'PAYMENT_FAILED', payment_status = 'FAILED' WHERE id = ?", [orderId]);
}

async function findByUserIdAndIdempotencyKey(userId, idempotencyKey, exec = db) {
  const [rows] = await exec.query(
    'SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?',
    [userId, idempotencyKey]
  );
  return rows[0] || null;
}

async function createOrder(data, exec = db) {
  const [res] = await exec.query(
    `INSERT INTO orders (
      order_code, user_id, idempotency_key, status, payment_method, payment_status,
      voucher_id, voucher_code, shipping_method_id, shipping_method_name,
      subtotal, discount_amount, shipping_fee, shipping_subsidy, total_amount,
      recipient_name, recipient_phone, shipping_address, hide_price,
      delivery_hub, delivery_date, delivery_time_slot,
      is_gift_for_other, sender_name, sender_phone, delivery_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.orderCode,
      data.userId,
      data.idempotencyKey,
      data.status,
      data.paymentMethod,
      data.paymentStatus,
      data.voucherId,
      data.voucherCode,
      data.shippingMethodId,
      data.shippingMethodName,
      data.subtotal,
      data.discountAmount,
      data.shippingFee,
      data.shippingSubsidy,
      data.totalAmount,
      data.recipientName,
      data.recipientPhone,
      data.shippingAddress,
      data.hidePrice,
      data.deliveryHub,
      data.deliveryDate,
      data.deliveryTimeSlot,
      data.isGiftForOther,
      data.senderName,
      data.senderPhone,
      data.deliveryNote,
    ]
  );
  return res.insertId;
}

async function findByUserId(userId, exec = db) {
  const [rows] = await exec.query(
    'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC',
    [userId]
  );
  return rows;
}

async function findLinkedOrders(orderId, replacementForOrderId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, order_code, status FROM orders WHERE replacement_for_order_id = ? OR id = ?',
    [orderId, replacementForOrderId || 0]
  );
  return rows;
}

async function updateOrderToVnpayPaid(orderId, nextStatus, exec = db) {
  await exec.query(
    "UPDATE orders SET payment_method = 'VNPAY', payment_status = 'PAID', status = ? WHERE id = ?",
    [nextStatus, orderId]
  );
}

async function markOrderPaidPendingRefund(orderId, exec = db) {
  await exec.query(
    "UPDATE orders SET payment_status = 'PAID', refund_status = 'PENDING_REFUND' WHERE id = ?",
    [orderId]
  );
}

async function markOrderConfirmedPaid(orderId, status, exec = db) {
  await exec.query("UPDATE orders SET payment_status = 'PAID', status = ? WHERE id = ?", [status, orderId]);
}

async function updateAdminOrderStatus(
  { orderId, status, paymentStatus, refundStatus, returnStockPending, carrierName, trackingCode, setCompletedAt },
  exec = db
) {
  const completedSql = setCompletedAt ? ', completed_at = COALESCE(completed_at, NOW())' : '';
  await exec.query(
    `UPDATE orders
     SET status = ?, payment_status = ?, refund_status = ?, return_stock_pending = ?, carrier_name = ?, tracking_code = ?${completedSql}
     WHERE id = ?`,
    [status, paymentStatus, refundStatus, returnStockPending, carrierName, trackingCode, orderId]
  );
}

async function confirmReturnStockReceipt(orderId, exec = db) {
  await exec.query('UPDATE orders SET return_stock_pending = 0, stock_restored = 1 WHERE id = ?', [orderId]);
}

async function updateOrderRedelivery({ orderId, status, deliveryDate, deliveryTimeSlot, refundStatus }, exec = db) {
  await exec.query(
    `UPDATE orders SET status = ?, delivery_date = ?, delivery_time_slot = ?, redelivery_count = redelivery_count + 1,
       return_stock_pending = 0, refund_status = ?, carrier_name = NULL, tracking_code = NULL WHERE id = ?`,
    [status, deliveryDate, deliveryTimeSlot, refundStatus, orderId]
  );
}

async function updateOrderField(orderId, field, value, exec = db) {
  if (!ALLOWED_ORDER_DETAIL_FIELDS.has(field)) {
    throw new Error(`Disallowed order field update: ${field}`);
  }
  await exec.query(`UPDATE orders SET ${field} = ? WHERE id = ?`, [value, orderId]);
}

async function completeOrderRefund({ orderId, paymentStatus, actualAmount, refundRef }, exec = db) {
  await exec.query(
    `UPDATE orders
     SET refund_status = 'REFUNDED',
         payment_status = ?,
         refund_amount_actual = refund_amount_actual + ?,
         refund_reference = ?
     WHERE id = ?`,
    [paymentStatus, actualAmount, refundRef, orderId]
  );
}

async function switchOrderToCod(orderId, status, exec = db) {
  await exec.query(
    "UPDATE orders SET payment_method = 'COD', status = ?, payment_status = 'UNPAID' WHERE id = ?",
    [status, orderId]
  );
}

async function cancelOrder(
  { orderId, status, paymentStatus, refundStatus, bankName, bankAccount, bankHolder },
  exec = db
) {
  await exec.query(
    `UPDATE orders SET status = ?, payment_status = ?, refund_status = ?,
       refund_bank_name = ?, refund_bank_account = ?, refund_bank_holder = ? WHERE id = ?`,
    [status, paymentStatus, refundStatus, bankName, bankAccount, bankHolder, orderId]
  );
}

async function updateRefundBank({ orderId, userId, bankName, bankAccount, bankHolder }, exec = db) {
  const [res] = await exec.query(
    `UPDATE orders SET refund_bank_name = ?, refund_bank_account = ?, refund_bank_holder = ?
     WHERE id = ? AND user_id = ? AND refund_status = 'PENDING_REFUND'`,
    [bankName, bankAccount, bankHolder, orderId, userId]
  );
  return res.affectedRows;
}

async function findAdminOrders({ filters, todayVn, staleCutoff, sort, limit, offset }, exec = db) {
  const conds = [];
  const params = [];

  if (String(filters.include_simulated ?? '0') !== '1') {
    conds.push('o.is_simulated = 0');
  }
  if (filters.status) {
    conds.push('o.status = ?');
    params.push(String(filters.status));
  }
  if (filters.q) {
    conds.push(
      "(LOWER(o.order_code) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(o.recipient_name) LIKE ? OR LOWER(o.recipient_phone) LIKE ? OR LOWER(COALESCE(o.tracking_code, '')) LIKE ?)"
    );
    const kw = `%${String(filters.q).trim().toLowerCase()}%`;
    params.push(kw, kw, kw, kw, kw);
  }
  if (String(filters.urgent_today || '') === '1') {
    conds.push(
      "((o.delivery_date <= ? AND o.delivery_date <> '') OR (o.delivery_date IS NULL AND o.shipping_method_id IN (SELECT id FROM shipping_methods WHERE code = 'INNER_EXP'))) AND o.status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING', 'SHIPPING')"
    );
    params.push(todayVn);
  }
  if (String(filters.overdue || '') === '1') {
    conds.push(OVERDUE_SQL.replace(/\b(delivery_date|status)\b/g, 'o.$1'));
    params.push(todayVn);
  }
  if (String(filters.stale_confirmation || '') === '1') {
    conds.push("o.status = 'PENDING_CONFIRMATION' AND o.created_at <= ?");
    params.push(staleCutoff);
  }
  if (String(filters.hide_price || '') === '1') {
    conds.push('o.hide_price = 1');
  }
  if (filters.delivery_slot) {
    const normSlot = String(filters.delivery_slot).replace(/[–—]/g, '-').trim();
    conds.push("REPLACE(REPLACE(COALESCE(o.delivery_time_slot, ''), '–', '-'), '—', '-') LIKE ?");
    params.push(`%${normSlot}%`);
  }
  if (filters.refund_status) {
    conds.push('o.refund_status = ?');
    params.push(String(filters.refund_status).trim().toUpperCase());
  }
  if (String(filters.return_stock_pending || '') === '1') {
    conds.push('o.return_stock_pending = 1');
  }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const orderBy =
    String(sort) === 'delivery_asc' || String(filters.urgent_today || '') === '1' || String(filters.overdue || '') === '1'
      ? "CASE WHEN o.delivery_date IS NULL OR o.delivery_date = '' THEN 1 ELSE 0 END ASC, o.delivery_date ASC, CASE WHEN o.delivery_time_slot IS NULL OR o.delivery_time_slot = '' THEN 1 ELSE 0 END ASC, o.delivery_time_slot ASC, o.created_at DESC, o.id DESC"
      : `CASE WHEN ${OVERDUE_SQL.replace(/\b(delivery_date|status)\b/g, 'o.$1')} THEN 0 ELSE 1 END ASC, o.created_at DESC, o.id DESC`;

  const [countRows] = await exec.query(
    `SELECT COUNT(*) AS total FROM orders o JOIN users u ON o.user_id = u.id ${where}`,
    params
  );
  const [rows] = await exec.query(
    `SELECT o.*, u.full_name AS customer_name, u.email AS customer_email
     FROM orders o JOIN users u ON o.user_id = u.id
     ${where}
     ORDER BY ${orderBy}
     LIMIT ${limit} OFFSET ${offset}`,
    orderBy.includes('?') ? [...params, todayVn] : params
  );
  return { total: Number(countRows[0].total || 0), rows };
}

// --- Order Items, Gift Boxes & Combos ---

async function findOrderItemsQuantities(orderId, exec = db) {
  const [rows] = await exec.query('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderItemsRaw(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderItemsWithSku(orderId, exec = db) {
  const [rows] = await exec.query(
    `SELECT oi.*, p.sku AS sku, p.sku AS product_sku
     FROM order_items oi
     LEFT JOIN products p ON oi.product_id = p.id
     WHERE oi.order_id = ?`,
    [orderId]
  );
  return rows;
}

async function insertOrderItem(
  { orderId, productId, productName, unitPrice, unitCostPrice, quantity, lineTotal, orderComboId = undefined },
  exec = db
) {
  if (orderComboId !== undefined) {
    await exec.query(
      'INSERT INTO order_items (order_id, product_id, product_name, unit_price, unit_cost_price, quantity, line_total, order_combo_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [orderId, productId, productName, unitPrice, unitCostPrice, quantity, lineTotal, orderComboId]
    );
    return;
  }
  await exec.query(
    'INSERT INTO order_items (order_id, product_id, product_name, unit_price, unit_cost_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [orderId, productId, productName, unitPrice, unitCostPrice, quantity, lineTotal]
  );
}

async function findOrderGiftBoxes(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
  return rows;
}

async function findOrderGiftBoxesWithSku(orderId, exec = db) {
  const [rows] = await exec.query(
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
  return rows;
}

async function insertOrderGiftBox(data, exec = db) {
  const [res] = await exec.query(
    `INSERT INTO order_gift_boxes (
      order_id, box_product_id, box_name, box_price, box_cost_price,
      card_product_id, card_name, card_fee, card_cost_price, card_message,
      wrap_product_id, wrap_name, wrap_fee, wrap_cost_price, quantity, total_box_price
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.orderId,
      data.boxProductId,
      data.boxName,
      data.boxPrice,
      data.boxCostPrice,
      data.cardProductId,
      data.cardName,
      data.cardFee,
      data.cardCostPrice,
      data.cardMessage,
      data.wrapProductId,
      data.wrapName,
      data.wrapFee,
      data.wrapCostPrice,
      data.quantity,
      data.totalBoxPrice,
    ]
  );
  return res.insertId;
}

async function findOrderGiftBoxItemsQuantities(orderGiftBoxId, exec = db) {
  const [rows] = await exec.query(
    'SELECT product_id, quantity FROM order_gift_box_items WHERE order_gift_box_id = ?',
    [orderGiftBoxId]
  );
  return rows;
}

async function findOrderGiftBoxItemsRaw(orderGiftBoxId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM order_gift_box_items WHERE order_gift_box_id = ?', [orderGiftBoxId]);
  return rows;
}

async function findOrderGiftBoxItemsWithSku(orderGiftBoxId, exec = db) {
  const [rows] = await exec.query(
    `SELECT ogbi.*, p.sku AS sku, p.sku AS product_sku
     FROM order_gift_box_items ogbi
     LEFT JOIN products p ON ogbi.product_id = p.id
     WHERE ogbi.order_gift_box_id = ?`,
    [orderGiftBoxId]
  );
  return rows;
}

async function insertOrderGiftBoxItem({ orderGiftBoxId, productId, productName, unitPrice, unitCostPrice, quantity }, exec = db) {
  await exec.query(
    'INSERT INTO order_gift_box_items (order_gift_box_id, product_id, product_name, unit_price, unit_cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?)',
    [orderGiftBoxId, productId, productName, unitPrice, unitCostPrice, quantity]
  );
}

async function findOrderCombosQuantities(orderId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, combo_id, quantity, card_product_id FROM order_combos WHERE order_id = ?',
    [orderId]
  );
  return rows;
}

async function findOrderCombosRaw(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM order_combos WHERE order_id = ?', [orderId]);
  return rows;
}

async function insertOrderCombo(data, exec = db) {
  const [res] = await exec.query(
    `INSERT INTO order_combos (order_id, combo_id, combo_name, unit_price, quantity, card_message, line_total, card_product_id, card_name, card_cost_price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.orderId,
      data.comboId,
      data.comboName,
      data.unitPrice,
      data.quantity,
      data.cardMessage,
      data.lineTotal,
      data.cardProductId,
      data.cardName,
      data.cardCostPrice,
    ]
  );
  return res.insertId;
}

async function findOrderComboItemsQuantities(orderComboId, exec = db) {
  const [rows] = await exec.query(
    'SELECT product_id, quantity FROM order_combo_items WHERE order_combo_id = ?',
    [orderComboId]
  );
  return rows;
}

async function findOrderComboItemsWithSku(orderComboId, exec = db) {
  const [rows] = await exec.query(
    `SELECT oci.*, p.sku AS sku, p.sku AS product_sku
     FROM order_combo_items oci
     LEFT JOIN products p ON oci.product_id = p.id
     WHERE oci.order_combo_id = ?`,
    [orderComboId]
  );
  return rows;
}

async function insertOrderComboItem({ orderComboId, productId, productName, unitPrice, unitCostPrice, quantity }, exec = db) {
  await exec.query(
    'INSERT INTO order_combo_items (order_combo_id, product_id, product_name, unit_price, unit_cost_price, quantity) VALUES (?, ?, ?, ?, ?, ?)',
    [orderComboId, productId, productName, unitPrice, unitCostPrice, quantity]
  );
}

async function findCardMessageLine(kind, lineId, orderId, exec = db) {
  const table = CARD_MESSAGE_TABLES[kind];
  if (!table) return null;
  const [rows] = await exec.query(`SELECT * FROM ${table} WHERE id = ? AND order_id = ?`, [lineId, orderId]);
  return rows[0] || null;
}

async function updateOrderComboCard({ lineId, cardProductId, cardName, cardCostPrice }, exec = db) {
  await exec.query(
    'UPDATE order_combos SET card_product_id = ?, card_name = ?, card_cost_price = ? WHERE id = ?',
    [cardProductId, cardName, cardCostPrice, lineId]
  );
}

async function updateCardMessage(kind, lineId, message, exec = db) {
  const table = CARD_MESSAGE_TABLES[kind];
  if (!table) throw new Error(`Invalid card message kind: ${kind}`);
  await exec.query(`UPDATE ${table} SET card_message = ? WHERE id = ?`, [message, lineId]);
}

// --- Order Status History ---

async function insertStatusHistory({ orderId, status, locationNote, changedBy = undefined }, exec = db) {
  if (changedBy !== undefined) {
    await exec.query(
      'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
      [orderId, status, locationNote, changedBy]
    );
    return;
  }
  await exec.query(
    'INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)',
    [orderId, status, locationNote]
  );
}

async function findStatusHistoryWithUsers(orderId, exec = db) {
  const [rows] = await exec.query(
    `SELECT h.*, u.full_name AS changed_by_name, u.role AS changed_by_role FROM order_status_history h
     LEFT JOIN users u ON h.changed_by = u.id WHERE h.order_id = ? ORDER BY h.created_at ASC, h.id ASC`,
    [orderId]
  );
  return rows;
}

// --- Admin Notifications & Action Queues ---

async function insertAdminNotification({ type, orderId, orderCode, title, message, totalAmount }, exec = db) {
  await exec.query(
    `INSERT INTO admin_notifications (type, order_id, order_code, title, message, total_amount, is_read)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    [type, orderId, orderCode, title, message, totalAmount]
  );
}

async function getNotificationUnreadCount(exec = db) {
  const [rows] = await exec.query('SELECT COUNT(*) AS unread_count FROM admin_notifications WHERE is_read = 0');
  return Number(rows[0]?.unread_count || 0);
}

async function getNotificationUnreadCountsByType(exec = db) {
  const [rows] = await exec.query(
    'SELECT type, COUNT(*) AS cnt FROM admin_notifications WHERE is_read = 0 GROUP BY type'
  );
  return rows;
}

async function listRecentNotifications(limit, exec = db) {
  const [rows] = await exec.query(
    `SELECT id, type, order_id, order_code, title, message, total_amount, is_read, created_at
     FROM admin_notifications
     ORDER BY id DESC
     LIMIT ${limit}`
  );
  return rows;
}

async function getAdminActionQueueCounts({ todayVn, staleCutoff }, exec = db) {
  const [[orderQueue], [returnQueue], [reviewQueue], [stockQueue]] = (
    await Promise.all([
      exec.query(
        `SELECT COUNT(CASE WHEN status = 'PENDING_CONFIRMATION' THEN 1 END) AS pending_confirmation,
                COUNT(CASE WHEN refund_status = 'PENDING_REFUND' THEN 1 END) AS pending_refund,
                COUNT(CASE WHEN return_stock_pending = 1 THEN 1 END) AS return_stock_pending,
                COUNT(CASE WHEN ${OVERDUE_SQL} THEN 1 END) AS overdue,
                COUNT(CASE WHEN status = 'PENDING_CONFIRMATION' AND created_at <= ? THEN 1 END) AS stale_confirmation
         FROM orders WHERE is_simulated = 0`,
        [todayVn, staleCutoff]
      ),
      exec.query(
        `SELECT COUNT(*) AS n FROM return_requests rr JOIN orders o ON rr.order_id = o.id LEFT JOIN orders ro ON rr.replacement_order_id = ro.id
         WHERE o.is_simulated = 0 AND (rr.status IN ('PENDING', 'APPROVED')
           OR (rr.status = 'REPLACED' AND (ro.status = 'CANCELLED' OR (ro.status = 'DELIVERY_FAILED' AND ro.return_stock_pending = 0))))`
      ),
      exec.query(
        `SELECT COUNT(*) AS n FROM reviews r JOIN orders o ON r.order_id = o.id
         WHERE o.is_simulated = 0 AND r.rating <= 3 AND (r.admin_reply IS NULL OR r.admin_reply = '')`
      ),
      exec.query('SELECT COUNT(*) AS n FROM products WHERE is_active = 1 AND stock <= COALESCE(low_stock_threshold, 5)'),
    ])
  ).map(([queueRows]) => queueRows);

  return { orderQueue, returnQueue, reviewQueue, stockQueue };
}

async function markAllNotificationsRead(exec = db) {
  await exec.query('UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0');
}

async function markNotificationReadById(notifId, exec = db) {
  const [res] = await exec.query('UPDATE admin_notifications SET is_read = 1 WHERE id = ?', [notifId]);
  return res.affectedRows;
}

// --- Carts & Cart Items ---

async function findCartByUserId(userId, exec = db) {
  const [rows] = await exec.query('SELECT id FROM carts WHERE user_id = ?', [userId]);
  return rows[0] || null;
}

async function ensureUserCart(userId, exec = db) {
  await exec.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [userId]);
}

async function deleteCartItemsByIds(cartId, ids, exec = db) {
  if (!ids.length) return;
  await exec.query(
    `DELETE FROM cart_items WHERE cart_id = ? AND id IN (${ids.map(() => '?').join(', ')})`,
    [cartId, ...ids]
  );
}

async function deleteAllCartItems(cartId, exec = db) {
  await exec.query('DELETE FROM cart_items WHERE cart_id = ?', [cartId]);
}

async function findCartProductItem(cartId, productId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id, quantity FROM cart_items WHERE cart_id = ? AND item_kind = 'product' AND product_id = ?",
    [cartId, productId]
  );
  return rows[0] || null;
}

async function updateCartItemQuantity(cartItemId, quantity, exec = db) {
  await exec.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [quantity, cartItemId]);
}

async function insertCartProductItem(cartId, productId, quantity, exec = db) {
  await exec.query(
    "INSERT INTO cart_items (cart_id, item_kind, product_id, quantity) VALUES (?, 'product', ?, ?)",
    [cartId, productId, quantity]
  );
}

async function insertCartComboItem({ cartId, comboId, quantity, cardMessage, upgradesJson }, exec = db) {
  await exec.query(
    "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message, upgrades_json) VALUES (?, 'combo', ?, ?, ?, ?)",
    [cartId, comboId, quantity, cardMessage, upgradesJson]
  );
}

async function insertCartCustomBoxItem({ cartId, quantity, boxConfigJson }, exec = db) {
  await exec.query(
    "INSERT INTO cart_items (cart_id, item_kind, quantity, box_config_json) VALUES (?, 'custom_box', ?, ?)",
    [cartId, quantity, boxConfigJson]
  );
}

// --- User Addresses ---

async function findUserAddresses(userId, exec = db) {
  const [rows] = await exec.query('SELECT province, district, ward, street FROM user_addresses WHERE user_id = ?', [userId]);
  return rows;
}

async function insertUserAddress(
  { userId, label, recipientName, recipientPhone, province, district, ward, street, isDefault },
  exec = db
) {
  await exec.query(
    `INSERT INTO user_addresses (user_id, label, recipient_name, recipient_phone, province, district, ward, street, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, label, recipientName, recipientPhone, province, district, ward, street, isDefault]
  );
}

// --- Return Requests & Reviews (read-only for order detail) ---

async function findReturnRequestsByOrderId(orderId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM return_requests WHERE order_id = ? ORDER BY id DESC', [orderId]);
  return rows;
}

async function findReviewsByOrderId(orderId, exec = db) {
  const [rows] = await exec.query(
    `SELECT id, product_id, combo_id, rating, packaging_rating, comment, image_url, image_urls_json, admin_reply, edit_count, created_at
     FROM reviews WHERE order_id = ?`,
    [orderId]
  );
  return rows;
}

module.exports = {
  lockProductById,
  deductProductStock,
  addProductStock,
  insertInventoryLog,
  findActiveProductById,
  findProductBasicById,
  findActiveUpgradeProductById,
  findActiveComboById,
  findComboBasicById,
  findComboCardProductId,
  findComboItemsWithProductDetails,
  findComboItemsQuantities,
  findComboItemsWithSku,
  lockVoucherByCode,
  lockVoucherById,
  findUserVoucher,
  restoreUserVoucher,
  restoreVoucherUsage,
  incrementVoucherUsage,
  incrementUserVoucherUsage,
  findShippingMethodById,
  findById,
  lockById,
  lockStockRestoreState,
  markStockRestored,
  findPendingUnpaidVnpayCandidates,
  lockPendingPaymentById,
  markPaymentFailed,
  findByUserIdAndIdempotencyKey,
  createOrder,
  findByUserId,
  findLinkedOrders,
  updateOrderToVnpayPaid,
  markOrderPaidPendingRefund,
  markOrderConfirmedPaid,
  updateAdminOrderStatus,
  confirmReturnStockReceipt,
  updateOrderRedelivery,
  updateOrderField,
  completeOrderRefund,
  switchOrderToCod,
  cancelOrder,
  updateRefundBank,
  findAdminOrders,
  findOrderItemsQuantities,
  findOrderItemsRaw,
  findOrderItemsWithSku,
  insertOrderItem,
  findOrderGiftBoxes,
  findOrderGiftBoxesWithSku,
  insertOrderGiftBox,
  findOrderGiftBoxItemsQuantities,
  findOrderGiftBoxItemsRaw,
  findOrderGiftBoxItemsWithSku,
  insertOrderGiftBoxItem,
  findOrderCombosQuantities,
  findOrderCombosRaw,
  insertOrderCombo,
  findOrderComboItemsQuantities,
  findOrderComboItemsWithSku,
  insertOrderComboItem,
  findCardMessageLine,
  updateOrderComboCard,
  updateCardMessage,
  insertStatusHistory,
  findStatusHistoryWithUsers,
  insertAdminNotification,
  getNotificationUnreadCount,
  getNotificationUnreadCountsByType,
  listRecentNotifications,
  getAdminActionQueueCounts,
  markAllNotificationsRead,
  markNotificationReadById,
  findCartByUserId,
  ensureUserCart,
  deleteCartItemsByIds,
  deleteAllCartItems,
  findCartProductItem,
  updateCartItemQuantity,
  insertCartProductItem,
  insertCartComboItem,
  insertCartCustomBoxItem,
  findUserAddresses,
  insertUserAddress,
  findReturnRequestsByOrderId,
  findReviewsByOrderId,
};
