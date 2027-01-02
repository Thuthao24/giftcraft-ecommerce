const crypto = require('crypto');
const db = require('../backend/src/config/db');
const orderRepo = require('../backend/src/modules/order/order.repository');
const { dbTimeToMs } = require('../backend/src/utils/sanitize');

const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * 3600 * 1000;
const SAMPLE_SPREAD_DAYS = 29;
const SAMPLE_ACTIVE_DAYS = { SHIPPING: 5, PACKING: 3, CONFIRMED: 2 };
const SAMPLE_STATUSES = ['COMPLETED', 'COMPLETED', 'COMPLETED', 'SHIPPING', 'PACKING', 'CONFIRMED', 'CANCELLED'];
const MAX_SAMPLE_REVIEWS = 80;
const SAMPLE_NOTES = {
  COMPLETED: 'Đã giao hàng thành công cho người nhận.',
  SHIPPING: 'Đã bàn giao cho GHN, đơn đang trên đường giao.',
  PACKING: 'Shop đang đóng gói hàng.',
  CONFIRMED: 'Shop đã xác nhận đơn.',
  CANCELLED: 'Đơn hàng đã hủy.',
};
// Wording used by databases seeded before the sample orders carried their customer's own details
const OLD_RECIPIENT = 'Người nhận mẫu';
const OLD_ADDRESS = 'TP. Thủ Đức, TP.HCM';
const oldNote = (status) => `Cập nhật tự động dữ liệu mô phỏng (${status})`;
const CARD_MESSAGES = [
  'Chúc bạn sinh nhật thật vui và nhiều niềm vui!',
  'Cảm ơn bạn đã luôn ở bên cạnh mình.',
  'Chúc mừng tốt nghiệp, chặng đường mới thật rực rỡ nhé!',
  'Chúc anh chị một năm mới bình an và hạnh phúc.',
  'Món quà nhỏ gửi người mình thương.',
];
const REVIEW_COMMENTS = [
  'Hộp quà đóng gói siêu chắc chắn, mùi nến thơm rất dễ chịu!',
  'Giao hàng nhanh, thiệp viết đẹp đúng nội dung mình đặt.',
  'Sản phẩm giống hình 100%, người yêu mình rất thích!',
  'Đóng gói chống sốc cẩn thận, sẽ ủng hộ GiftCraft tiếp.',
  'Giá hợp lý, tự chọn từng món trong hộp rất tiện lợi.',
];

const toSqlUtc = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const vnDayNumber = (ms) => Math.floor((ms + VN_OFFSET_MS) / DAY_MS);
const sampleStatus = (i) => SAMPLE_STATUSES[i % SAMPLE_STATUSES.length];
const sampleCode = (prefix, i) => `${prefix}-SIM-${String(i).padStart(4, '0')}`;

// Repeatable 0..1 value, so every run gives the same sample data
function sampleRatio(key) {
  return crypto.createHash('sha256').update(String(key)).digest().readUInt32BE(0) / 2 ** 32;
}

const pick = (list, key) => list[Math.floor(sampleRatio(key) * list.length)];

// 09:00-20:59 Vietnam time, N Vietnam calendar days ago
function sampleTimeMs(daysAgo, key, nowMs) {
  const vnMidnight = vnDayNumber(nowMs) * DAY_MS - VN_OFFSET_MS;
  return vnMidnight - daysAgo * DAY_MS + 9 * 3600 * 1000 + Math.floor(sampleRatio(key) * 12 * 3600) * 1000;
}

// Sample customers joined before their first sample order
const sampleJoinedAt = (nowMs) => toSqlUtc(sampleTimeMs(SAMPLE_SPREAD_DAYS + 2, 'joined', nowMs));

// Sample orders cover the last 30 days and always end before today: finished and cancelled ones are spread out,
// orders still being handled stay recent so none looks forgotten for weeks
function buildSampleOrderSchedule(count, nowMs = Date.now()) {
  const seenByStatus = {};
  const schedule = [];
  for (let i = 1; i <= count; i++) {
    const status = sampleStatus(i);
    const nth = seenByStatus[status] || 0;
    seenByStatus[status] = nth + 1;
    const span = SAMPLE_ACTIVE_DAYS[status] || SAMPLE_SPREAD_DAYS;
    // The first two rounds fill every day, the rest land unevenly like real sales
    const offset = nth < span * 2 ? nth % span : Math.floor(sampleRatio(`day-${i}`) * span);
    const lastDay = 1 + offset;
    const createdMs = sampleTimeMs(status === 'COMPLETED' ? lastDay + 1 : lastDay, `created-${i}`, nowMs);
    const updatedMs = status === 'COMPLETED' ? sampleTimeMs(lastDay, `completed-${i}`, nowMs) : createdMs + 30 * 60 * 1000;
    schedule.push({
      i,
      status,
      createdMs,
      updatedMs,
      createdAt: toSqlUtc(createdMs),
      updatedAt: toSqlUtc(updatedMs),
      completedAt: status === 'COMPLETED' ? toSqlUtc(updatedMs) : null,
      reviewedAt: toSqlUtc(updatedMs + 2 * 3600 * 1000),
    });
  }
  return schedule;
}

// Names, prices and costs always come from the database, like a real order
async function loadSampleCatalog(exec = db) {
  const [products] = await exec.query(
    `SELECT id, name, item_type, price, cost_price, capacity_units, max_capacity
     FROM products WHERE sku BETWEEN 'SP001' AND 'SP080' ORDER BY sku`
  );
  const [combos] = await exec.query("SELECT id, name, price FROM combos WHERE code BETWEEN 'CB01' AND 'CB15' ORDER BY code");
  const [comboItems] = await exec.query('SELECT combo_id, product_id, quantity FROM combo_items ORDER BY id');
  const byId = new Map(products.map((p) => [Number(p.id), { ...p, price: Number(p.price), cost_price: Number(p.cost_price || 0) }]));
  const ofType = (type) => [...byId.values()].filter((p) => p.item_type === type);
  return {
    gifts: ofType('gift'),
    boxes: ofType('box').sort((a, b) => Number(a.max_capacity) - Number(b.max_capacity)),
    cards: ofType('card'),
    wraps: ofType('wrap'),
    combos: combos
      .map((c) => {
        const own = comboItems.filter((ci) => Number(ci.combo_id) === Number(c.id));
        return { id: c.id, name: c.name, price: Number(c.price), items: own.map((ci) => ({ product: byId.get(Number(ci.product_id)), quantity: Number(ci.quantity) })) };
      })
      // An admin may have rebuilt a combo with goods outside the sample catalog
      .filter((c) => c.items.length && c.items.every((it) => it.product)),
  };
}

// About 45% single gifts, 35% self-designed boxes and 20% ready-made boxes. Every order keeps gift number i,
// so a sample review always matches something in its order.
function buildSampleOrder(i, catalog) {
  const main = catalog.gifts[i % catalog.gifts.length];
  const kind = sampleRatio(`kind-${i}`);
  const matchingCombos = catalog.combos.filter((c) => c.items.some((it) => it.product.id === main.id));
  const draft = { mainProductId: main.id, single: null, box: null, combo: null };

  if (kind < 0.35 && catalog.boxes.length) {
    const items = [main];
    const roomiest = Number(catalog.boxes[catalog.boxes.length - 1].max_capacity);
    let used = Number(main.capacity_units);
    for (let k = 0; k < (sampleRatio(`size-${i}`) < 0.5 ? 1 : 2); k++) {
      const extra = pick(catalog.gifts, `extra-${i}-${k}`);
      if (items.includes(extra) || used + Number(extra.capacity_units) > roomiest) continue;
      items.push(extra);
      used += Number(extra.capacity_units);
    }
    const fitting = catalog.boxes.filter((b) => Number(b.max_capacity) >= used);
    if (fitting.length) {
      const box = pick(fitting.slice(0, 4), `box-${i}`);
      const card = sampleRatio(`has-card-${i}`) < 0.8 ? pick(catalog.cards, `card-${i}`) || null : null;
      const wrap = sampleRatio(`has-wrap-${i}`) < 0.6 ? pick(catalog.wraps, `wrap-${i}`) || null : null;
      const total = [box, card, wrap, ...items].reduce((sum, p) => sum + (p ? p.price : 0), 0);
      draft.box = { box, card, wrap, items, total, message: card ? pick(CARD_MESSAGES, `message-${i}`) : '' };
    }
  } else if (kind < 0.75 && matchingCombos.length) {
    draft.combo = pick(matchingCombos, `combo-${i}`);
  }
  if (!draft.box && !draft.combo) {
    const quantity = (i % 2) + 1;
    draft.single = { product: main, quantity, lineTotal: main.price * quantity };
  }

  draft.subtotal = draft.box?.total ?? draft.combo?.price ?? draft.single.lineTotal;
  draft.shippingFee = draft.subtotal >= 500000 ? 0 : 20000;
  draft.shippingSubsidy = 20000 - draft.shippingFee;
  draft.total = draft.subtotal + draft.shippingFee;
  return draft;
}

async function insertSampleContents(exec, orderId, { single, box, combo }) {
  if (single) {
    const p = single.product;
    await orderRepo.insertOrderItem(
      { orderId, productId: p.id, productName: p.name, unitPrice: p.price, unitCostPrice: p.cost_price, quantity: single.quantity, lineTotal: single.lineTotal },
      exec
    );
  }
  if (box) {
    const orderGiftBoxId = await orderRepo.insertOrderGiftBox(
      {
        orderId,
        boxProductId: box.box.id,
        boxName: box.box.name,
        boxPrice: box.box.price,
        boxCostPrice: box.box.cost_price,
        cardProductId: box.card?.id ?? null,
        cardName: box.card?.name ?? null,
        cardFee: box.card?.price ?? 0,
        cardCostPrice: box.card?.cost_price ?? 0,
        cardMessage: box.message,
        wrapProductId: box.wrap?.id ?? null,
        wrapName: box.wrap?.name ?? null,
        wrapFee: box.wrap?.price ?? 0,
        wrapCostPrice: box.wrap?.cost_price ?? 0,
        quantity: 1,
        totalBoxPrice: box.total,
      },
      exec
    );
    for (const p of box.items) {
      await orderRepo.insertOrderGiftBoxItem(
        { orderGiftBoxId, productId: p.id, productName: p.name, unitPrice: p.price, unitCostPrice: p.cost_price, quantity: 1 },
        exec
      );
    }
  }
  if (combo) {
    const orderComboId = await orderRepo.insertOrderCombo(
      { orderId, comboId: combo.id, comboName: combo.name, unitPrice: combo.price, quantity: 1, cardMessage: '', lineTotal: combo.price, cardProductId: null, cardName: null, cardCostPrice: 0 },
      exec
    );
    for (const { product: p, quantity } of combo.items) {
      await orderRepo.insertOrderComboItem(
        { orderComboId, productId: p.id, productName: p.name, unitPrice: p.price, unitCostPrice: p.cost_price, quantity },
        exec
      );
    }
  }
}

async function seedSampleOrders({ count, customerIds, nowMs = Date.now() }, exec = db) {
  const catalog = await loadSampleCatalog(exec);
  const [customerRows] = await exec.query("SELECT id, full_name, phone, default_address FROM users WHERE role = 'customer'");
  const customers = new Map(customerRows.map((c) => [Number(c.id), c]));
  let reviews = 0;
  for (const { i, status, createdAt, updatedAt, completedAt, reviewedAt } of buildSampleOrderSchedule(count, nowMs)) {
    const draft = buildSampleOrder(i, catalog);
    const userId = customerIds[i % customerIds.length];
    const customer = customers.get(Number(userId));
    const payMethod = i % 2 === 0 ? 'VNPAY' : 'COD';
    const payStatus = status === 'COMPLETED' ? 'PAID' : status === 'CANCELLED' ? 'FAILED' : payMethod === 'VNPAY' ? 'PAID' : 'UNPAID';

    const [oRes] = await exec.query(
      `INSERT INTO orders (order_code, user_id, status, payment_method, payment_status, shipping_method_id, shipping_method_name, subtotal, discount_amount, shipping_fee, shipping_subsidy, total_amount, recipient_name, recipient_phone, shipping_address, carrier_name, tracking_code, completed_at, created_at, updated_at, is_simulated)
       VALUES (?, ?, ?, ?, ?, 1, 'Giao tiêu chuẩn nội thành TP.HCM', ?, 0, ?, ?, ?, ?, ?, ?, 'GHN', ?, ?, ?, ?, 1)`,
      [sampleCode('GC', i), userId, status, payMethod, payStatus, draft.subtotal, draft.shippingFee, draft.shippingSubsidy, draft.total, customer.full_name, customer.phone, customer.default_address, sampleCode('GHN', i), completedAt, createdAt, updatedAt]
    );
    const orderId = oRes.insertId;
    await insertSampleContents(exec, orderId, draft);
    await exec.query(
      `INSERT INTO payments (order_id, txn_ref, provider, amount, status, response_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId, sampleCode('TXN', i), payMethod, draft.total, payStatus === 'PAID' ? 'SUCCESS' : payStatus === 'FAILED' ? 'FAILED' : 'PENDING', payStatus === 'PAID' ? '00' : '99', createdAt, updatedAt]
    );
    await exec.query(
      `INSERT INTO order_status_history (order_id, status, location_note, created_at) VALUES (?, ?, ?, ?)`,
      [orderId, status, SAMPLE_NOTES[status], updatedAt]
    );
    if (status === 'COMPLETED' && reviews < MAX_SAMPLE_REVIEWS) {
      await exec.query(
        `INSERT IGNORE INTO reviews (user_id, order_id, product_id, combo_id, rating, comment, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'VISIBLE', ?)`,
        [userId, orderId, draft.mainProductId, draft.combo?.id ?? null, reviews % 5 === 0 ? 4 : 5, REVIEW_COMMENTS[reviews % REVIEW_COMMENTS.length], reviewedAt]
      );
      reviews += 1;
    }
  }
}

// Gives older sample orders their customer's own name, phone and address, and the same notes a real order has
async function relabelSampleOrders(tx) {
  const customerValue = (column, fallback) => `COALESCE((SELECT NULLIF(u.${column}, '') FROM users u WHERE u.id = orders.user_id), ${fallback})`;
  await tx.query(
    `UPDATE orders
     SET shipping_address = CASE WHEN shipping_address = ? THEN ${customerValue('default_address', 'shipping_address')} ELSE shipping_address END,
         recipient_phone = ${customerValue('phone', 'recipient_phone')},
         recipient_name = ${customerValue('full_name', 'recipient_name')},
         updated_at = updated_at
     WHERE is_simulated = 1 AND recipient_name = ?`,
    [OLD_ADDRESS, OLD_RECIPIENT]
  );
  for (const [status, note] of Object.entries(SAMPLE_NOTES)) {
    await tx.query('UPDATE order_status_history SET location_note = ? WHERE status = ? AND location_note = ?', [note, status, oldNote(status)]);
  }
}

// Runs at startup: keeps the sample orders inside the last 30 days, and turns older single-gift samples into the current
// mix of boxes once. Real orders, and sample orders somebody already handled, are never touched.
async function refreshSampleOrders({ nowMs = Date.now() } = {}) {
  return db.withTransaction(async (tx) => {
    await relabelSampleOrders(tx);
    const [rows] = await tx.query(
      `SELECT o.id, o.order_code, o.status, o.created_at,
              (SELECT COUNT(*) FROM return_requests rr WHERE rr.order_id = o.id) AS return_count
       FROM orders o WHERE o.is_simulated = 1 AND o.order_code LIKE 'GC-SIM-%' ORDER BY o.order_code`
    );
    const samples = rows
      .map((r) => ({ id: r.id, i: Number(r.order_code.slice(7)), status: r.status, createdMs: dbTimeToMs(r.created_at), returns: Number(r.return_count) }))
      .filter((r) => r.status === sampleStatus(r.i) && !r.returns);
    if (!samples.length) return { updated: 0, rebuilt: false };

    const [boxes] = await tx.query(
      `SELECT COUNT(*) AS n FROM order_gift_boxes b JOIN orders o ON b.order_id = o.id
       WHERE o.is_simulated = 1 AND o.order_code LIKE 'GC-SIM-%'`
    );
    const rebuild = Number(boxes[0].n) === 0;
    const newestDay = Math.max(...samples.map((s) => vnDayNumber(s.createdMs)));
    if (!rebuild && newestDay === vnDayNumber(nowMs) - 1) return { updated: 0, rebuilt: false };

    const catalog = rebuild ? await loadSampleCatalog(tx) : null;
    const schedule = new Map(buildSampleOrderSchedule(Math.max(...samples.map((s) => s.i)), nowMs).map((s) => [s.i, s]));
    for (const { id, i } of samples) {
      const { createdAt, updatedAt, completedAt, reviewedAt } = schedule.get(i);
      if (rebuild) {
        const draft = buildSampleOrder(i, catalog);
        await tx.query('DELETE FROM order_items WHERE order_id = ?', [id]);
        await insertSampleContents(tx, id, draft);
        await tx.query('UPDATE orders SET subtotal = ?, shipping_fee = ?, shipping_subsidy = ?, total_amount = ? WHERE id = ?', [draft.subtotal, draft.shippingFee, draft.shippingSubsidy, draft.total, id]);
        await tx.query('UPDATE payments SET amount = ? WHERE order_id = ?', [draft.total, id]);
        if (draft.combo) await tx.query('UPDATE reviews SET combo_id = ? WHERE order_id = ?', [draft.combo.id, id]);
      }
      await tx.query('UPDATE orders SET created_at = ?, updated_at = ?, completed_at = ? WHERE id = ?', [createdAt, updatedAt, completedAt, id]);
      await tx.query('UPDATE payments SET created_at = ?, updated_at = ? WHERE order_id = ?', [createdAt, updatedAt, id]);
      await tx.query('UPDATE order_status_history SET created_at = ? WHERE order_id = ?', [updatedAt, id]);
      if (completedAt) await tx.query('UPDATE reviews SET created_at = ? WHERE order_id = ?', [reviewedAt, id]);
    }
    await tx.query("UPDATE users SET created_at = ? WHERE email LIKE 'sim_user_%@giftcraft.demo' OR email = 'khachhang@giftcraft.vn'", [sampleJoinedAt(nowMs)]);
    return { updated: samples.length, rebuilt: rebuild };
  });
}

module.exports = { buildSampleOrderSchedule, seedSampleOrders, refreshSampleOrders, sampleJoinedAt };
