process.env.NODE_ENV = 'test';
// Set TEST_DB_CLIENT=mysql + DB_NAME=<empty throwaway database> to run the same suite against MySQL
process.env.DB_CLIENT = process.env.TEST_DB_CLIENT || 'sqlite';
if (process.env.DB_CLIENT === 'mysql' && !/test/i.test(process.env.DB_NAME || '')) {
  throw new Error('Refusing to run tests on MySQL unless DB_NAME contains "test".');
}
process.env.SQLITE_PATH = ':memory:';
process.env.ADMIN_INITIAL_PASSWORD = 'Admin@123';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const app = require('../src/app');
const db = require('../src/config/db');
const vnpay = require('../src/utils/vnpay');
const mailer = require('../src/utils/mailer');
const { seedDatabase } = require('../../database/seed');
const { buildSampleOrderSchedule, refreshSampleOrders } = require('../../database/sample_orders');

// Dates stay valid no matter when the suite runs
function vnDate(daysAhead) {
  return new Date(Date.now() + 7 * 3600 * 1000 + daysAhead * 86400 * 1000).toISOString().slice(0, 10);
}

// SHIPPING requires a real tracking code (FIX-09)
function statusBody(status) {
  return status === 'SHIPPING' ? { status, carrier_name: 'GHN', tracking_code: 'GHN-TEST-01' } : { status };
}

let server;
let baseUrl;
let adminToken;
let customerToken;
let secondCustomerToken;

async function req(method, path, { body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text, headers: res.headers };
}

async function backdateOrder(orderId, minutes) {
  const past = new Date(Date.now() - minutes * 60000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE orders SET created_at = ? WHERE id = ?', [past, orderId]);
}

async function registerWithGmailOtp(payload) {
  const fullPayload = { phone: '0901234567', ...payload };
  const reqOtp = await req('POST', '/api/auth/register/request-otp', { body: fullPayload });
  assert.equal(reqOtp.status, 200, `request-otp failed: ${reqOtp.text}`);
  assert.equal(reqOtp.json.data.otp_code, undefined, 'HTTP response must never expose raw OTP');
  const mail = mailer.getLastTestEmail(fullPayload.email);
  assert.ok(mail && /^\d{6}$/.test(mail.otpCode), 'Expected 6-digit OTP captured in test outbox');
  return req('POST', '/api/auth/register/verify-otp', {
    body: { email: fullPayload.email, otp_code: mail.otpCode },
  });
}

test.before(async () => {
  mailer.clearTestEmails();
  await seedDatabase({ silent: true, simulatedOrdersCount: 30, simulatedUsersCount: 10 });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const aLogin = await req('POST', '/api/auth/login', {
    body: { email: 'admin@giftcraft.vn', password: 'Admin@123' },
  });
  assert.equal(aLogin.status, 200);
  adminToken = aLogin.json.data.token;

  const cLogin = await req('POST', '/api/auth/login', {
    body: { email: 'khachhang@giftcraft.vn', password: 'Customer@123' },
  });
  assert.equal(cLogin.status, 200);
  customerToken = cLogin.json.data.token;

  const reg2 = await registerWithGmailOtp({
    full_name: 'Trần Gia Bảo',
    email: 'giabao@test.vn',
    password: 'Password123',
    phone: '0911222333',
    default_address: 'Quận 3, TP.HCM',
  });
  assert.equal(reg2.status, 201);
  assert.equal(reg2.json.data.user.email_verified, true);
  secondCustomerToken = reg2.json.data.token;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await db.closeDb();
});

test('TC01 & TC02: Auth register, login, and reject invalid password', async () => {
  const bad = await req('POST', '/api/auth/login', {
    body: { email: 'khachhang@giftcraft.vn', password: 'WrongPassword!' },
  });
  assert.equal(bad.status, 401);

  const me = await req('GET', '/api/auth/me', { token: customerToken });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.email, 'khachhang@giftcraft.vn');
  assert.equal(me.json.data.password_hash, undefined);
});

test('TC03: RBAC blocks customer from Admin endpoints (HTTP 403)', async () => {
  const res = await req('GET', '/api/admin/analytics/dashboard', { token: customerToken });
  assert.equal(res.status, 403);
});

test('TC04 & TC05: Catalog has 6 active categories, 40 synced Google Sheet gifts + 20 packaging items, search & multi-filter work', async () => {
  const cats = await req('GET', '/api/categories');
  assert.equal(cats.status, 200);
  assert.equal(cats.json.data.length, 8);

  const allProds = await req('GET', '/api/products?limit=100');
  assert.equal(allProds.json.pagination.total, 80);

  const realGifts = await req('GET', '/api/products?item_type=gift&limit=100');
  assert.equal(realGifts.json.pagination.total, 60);

  const search = await req('GET', '/api/products?q=Lavender&max_price=250000');
  assert.equal(search.status, 200);
  assert.ok(search.json.data.length >= 1);
  assert.ok(search.json.data.every((p) => Number(p.price) <= 250000));
});

test('TC06–TC10: Gift Box Builder validates capacity, 100-char card limit, and exact pricing', async () => {
  const opts = await req('GET', '/api/giftbox/options');
  assert.equal(opts.status, 200);
  const smallBox = opts.json.data.boxes[0]; // max_capacity = 6, price = 35000
  const card = opts.json.data.cards[0]; // 10000
  const wrap = opts.json.data.wraps[0]; // 12000
  const gift1 = opts.json.data.gifts[0]; // cap 3, price 89000
  const gift2 = opts.json.data.gifts[10]; // cap 2, price 125000

  // TC06 & TC09: Valid box within capacity
  const ok = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: smallBox.id,
      items: [
        { product_id: gift1.id, quantity: 1 },
        { product_id: gift2.id, quantity: 1 },
      ],
      card_product_id: card.id,
      card_message: 'Chúc mừng sinh nhật thật vui vẻ nhé!',
      wrap_product_id: wrap.id,
    },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.used_capacity, 5);
  assert.equal(ok.json.data.remaining_capacity, 1);
  assert.equal(ok.json.data.total_box_price, smallBox.price + gift1.price + gift2.price + card.price + wrap.price);

  // TC07: Exceed capacity (3*3 = 9 > 6)
  const overCap = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: smallBox.id,
      items: [{ product_id: gift1.id, quantity: 3 }],
    },
  });
  assert.equal(overCap.status, 400);

  // TC10: Exceed 100 chars card message
  const overMsg = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: smallBox.id,
      items: [{ product_id: gift1.id, quantity: 1 }],
      card_product_id: card.id,
      card_message: 'A'.repeat(101),
    },
  });
  assert.equal(overMsg.status, 400);
});

test('TC11 & TC12: Rule-based Gift Recommendation respects budget and empty hint', async () => {
  const sug = await req('POST', '/api/recommendations/suggest', {
    body: { recipient: 'Người yêu', occasion: 'Valentine', hobby: 'Lãng mạn', budget_max: 200000 },
  });
  assert.equal(sug.status, 200);
  assert.ok(sug.json.data.suggestions.length > 0);
  assert.ok(sug.json.data.suggestions.every((s) => s.price <= 200000));

  // The catalog uses the same words customers pick from, so no gift is left out because of a synonym
  const synonyms = ['Lễ tốt nghiệp', 'Lễ tình nhân', 'Quà cảm ơn', 'Tri ân', 'Ban bè', 'Bạn thân', 'Đáng yêu', 'Vintage hoài cổ'];
  const [tagged] = await db.query('SELECT sku, occasions, recipients, hobbies FROM products');
  const missed = tagged.filter((p) => [p.occasions, p.recipients, p.hobbies].join(',').split(',').some((t) => synonyms.includes(t.trim())));
  assert.deepEqual(missed.map((p) => p.sku), []);

  const low = await req('POST', '/api/recommendations/suggest', {
    body: { recipient: 'Bạn bè', occasion: 'Sinh nhật', budget_max: 5000 },
  });
  assert.equal(low.status, 200);
  assert.equal(low.json.data.suggestions.length, 0);
  assert.ok(low.json.data.hint);
});

test('TC15 & TC16: Voucher validation approves valid code and rejects expired / soldout', async () => {
  const valid = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'GIFT10', subtotal: 400000 },
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.json.data.discount_amount, 40000);

  const expired = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'EXPIRED2025', subtotal: 400000 },
  });
  assert.equal(expired.status, 400);

  const soldout = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'SOLDOUT', subtotal: 400000 },
  });
  assert.equal(soldout.status, 400);
});

test('TC17–TC20: Atomic custom box order, anti-price-tampering, VNPay callback & restock on failure', async () => {
  const opts = await req('GET', '/api/giftbox/options');
  const box = opts.json.data.boxes[1]; // max_cap 10, price 55000
  const card = opts.json.data.cards[0]; // 10000
  const wrap = opts.json.data.wraps[0]; // 12000
  const gift = opts.json.data.gifts[0]; // price 89000

  const [beforeBox] = await db.query('SELECT stock FROM products WHERE id = ?', [box.id]);
  const [beforeGift] = await db.query('SELECT stock FROM products WHERE id = ?', [gift.id]);

  // TC20: Attempt price tampering in request payload (ignored by backend)
  const orderRes = await req('POST', '/api/orders', {
    token: customerToken,
    headers: { 'Idempotency-Key': 'idem-test-001' },
    body: {
      custom_boxes: [
        {
          box_product_id: box.id,
          items: [{ product_id: gift.id, quantity: 2 }],
          card_product_id: card.id,
          card_message: 'Tặng bạn thân!',
          wrap_product_id: wrap.id,
          quantity: 1,
          total_box_price: 1, // tampered!
        },
      ],
      payment_method: 'VNPAY',
      shipping_method_id: 1,
      recipient_name: 'Lê An',
      recipient_phone: '0909888777',
      shipping_address: '45 Nguyễn Huệ, Q1, TP.HCM',
      hide_price: true,
      subtotal: 1, // tampered!
      total_amount: 1, // tampered!
    },
  });
  assert.equal(orderRes.status, 201);
  const expectedSubtotal = box.price + gift.price * 2 + card.price + wrap.price;
  assert.equal(orderRes.json.data.order.subtotal, expectedSubtotal);
  assert.equal(orderRes.json.data.order.total_amount, expectedSubtotal + 20000);
  assert.ok(orderRes.json.data.payment_url.includes('vnp_SecureHash='));

  // Idempotency replay check
  const replay = await req('POST', '/api/orders', {
    token: customerToken,
    headers: { 'Idempotency-Key': 'idem-test-001' },
    body: {
      custom_boxes: [{ box_product_id: box.id, items: [{ product_id: gift.id, quantity: 2 }] }],
      payment_method: 'VNPAY',
      recipient_name: 'Lê An',
      recipient_phone: '0909888777',
      shipping_address: '45 Nguyễn Huệ, Q1, TP.HCM',
    },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.json.data.idempotent_replay, true);

  // Verify stock deducted per component
  const [afterBox] = await db.query('SELECT stock FROM products WHERE id = ?', [box.id]);
  const [afterGift] = await db.query('SELECT stock FROM products WHERE id = ?', [gift.id]);
  assert.equal(afterBox[0].stock, beforeBox[0].stock - 1);
  assert.equal(afterGift[0].stock, beforeGift[0].stock - 2);

  // IDOR check: second customer cannot view first customer's order
  const idor = await req('GET', `/api/orders/${orderRes.json.data.order.id}`, { token: secondCustomerToken });
  assert.equal(idor.status, 403);

  // TC18: Simulate VNPay failed/cancelled callback with valid signature -> auto restock
  const failParams = {
    vnp_TxnRef: orderRes.json.data.txn_ref,
    vnp_ResponseCode: '24',
    vnp_TransactionNo: '999001',
    vnp_Amount: String(orderRes.json.data.order.total_amount * 100),
  };
  const failHash = vnpay.createSignature(vnpay.buildSignData(failParams));
  const failQs = `${vnpay.buildSignData(failParams)}&vnp_SecureHash=${failHash}`;
  const cbFail = await req('GET', `/api/payments/vnpay/return?${failQs}`);
  assert.equal(cbFail.status, 200);
  // FIX-33: the order survives a cancelled payment until its 15 minutes are over
  assert.equal(cbFail.json.data.order.status, 'PENDING_PAYMENT');
  assert.equal(cbFail.json.data.order.can_pay, true);
  const [heldBox] = await db.query('SELECT stock FROM products WHERE id = ?', [box.id]);
  assert.equal(heldBox[0].stock, beforeBox[0].stock - 1);

  await backdateOrder(orderRes.json.data.order.id, 18);
  assert.equal((await req('GET', '/api/health')).status, 200);
  const [restoredBox] = await db.query('SELECT stock FROM products WHERE id = ?', [box.id]);
  const [restoredGift] = await db.query('SELECT stock FROM products WHERE id = ?', [gift.id]);
  assert.equal(restoredBox[0].stock, beforeBox[0].stock);
  assert.equal(restoredGift[0].stock, beforeGift[0].stock);
});

test('Concurrency Test: Two customers competing for last 1 unit of stock never oversell', async () => {
  // Create a scarce product with stock = 1
  const created = await req('POST', '/api/admin/products', {
    token: adminToken,
    body: {
      sku: 'SCARCE01',
      category_id: 1,
      name: 'Gấu phiên bản giới hạn 1 cái',
      price: 150000,
      stock: 1,
    },
  });
  assert.equal(created.status, 201);
  const pid = created.json.data.id;

  const payload = {
    items: [{ product_id: pid, quantity: 1 }],
    payment_method: 'COD',
    recipient_name: 'Test Race',
    recipient_phone: '0900000000',
    shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
  };

  const [r1, r2] = await Promise.all([
    req('POST', '/api/orders', { token: customerToken, body: payload }),
    req('POST', '/api/orders', { token: secondCustomerToken, body: payload }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409]);

  const [finalStock] = await db.query('SELECT stock FROM products WHERE id = ?', [pid]);
  assert.equal(finalStock[0].stock, 0);
});

test('UC06, UC18, UC25 & UC15: Order lifecycle, verified review, return without premature restock, analytics & CSV', async () => {
  // Create a COD order
  const orderRes = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: 'Nguyễn Minh Anh',
      recipient_phone: '0909123456',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(orderRes.status, 201);
  const oid = orderRes.json.data.order.id;

  // Review before completion must fail (403)
  const earlyRev = await req('POST', '/api/reviews', {
    token: customerToken,
    body: { order_id: oid, product_id: 1, rating: 5, comment: 'Chưa nhận hàng' },
  });
  assert.equal(earlyRev.status, 403);

  // Invalid state skip PENDING_CONFIRMATION -> COMPLETED must fail (400)
  const badJump = await req('PATCH', `/api/orders/admin/${oid}/status`, {
    token: adminToken,
    body: { status: 'COMPLETED' },
  });
  assert.equal(badJump.status, 400);

  // Valid transitions: CONFIRMED -> PACKING -> SHIPPING -> COMPLETED
  for (const st of ['CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED']) {
    const tr = await req('PATCH', `/api/orders/admin/${oid}/status`, {
      token: adminToken,
      body: { status: st, carrier_name: 'GHN', tracking_code: 'GHN-LIVE-01', location_note: `Trạng thái ${st}` },
    });
    assert.equal(tr.status, 200);
  }

  // Review after COMPLETED succeeds
  const okRev = await req('POST', '/api/reviews', {
    token: customerToken,
    body: { order_id: oid, product_id: 1, rating: 5, comment: 'Rất hài lòng!' },
  });
  assert.equal(okRev.status, 201);

  // Return request does NOT auto-restock
  const [stBeforeRet] = await db.query('SELECT stock FROM products WHERE id = 1');
  const retRes = await req('POST', '/api/returns', {
    token: customerToken,
    body: { order_id: oid, request_type: 'RETURN', reason: 'Hộp bị móp góc khi giao' },
  });
  assert.equal(retRes.status, 201);
  const [stAfterSubmit] = await db.query('SELECT stock FROM products WHERE id = 1');
  assert.equal(stAfterSubmit[0].stock, stBeforeRet[0].stock);

  // AUD-06: Shortcut PENDING -> REFUNDED must be blocked (400); proper 2-step PENDING -> APPROVED -> REFUNDED succeeds!
  const shortcutRef = await req('PATCH', `/api/returns/admin/${retRes.json.data.id}`, {
    token: adminToken,
    body: { status: 'REFUNDED', admin_note: 'Cố nhảy cóc bỏ qua bước duyệt' },
  });
  assert.equal(shortcutRef.status, 400);

  const approveOk = await req('PATCH', `/api/returns/admin/${retRes.json.data.id}`, {
    token: adminToken,
    body: { status: 'APPROVED', admin_note: 'Đã duyệt nhận hàng hoàn kiểm tra' },
  });
  assert.equal(approveOk.status, 200);

  // Admin approves refund with restock_items = true -> restocks once, blocks double refund
  const refOk = await req('PATCH', `/api/returns/admin/${retRes.json.data.id}`, {
    token: adminToken,
    body: { status: 'REFUNDED', admin_note: 'Đã kiểm tra hàng hoàn', restock_items: true },
  });
  assert.equal(refOk.status, 200);
  const [stAfterRefund] = await db.query('SELECT stock FROM products WHERE id = 1');
  assert.equal(stAfterRefund[0].stock, stBeforeRet[0].stock + 1);

  const refDup = await req('PATCH', `/api/returns/admin/${retRes.json.data.id}`, {
    token: adminToken,
    body: { status: 'REFUNDED' },
  });
  assert.equal(refDup.status, 409);

  // Analytics & CSV Export
  const dash = await req('GET', '/api/admin/analytics/dashboard', { token: adminToken });
  assert.equal(dash.status, 200);
  assert.ok(dash.json.data.low_stock_count >= 3);

  const csv = await req('GET', '/api/admin/analytics/export-csv', { token: adminToken });
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('OrderCode,Status,DeliveryHub,PaymentMethod'));
});

test('Potico Audit Upgrade: Curated Combo atomic component stock deduction, delivery hub/time slot, cancel restock & UC22/UC23', async () => {
  const combosRes = await req('GET', '/api/giftbox/combos');
  assert.equal(combosRes.status, 200);
  assert.equal(combosRes.json.data.length, 15);
  const combo = combosRes.json.data[0];
  assert.ok(combo.items.length >= 4);

  // Snapshot component stocks before combo order
  const beforeStocks = {};
  for (const ci of combo.items) {
    const [rows] = await db.query('SELECT stock FROM products WHERE id = ?', [ci.product_id]);
    beforeStocks[ci.product_id] = Number(rows[0].stock);
  }

  // Order curated combo with delivery hub & time slot (attempting tampered combo price = 1)
  const ord = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      combos: [{ combo_id: combo.id, quantity: 1, card_message: 'Chúc mừng sinh nhật rực rỡ!', unit_price: 1 }],
      payment_method: 'COD',
      shipping_method_id: 2,
      delivery_hub: 'Ho Chi Minh',
      delivery_date: vnDate(3),
      delivery_time_slot: '13:00–17:00',
      recipient_name: 'Trần Minh Thư',
      recipient_phone: '0908111222',
      shipping_address: '12 Thảo Điền, TP. Thủ Đức, TP.HCM',
      hide_price: false,
    },
  });
  assert.equal(ord.status, 201);
  assert.equal(ord.json.data.order.subtotal, Number(combo.price));
  assert.equal(ord.json.data.order.delivery_hub, 'Ho Chi Minh');
  assert.equal(ord.json.data.order.delivery_time_slot, '13:00–17:00');

  // Verify every component inside the combo was deducted
  for (const ci of combo.items) {
    const [rows] = await db.query('SELECT stock FROM products WHERE id = ?', [ci.product_id]);
    assert.equal(Number(rows[0].stock), beforeStocks[ci.product_id] - Number(ci.quantity));
  }

  // Cancel order -> every component inside combo restored automatically
  const cancelRes = await req('POST', `/api/orders/${ord.json.data.order.id}/cancel`, {
    token: customerToken,
    body: { reason: 'Đổi khung giờ giao' },
  });
  assert.equal(cancelRes.status, 200);
  for (const ci of combo.items) {
    const [rows] = await db.query('SELECT stock FROM products WHERE id = ?', [ci.product_id]);
    assert.equal(Number(rows[0].stock), beforeStocks[ci.product_id]);
  }

  // UC22: Admin updates shipping fee
  const shipUpd = await req('PUT', '/api/shipping/admin/methods/1', {
    token: adminToken,
    body: { fee: 22000, free_shipping_threshold: 450000 },
  });
  assert.equal(shipUpd.status, 200);
  assert.equal(Number(shipUpd.json.data.fee), 22000);

  // UC23: Admin creates recommendation rule
  const ruleRes = await req('POST', '/api/recommendations/admin/rules', {
    token: adminToken,
    body: { name: 'Ưu tiên Tết 2027', occasion_tag: 'Sinh nhật', boost_score: 30 },
  });
  assert.equal(ruleRes.status, 201);
});

test('Shipping Zone Security: Outer-province order rejects inner-city method (400) and applies OUTER_STD / OUTER_EXP correctly', async () => {
  // Attempt to pick INNER_EXP (id=2, 2-4h HCM) for an outer-province order -> MUST FAIL 400
  const badZone = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      delivery_hub: 'Tinh khac',
      shipping_method_id: 2,
      delivery_time_slot: '08:00–12:00 (Sáng)',
      recipient_name: 'Khách Đà Nẵng',
      recipient_phone: '0905123456',
      shipping_address: '100 Bạch Đằng, Hải Châu, Đà Nẵng',
    },
  });
  assert.equal(badZone.status, 400);

  // Pick OUTER_EXP (id=4, 55,000đ) for outer-province order -> SUCCEEDS & normalizes time slot
  const okOuter = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      delivery_hub: 'Tinh khac',
      shipping_method_id: 4,
      delivery_time_slot: '08:00–12:00 (Sáng)',
      recipient_name: 'Khách Đà Nẵng',
      recipient_phone: '0905123456',
      shipping_address: '100 Bạch Đằng, Hải Châu, Đà Nẵng',
    },
  });
  assert.equal(okOuter.status, 201);
  assert.equal(okOuter.json.data.order.shipping_fee, 55000);
  assert.equal(okOuter.json.data.order.delivery_time_slot, 'Giờ hành chính (theo ĐVVC)');
});

test('Deep Business Logic Audit: Paid card required for message, no past delivery date, voucher restoration on cancel, paid-cancel refund & profit analytics', async () => {
  // 1. Card message WITHOUT paying for a card must fail (400)
  const opts = await req('GET', '/api/giftbox/options');
  const freeCardBypass = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: opts.json.data.boxes[0].id,
      items: [{ product_id: opts.json.data.gifts[0].id, quantity: 1 }],
      card_product_id: null,
      card_message: 'Cố ghi lời chúc miễn phí!',
    },
  });
  assert.equal(freeCardBypass.status, 400);

  // 2. Past delivery date must fail (400)
  const pastDate = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      delivery_date: '2020-01-01',
      recipient_name: 'Test Past',
      recipient_phone: '0909000111',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(pastDate.status, 400);

  // 3. Single-use voucher SINGLE1 restored when order fails / cancelled, and paid VNPay cancel queues a refund
  const ordWithSingleVoucher = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 2, quantity: 2 }],
      voucher_code: 'SINGLE1',
      payment_method: 'VNPAY',
      recipient_name: 'Nguyễn A',
      recipient_phone: '0909111222',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(ordWithSingleVoucher.status, 201);
  assert.equal(ordWithSingleVoucher.json.data.order.discount_amount, 15000);

  // Complete VNPay payment -> status CONFIRMED & PAID
  const okParams = {
    vnp_TxnRef: ordWithSingleVoucher.json.data.txn_ref,
    vnp_ResponseCode: '00',
    vnp_TransactionNo: '888999',
    vnp_Amount: String(ordWithSingleVoucher.json.data.order.total_amount * 100),
  };
  const okHash = vnpay.createSignature(vnpay.buildSignData(okParams));
  const cbOk = await req('GET', `/api/payments/vnpay/return?${vnpay.buildSignData(okParams)}&vnp_SecureHash=${okHash}`);
  assert.equal(cbOk.status, 200);
  assert.equal(cbOk.json.data.order.payment_status, 'PAID');

  // Customer CANNOT self-cancel once order is CONFIRMED (400)!
  const custTryCancelConfirmed = await req('POST', `/api/orders/${ordWithSingleVoucher.json.data.order.id}/cancel`, {
    token: customerToken,
    body: { reason: 'Khách tự hủy sau khi đã xác nhận' },
  });
  assert.equal(custTryCancelConfirmed.status, 400);

  // Admin cancels the PAID/CONFIRMED order upon support request -> waits in PENDING_REFUND (money not returned yet) & SINGLE1 restored!
  const cancelPaid = await req('POST', `/api/orders/${ordWithSingleVoucher.json.data.order.id}/cancel`, {
    token: adminToken,
    body: { reason: 'Admin hỗ trợ hủy đơn đã trả VNPay' },
  });
  assert.equal(cancelPaid.status, 200);
  assert.equal(cancelPaid.json.data.payment_status, 'PAID');
  assert.equal(cancelPaid.json.data.refund_status, 'PENDING_REFUND');

  // Re-validate SINGLE1 -> must be usable again (200)
  const retryVoucher = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'SINGLE1', subtotal: 200000 },
  });
  assert.equal(retryVoucher.status, 200);

  // 4. Analytics profit & date-filter verification (UC24)
  const dash = await req('GET', '/api/admin/analytics/dashboard?from=2025-01-01&to=2099-12-31', { token: adminToken });
  assert.equal(dash.status, 200);
  assert.ok(Number(dash.json.data.summary.estimated_cogs) > 0);
  assert.ok(Number(dash.json.data.summary.gross_profit) > 0);
  assert.ok(Array.isArray(dash.json.data.top_products) && dash.json.data.top_products.length > 0);

  const csvFiltered = await req('GET', '/api/admin/analytics/export-csv?from=2025-01-01&to=2027-12-31', { token: adminToken });
  assert.equal(csvFiltered.status, 200);
  assert.ok(csvFiltered.text.includes('RealizedNetRevenue'));
});

test('Shopee/Lazada Voucher Engine: Public vs Manual Secret Code, Upcoming lock, Concurrent Claim Race & Auto-Lock on Exhaustion', async () => {
  // 1. Secret MANUAL_CODE (VIP-TEST) must NOT appear in /api/vouchers/public, but works manually
  const pub = await req('GET', '/api/vouchers/public');
  assert.equal(pub.status, 200);
  assert.equal(pub.json.data.some((v) => v.code === 'VIP-TEST'), false);
  const manualOk = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'VIP-TEST', subtotal: 800000 },
  });
  assert.equal(manualOk.status, 200);
  assert.equal(manualOk.json.data.discount_amount, 150000); // capped at max_discount

  // 2. Admin creates UPCOMING voucher -> rejected before start_at
  const upc = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'FUTURE2028',
      description: 'Chưa tới giờ mở',
      distribution_type: 'CLAIMABLE',
      discount_type: 'fixed',
      discount_value: 20000,
      min_order_value: 100000,
      usage_limit: 5,
      per_user_limit: 1,
      start_at: '2028-01-01 00:00:00',
      end_at: '2028-12-31 23:59:59',
    },
  });
  assert.equal(upc.status, 201);
  const tryEarly = await req('POST', '/api/vouchers/validate', {
    token: customerToken,
    body: { code: 'FUTURE2028', subtotal: 200000 },
  });
  assert.equal(tryEarly.status, 400);

  // 3. Admin creates 1-slot Flash CLAIMABLE voucher -> 2 customers race to claim simultaneously!
  const flash = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'FLASH1',
      description: '1 suất duy nhất',
      distribution_type: 'CLAIMABLE',
      discount_type: 'fixed',
      discount_value: 25000,
      min_order_value: 100000,
      usage_limit: 1,
      per_user_limit: 1,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });
  assert.equal(flash.status, 201);
  const flashId = flash.json.data.id;

  const [c1, c2] = await Promise.all([
    req('POST', `/api/vouchers/${flashId}/claim`, { token: customerToken }),
    req('POST', `/api/vouchers/${flashId}/claim`, { token: secondCustomerToken }),
  ]);
  const claimStatuses = [c1.status, c2.status].sort();
  assert.deepEqual(claimStatuses, [201, 409]);

  const winnerToken = c1.status === 201 ? customerToken : secondCustomerToken;
  const loserToken = c1.status === 201 ? secondCustomerToken : customerToken;

  // 4. FIX-22: all slots are claimed but none used yet, so typing the code by hand still works
  const bypass = await req('POST', '/api/vouchers/validate', {
    token: loserToken,
    body: { code: 'FLASH1', subtotal: 200000 },
  });
  assert.equal(bypass.status, 200);

  // 5. Winner places order with FLASH1 -> succeeds AND auto-locks voucher (is_active = 0, EXHAUSTED)!
  const useFlash = await req('POST', '/api/orders', {
    token: winnerToken,
    body: {
      items: [{ product_id: 2, quantity: 2 }],
      voucher_code: 'FLASH1',
      payment_method: 'COD',
      recipient_name: 'Flash Winner',
      recipient_phone: '0909333444',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(useFlash.status, 201);
  assert.equal(useFlash.json.data.order.discount_amount, 25000);

  const [vAfter] = await db.query("SELECT is_active, used_count, claimed_count FROM vouchers WHERE code = 'FLASH1'");
  assert.equal(Number(vAfter[0].used_count), 1);
  assert.equal(Number(vAfter[0].is_active), 0); // Auto-locked!
});

test('Cancellation Lock (Before CONFIRMED only), 30-Min Window & 15-Min Unpaid VNPay Auto-Expiry', async () => {
  // 1. Create COD order (PENDING_CONFIRMATION) -> backdate created_at by 35 minutes -> customer self-cancel MUST FAIL (400)
  const ordOld = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 3, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: 'Old Pending',
      recipient_phone: '0909555666',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(ordOld.status, 201);
  const oldId = ordOld.json.data.order.id;
  const past35m = new Date(Date.now() - 35 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE orders SET created_at = ? WHERE id = ?', [past35m, oldId]);

  const lateCancel = await req('POST', `/api/orders/${oldId}/cancel`, {
    token: customerToken,
    body: { reason: 'Hủy trễ quá 30 phút' },
  });
  assert.equal(lateCancel.status, 400);

  // 2. Unpaid VNPay order older than 15 minutes auto-expires and restores stock!
  const [stBefore] = await db.query('SELECT stock FROM products WHERE id = 4');
  const vnpOrd = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 4, quantity: 2 }],
      payment_method: 'VNPAY',
      recipient_name: 'Unpaid Timeout',
      recipient_phone: '0909777888',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(vnpOrd.status, 201);
  const vnpId = vnpOrd.json.data.order.id;
  const past20m = new Date(Date.now() - 20 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE orders SET created_at = ? WHERE id = ?', [past20m, vnpId]);

  const sweep = await req('POST', '/api/orders/admin/expire-unpaid', { token: adminToken });
  assert.equal(sweep.status, 200);
  assert.ok(sweep.json.data.expired_count >= 1);

  const [ordAfter] = await db.query('SELECT status, payment_status, stock_restored FROM orders WHERE id = ?', [vnpId]);
  assert.equal(ordAfter[0].status, 'PAYMENT_FAILED');
  assert.equal(Number(ordAfter[0].stock_restored), 1);

  const [stAfter] = await db.query('SELECT stock FROM products WHERE id = 4');
  assert.equal(Number(stAfter[0].stock), Number(stBefore[0].stock));

  // 3. Direct gift with hide_price = true MUST block COD (400) and allow VNPAY (201)
  const badCodGift = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 4, quantity: 1 }],
      payment_method: 'COD',
      hide_price: true,
      recipient_name: 'Người yêu',
      recipient_phone: '0909888999',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(badCodGift.status, 400);

  const okVnpGift = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 4, quantity: 1 }],
      payment_method: 'VNPAY',
      hide_price: true,
      recipient_name: 'Người yêu',
      recipient_phone: '0909888999',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(okVnpGift.status, 201);
});

test('Stage B Audit Verification (AUD-01): Exact multi-item gift box COGS (no Cartesian bug), card/wrap COGS & negative profit honesty', async () => {
  // Capture baseline COGS & net revenue before our isolated test order
  const beforeDash = await req('GET', '/api/admin/analytics/dashboard', { token: adminToken });
  assert.equal(beforeDash.status, 200);
  const baseCogs = Number(beforeDash.json.data.summary.estimated_cogs);
  const baseNetRev = Number(beforeDash.json.data.summary.net_product_revenue);
  const baseProfit = Number(beforeDash.json.data.summary.gross_profit);

  // Pick 1 box + 3 distinct in-stock gift items + 1 card + 1 wrap
  const opts = await req('GET', '/api/giftbox/options');
  const box = opts.json.data.boxes[1]; // max_capacity 10
  const inStockGifts = opts.json.data.gifts.filter((g) => Number(g.stock) >= 5 && Number(g.capacity_units) <= 3);
  const g1 = inStockGifts[0];
  const g2 = inStockGifts[1];
  const g3 = inStockGifts[2];
  const card = opts.json.data.cards[0];
  const wrap = opts.json.data.wraps[0];

  // Fetch true cost_price directly from DB to compute expected COGS manually
  const [costRows] = await db.query(
    'SELECT id, cost_price FROM products WHERE id IN (?, ?, ?, ?, ?, ?)',
    [box.id, g1.id, g2.id, g3.id, card.id, wrap.id]
  );
  const costById = Object.fromEntries(costRows.map((r) => [r.id, Number(r.cost_price)]));
  const expectedOrderCogs =
    costById[box.id] + costById[g1.id] + costById[g2.id] + costById[g3.id] + costById[card.id] + costById[wrap.id];

  // Create a 90% loss-making voucher to verify negative profit delta is NEVER clamped to 0!
  await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'LOSS90',
      description: 'Test negative gross profit',
      distribution_type: 'MANUAL_CODE',
      discount_type: 'percent',
      discount_value: 90,
      min_order_value: 100000,
      usage_limit: 5,
      per_user_limit: 2,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });

  const ord = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      custom_boxes: [
        {
          box_product_id: box.id,
          items: [
            { product_id: g1.id, quantity: 1 },
            { product_id: g2.id, quantity: 1 },
            { product_id: g3.id, quantity: 1 },
          ],
          card_product_id: card.id,
          card_message: 'Chúc mừng!',
          wrap_product_id: wrap.id,
          quantity: 1,
        },
      ],
      voucher_code: 'LOSS90',
      payment_method: 'COD',
      recipient_name: 'Audit COGS',
      recipient_phone: '0901112222',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(ord.status, 201);
  const oid = ord.json.data.order.id;
  const orderNetRev = Number(ord.json.data.order.subtotal) - Number(ord.json.data.order.discount_amount);
  assert.ok(orderNetRev < expectedOrderCogs); // Guaranteed loss-making order!

  for (const st of ['CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED']) {
    const tr = await req('PATCH', `/api/orders/admin/${oid}/status`, { token: adminToken, body: statusBody(st) });
    assert.equal(tr.status, 200);
  }

  const afterDash = await req('GET', '/api/admin/analytics/dashboard', { token: adminToken });
  assert.equal(afterDash.status, 200);
  const deltaCogs = Number(afterDash.json.data.summary.estimated_cogs) - baseCogs;
  const deltaNetRev = Number(afterDash.json.data.summary.net_product_revenue) - baseNetRev;
  const deltaProfit = Number(afterDash.json.data.summary.gross_profit) - baseProfit;

  // Box COGS counted ONCE (NOT 3x!) AND includes card + wrap COGS!
  assert.equal(deltaCogs, expectedOrderCogs);
  assert.equal(deltaNetRev, orderNetRev);
  assert.equal(deltaProfit, orderNetRev - expectedOrderCogs);
  assert.ok(deltaProfit < 0);
});

test('Stage B Audit Verification (AUD-02 & AUD-05): VNPay amount check, anti-zombie cancelled order, block UNPAID confirm, COD payments sync & DELIVERY_FAILED refund', async () => {
  const [stockStart] = await db.query('SELECT stock FROM products WHERE id = 5');
  const vnpOrd = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 5, quantity: 2 }],
      payment_method: 'VNPAY',
      recipient_name: 'VNPay Audit',
      recipient_phone: '0909123123',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(vnpOrd.status, 201);
  const oid = vnpOrd.json.data.order.id;
  const txnRef = vnpOrd.json.data.txn_ref;
  const totalAmount = Number(vnpOrd.json.data.order.total_amount);

  // AUD-05: Admin CANNOT manually confirm an UNPAID VNPay order!
  const badAdminConfirm = await req('PATCH', `/api/orders/admin/${oid}/status`, {
    token: adminToken,
    body: { status: 'CONFIRMED' },
  });
  assert.equal(badAdminConfirm.status, 400);

  // AUD-02a: Callback with mismatched vnp_Amount must be rejected (400)
  const wrongAmtParams = {
    vnp_TxnRef: txnRef,
    vnp_ResponseCode: '00',
    vnp_TransactionNo: '777001',
    vnp_Amount: '100', // Tampered 1 VND!
  };
  const wrongHash = vnpay.createSignature(vnpay.buildSignData(wrongAmtParams));
  const badAmtRes = await req('GET', `/api/payments/vnpay/return?${vnpay.buildSignData(wrongAmtParams)}&vnp_SecureHash=${wrongHash}`);
  assert.equal(badAmtRes.status, 400);

  // AUD-02b: Customer cancels PENDING_PAYMENT order (stock restored), then late VNPay 00 callback arrives -> MUST NOT resurrect order!
  const cancelRes = await req('POST', `/api/orders/${oid}/cancel`, {
    token: customerToken,
    body: { reason: 'Hủy trước khi callback về' },
  });
  assert.equal(cancelRes.status, 200);
  const [stockAfterCancel] = await db.query('SELECT stock FROM products WHERE id = 5');
  assert.equal(Number(stockAfterCancel[0].stock), Number(stockStart[0].stock));

  const lateOkParams = {
    vnp_TxnRef: txnRef,
    vnp_ResponseCode: '00',
    vnp_TransactionNo: '777002',
    vnp_Amount: String(Math.round(totalAmount * 100)),
  };
  const lateHash = vnpay.createSignature(vnpay.buildSignData(lateOkParams));
  const lateRes = await req('GET', `/api/payments/vnpay/return?${vnpay.buildSignData(lateOkParams)}&vnp_SecureHash=${lateHash}`);
  assert.equal(lateRes.status, 200);
  assert.equal(lateRes.json.data.late_payment_needs_refund, true);
  assert.equal(lateRes.json.data.order.status, 'CANCELLED'); // Never resurrected to CONFIRMED!
  const [stockAfterLate] = await db.query('SELECT stock FROM products WHERE id = 5');
  assert.equal(Number(stockAfterLate[0].stock), Number(stockStart[0].stock));

  // AUD-05: COD COMPLETED must sync payments.status = 'SUCCESS'
  const codOrd = await req('POST', '/api/orders', {
    token: customerToken,
    body: { items: [{ product_id: 5, quantity: 1 }], payment_method: 'COD', recipient_name: 'COD Sync', recipient_phone: '0909111000', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  assert.equal(codOrd.status, 201);
  for (const st of ['CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED']) {
    await req('PATCH', `/api/orders/admin/${codOrd.json.data.order.id}/status`, { token: adminToken, body: statusBody(st) });
  }
  const [codPay] = await db.query('SELECT status FROM payments WHERE order_id = ?', [codOrd.json.data.order.id]);
  assert.equal(codPay[0].status, 'SUCCESS');

  // AUD-05: PAID VNPay order that hits DELIVERY_FAILED must wait in PENDING_REFUND (FIX-10)
  const vnpFailDeliv = await req('POST', '/api/orders', {
    token: customerToken,
    body: { items: [{ product_id: 5, quantity: 1 }], payment_method: 'VNPAY', recipient_name: 'Fail Deliv', recipient_phone: '0909111001', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  const fdOid = vnpFailDeliv.json.data.order.id;
  const fdParams = {
    vnp_TxnRef: vnpFailDeliv.json.data.txn_ref,
    vnp_ResponseCode: '00',
    vnp_TransactionNo: '777003',
    vnp_Amount: String(Math.round(Number(vnpFailDeliv.json.data.order.total_amount) * 100)),
  };
  await req('GET', `/api/payments/vnpay/return?${vnpay.buildSignData(fdParams)}&vnp_SecureHash=${vnpay.createSignature(vnpay.buildSignData(fdParams))}`);
  await req('PATCH', `/api/orders/admin/${fdOid}/status`, { token: adminToken, body: { status: 'PACKING' } });
  await req('PATCH', `/api/orders/admin/${fdOid}/status`, { token: adminToken, body: statusBody('SHIPPING') });
  const fdRes = await req('PATCH', `/api/orders/admin/${fdOid}/status`, { token: adminToken, body: { status: 'DELIVERY_FAILED' } });
  assert.equal(fdRes.status, 200);
  assert.equal(fdRes.json.data.payment_status, 'PAID');
  assert.equal(fdRes.json.data.refund_status, 'PENDING_REFUND');
  assert.equal(Number(fdRes.json.data.return_stock_pending), 1);
  const [fdPay] = await db.query('SELECT status FROM payments WHERE order_id = ?', [fdOid]);
  assert.equal(fdPay[0].status, 'PENDING_REFUND');
});

test('Stage B Audit Verification (AUD-04, AUD-06, AUD-07, AUD-08, AUD-09): Public cost hiding, 48h return window, combo snapshot, DB cart sync & voucher manual lock', async () => {
  // AUD-04: Public product list, detail & giftbox options NEVER expose cost_price or inactive products
  const pubList = await req('GET', '/api/products?include_inactive=1&limit=10');
  assert.equal(pubList.status, 200);
  assert.equal(pubList.json.data[0].cost_price, undefined);
  assert.equal(pubList.json.data[0].source_ref, undefined);

  const opts = await req('GET', '/api/giftbox/options');
  assert.equal(opts.json.data.boxes[0].cost_price, undefined);
  assert.equal(opts.json.data.gifts[0].cost_price, undefined);

  const hiddenProd = await req('POST', '/api/admin/products', {
    token: adminToken,
    body: { sku: 'HIDDEN01', category_id: 1, name: 'SP Ẩn Kiểm Toán', cost_price: 10000, price: 50000, stock: 5 },
  });
  await req('DELETE', `/api/admin/products/${hiddenProd.json.data.id}`, { token: adminToken });
  const viewHidden = await req('GET', `/api/products/${hiddenProd.json.data.id}`);
  assert.equal(viewHidden.status, 404);
  const adminList = await req('GET', '/api/admin/products?q=HIDDEN01', { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.json.data.length, 1);
  assert.equal(Number(adminList.json.data[0].cost_price), 10000);

  // AUD-06: 48-hour return window + REJECTED -> REFUNDED blocked
  const oldDone = await req('POST', '/api/orders', {
    token: customerToken,
    body: { items: [{ product_id: 6, quantity: 1 }], payment_method: 'COD', recipient_name: 'Late Return', recipient_phone: '0909222333', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  const oldOid = oldDone.json.data.order.id;
  for (const st of ['CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED']) {
    await req('PATCH', `/api/orders/admin/${oldOid}/status`, { token: adminToken, body: statusBody(st) });
  }
  const past72h = new Date(Date.now() - 72 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE orders SET completed_at = ? WHERE id = ?', [past72h, oldOid]);
  const lateRet = await req('POST', '/api/returns', {
    token: customerToken,
    body: { order_id: oldOid, request_type: 'RETURN', reason: 'Quá 48 giờ rồi mới gửi đổi trả' },
  });
  assert.equal(lateRet.status, 400);

  // Create fresh completed order -> submit return -> reject -> try REFUNDED must fail (400)
  const freshDone = await req('POST', '/api/orders', {
    token: customerToken,
    body: { items: [{ product_id: 6, quantity: 1 }], payment_method: 'COD', recipient_name: 'Reject Return', recipient_phone: '0909222334', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  const fOid = freshDone.json.data.order.id;
  for (const st of ['CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED']) {
    await req('PATCH', `/api/orders/admin/${fOid}/status`, { token: adminToken, body: statusBody(st) });
  }
  const fRet = await req('POST', '/api/returns', {
    token: customerToken,
    body: { order_id: fOid, request_type: 'RETURN', reason: 'Hộp bị rách góc ngoài' },
  });
  assert.equal(fRet.status, 201);
  await req('PATCH', `/api/returns/admin/${fRet.json.data.id}`, { token: adminToken, body: { status: 'REJECTED' } });
  const badJumpRefund = await req('PATCH', `/api/returns/admin/${fRet.json.data.id}`, { token: adminToken, body: { status: 'REFUNDED' } });
  assert.equal(badJumpRefund.status, 400);

  // AUD-07: Combo snapshot order_combo_items restores original products even if combo_items changes later!
  const newCb = await req('POST', '/api/giftbox/admin/combos', {
    token: adminToken,
    body: { code: 'CBSNAP', name: 'Combo Snapshot Audit', price: 150000, items: [{ product_id: 7, quantity: 1 }, { product_id: 8, quantity: 1 }] },
  });
  assert.equal(newCb.status, 201);
  const cbId = newCb.json.data.id;
  const [p7Before] = await db.query('SELECT stock FROM products WHERE id = 7');
  const [p9Before] = await db.query('SELECT stock FROM products WHERE id = 9');

  const cbOrd = await req('POST', '/api/orders', {
    token: customerToken,
    body: { combos: [{ combo_id: cbId, quantity: 1 }], payment_method: 'COD', recipient_name: 'Snap', recipient_phone: '0909444555', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  assert.equal(cbOrd.status, 201);
  // Admin modifies combo_items to swap product 7 -> product 9 AFTER purchase
  await db.query('UPDATE combo_items SET product_id = 9 WHERE combo_id = ? AND product_id = 7', [cbId]);
  // Cancel order -> MUST restore product 7 (original snapshot), NOT product 9!
  await req('POST', `/api/orders/${cbOrd.json.data.order.id}/cancel`, { token: customerToken, body: { reason: 'Test snapshot' } });
  const [p7After] = await db.query('SELECT stock FROM products WHERE id = 7');
  const [p9After] = await db.query('SELECT stock FROM products WHERE id = 9');
  assert.equal(Number(p7After[0].stock), Number(p7Before[0].stock));
  assert.equal(Number(p9After[0].stock), Number(p9Before[0].stock));

  // AUD-08: DB cart sync merges items + combos and returns live DB pricing
  const syncRes = await req('POST', '/api/cart/sync', {
    token: customerToken,
    body: { mode: 'replace', items: [{ product_id: 1, quantity: 2 }], combos: [{ combo_id: 1, quantity: 1, card_message: 'Chúc vui!' }] },
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.json.data.items.length, 1);
  assert.equal(syncRes.json.data.combos.length, 1);
  assert.ok(syncRes.json.data.subtotal > 0);

  // AUD-09 & AUD-03: Voucher with usage_limit=2 does NOT lock after 1st use, AND Admin manual lock is NOT overridden by cancelling an old order!
  const vTwo = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'TWOUSE',
      description: '2 lượt dùng',
      distribution_type: 'CLAIMABLE',
      discount_type: 'fixed',
      discount_value: 20000,
      min_order_value: 50000,
      usage_limit: 2,
      per_user_limit: 2,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });
  assert.equal(vTwo.status, 201);
  const vTwoId = vTwo.json.data.id;
  await req('POST', `/api/vouchers/${vTwoId}/claim`, { token: customerToken });

  const use1 = await req('POST', '/api/orders', {
    token: customerToken,
    body: { items: [{ product_id: 1, quantity: 1 }], voucher_code: 'TWOUSE', payment_method: 'COD', recipient_name: 'V1', recipient_phone: '0909000999', shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh' },
  });
  assert.equal(use1.status, 201);

  // After 1st use (1 < 2), voucher MUST stay active & wallet MUST still show SAVED with 1 remaining use!
  const [vRowAfter1] = await db.query('SELECT is_active, used_count FROM vouchers WHERE id = ?', [vTwoId]);
  assert.equal(Number(vRowAfter1[0].is_active), 1);
  assert.equal(Number(vRowAfter1[0].used_count), 1);
  const walletAfter1 = await req('GET', '/api/vouchers/my-wallet', { token: customerToken });
  const wEntry = walletAfter1.json.data.find((w) => w.code === 'TWOUSE');
  assert.equal(wEntry.wallet_status, 'SAVED');
  assert.equal(wEntry.remaining_for_user, 1);

  // Admin manually locks TWOUSE -> customer cancels use1 -> TWOUSE MUST remain locked (is_active = 0)!
  await req('PATCH', `/api/vouchers/admin/${vTwoId}`, { token: adminToken, body: { is_active: 0 } });
  await req('POST', `/api/orders/${use1.json.data.order.id}/cancel`, { token: customerToken, body: { reason: 'Hủy sau khi Admin khóa tay mã' } });
  const [vRowAfterCancel] = await db.query('SELECT is_active, is_manually_locked FROM vouchers WHERE id = ?', [vTwoId]);
  assert.equal(Number(vRowAfterCancel[0].is_active), 0);
  assert.equal(Number(vRowAfterCancel[0].is_manually_locked), 1);
});

test('Stage B Audit Verification (AUD-12 & AUD-13): JWT revocation on logout/password change, brute-force lockout, HTTP 409 unique mapping, negative shipping block & 0 VND VNPay', async () => {
  // AUD-13: Duplicate SKU returns 409 (not 500!) & negative shipping fee returns 400
  const dupSku = await req('POST', '/api/admin/products', {
    token: adminToken,
    body: { sku: 'SP001', category_id: 1, name: 'Trùng SKU', price: 50000, stock: 1 },
  });
  assert.equal(dupSku.status, 409);

  const negShip = await req('PUT', '/api/shipping/admin/methods/1', {
    token: adminToken,
    body: { fee: -10000 },
  });
  assert.equal(negShip.status, 400);

  // AUD-13: 100% discount VNPay order with in-store pickup (0 VND total) waits for shop review with payment_url = null (FIX-06)
  const pickup = await req('POST', '/api/shipping/admin/methods', {
    token: adminToken,
    body: { code: 'PICKUP_TEST', name: 'Nhận tại cửa hàng (test)', zone: 'inner_city', fee: 0, free_shipping_threshold: 0 },
  });
  assert.equal(pickup.status, 201);
  await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'FREE100',
      description: 'Miễn phí 100%',
      distribution_type: 'MANUAL_CODE',
      discount_type: 'percent',
      discount_value: 100,
      min_order_value: 500000,
      usage_limit: 5,
      per_user_limit: 2,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });
  const zeroOrd = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 9, quantity: 3 }], // SP009 Thú bông voi xám: 3 * 240k = 720k >= 500k freeship!
      voucher_code: 'FREE100',
      shipping_method_id: pickup.json.data.id,
      payment_method: 'VNPAY',
      recipient_name: 'Zero VND',
      recipient_phone: '0909666777',
      shipping_address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(zeroOrd.status, 201);
  assert.equal(Number(zeroOrd.json.data.order.total_amount), 0);
  assert.equal(zeroOrd.json.data.order.status, 'PENDING_CONFIRMATION');
  assert.equal(zeroOrd.json.data.order.payment_status, 'PAID');
  assert.equal(zeroOrd.json.data.payment_url, null);

  // AUD-12: Register disposable user via Gmail OTP -> test logout revocation, password change revocation & 5-attempt lockout!
  const reg = await registerWithGmailOtp({
    full_name: 'Security User',
    email: 'sec_audit@test.vn',
    password: 'InitPassword1',
  });
  assert.equal(reg.status, 201);
  const tok1 = reg.json.data.token;

  // Logout revokes tok1 immediately
  const lo = await req('POST', '/api/auth/logout', { token: tok1 });
  assert.equal(lo.status, 200);
  const meAfterLogout = await req('GET', '/api/auth/me', { token: tok1 });
  assert.equal(meAfterLogout.status, 401);

  // Login again -> change password -> old tok2 revoked, returned tok3 works!
  const li = await req('POST', '/api/auth/login', { body: { email: 'sec_audit@test.vn', password: 'InitPassword1' } });
  const tok2 = li.json.data.token;
  const chg = await req('PUT', '/api/auth/password', {
    token: tok2,
    body: { current_password: 'InitPassword1', new_password: 'NewPassword2' },
  });
  assert.equal(chg.status, 200);
  const tok3 = chg.json.data.token;
  assert.equal((await req('GET', '/api/auth/me', { token: tok2 })).status, 401);
  assert.equal((await req('GET', '/api/auth/me', { token: tok3 })).status, 200);

  // 5 consecutive wrong passwords lock account -> 429
  for (let i = 0; i < 4; i++) {
    const r = await req('POST', '/api/auth/login', { body: { email: 'sec_audit@test.vn', password: 'BadPassword' } });
    assert.equal(r.status, 401);
  }
  const fifth = await req('POST', '/api/auth/login', { body: { email: 'sec_audit@test.vn', password: 'BadPassword' } });
  assert.equal(fifth.status, 429);
});

test('Google Sheet Sync & Visual Gift Box Builder Integrity: Exact 40 SKUs, static images, duplicate-item stock guard & live DB cart repricing', async () => {
  const fs = require('fs');
  const path = require('path');
  const { syncProductsMaster } = require('../../database/sync_products_master');
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../database/products_master_data.json'), 'utf8')
  );

  // 1. Re-running syncProductsMaster must be idempotent (0 duplicates, 40/40 exact match)
  const syncRes = await syncProductsMaster({ silent: true });
  assert.equal(syncRes.total_sheet_products, 60);
  assert.equal(syncRes.inserted, 0);

  const giftsRes = await req('GET', '/api/products?item_type=gift&limit=100');
  assert.equal(giftsRes.status, 200);
  assert.equal(giftsRes.json.data.length, 60);

  const bySku = new Map(giftsRes.json.data.map((p) => [p.sku, p]));
  for (const exp of manifest.products) {
    const act = bySku.get(exp.sku);
    assert.ok(act, `Missing synced SKU ${exp.sku}`);
    assert.equal(act.name, exp.name);
    assert.equal(Number(act.price), Number(exp.price));
    assert.equal(act.image_url, exp.image_url);
  }

  // 2. Static image serving check
  const imgRes = await fetch(`${baseUrl}/images/products/SP001.jpg`);
  assert.equal(imgRes.status, 200);
  assert.ok(String(imgRes.headers.get('content-type') || '').includes('image/jpeg'));

  const fbRes = await fetch(`${baseUrl}/images/fallback-product.svg`);
  assert.equal(fbRes.status, 200);
  assert.ok(String(fbRes.headers.get('content-type') || '').includes('image/svg+xml'));

  // 3. Visual Gift Box preview returns real image_url for box, inner gifts, card & wrap
  const opts = await req('GET', '/api/giftbox/options');
  const boxL = opts.json.data.boxes.find((b) => Number(b.max_capacity) >= 14);
  const giftSp1 = opts.json.data.gifts.find((g) => g.sku === 'SP001');
  const giftSp11 = opts.json.data.gifts.find((g) => g.sku === 'SP011');
  const card = opts.json.data.cards[0];
  const wrap = opts.json.data.wraps[0];

  const preview = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: boxL.id,
      items: [
        { product_id: giftSp1.id, quantity: 1 },
        { product_id: giftSp11.id, quantity: 1 },
      ],
      card_product_id: card.id,
      card_message: 'Mừng sinh nhật thật vui!',
      wrap_product_id: wrap.id,
    },
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.json.data.box.image_url, boxL.image_url);
  assert.equal(preview.json.data.items[0].image_url, '/images/products/SP001.jpg');
  assert.equal(preview.json.data.items[1].image_url, '/images/products/SP011.jpg');
  assert.equal(preview.json.data.card.image_url, card.image_url);
  assert.equal(preview.json.data.wrap.image_url, wrap.image_url);

  // 4. Duplicate product_id stock bypass guard (SP029 has stock 1; passing twice with qty=1 must be rejected 409!)
  const giftSp29 = opts.json.data.gifts.find((g) => g.sku === 'SP029');
  const dupBypass = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: boxL.id,
      items: [
        { product_id: giftSp29.id, quantity: 1 },
        { product_id: giftSp29.id, quantity: 1 },
      ],
    },
  });
  assert.equal(dupBypass.status, 409);

  // 5. Saved custom box in DB cart always reprices from live DB (ignores stale cached JSON price)
  await req('DELETE', '/api/cart', { token: secondCustomerToken });
  const addCartRes = await req('POST', '/api/cart/items', {
    token: secondCustomerToken,
    body: {
      item_kind: 'custom_box',
      quantity: 1,
      box_config: {
        box_product_id: boxL.id,
        items: [{ product_id: giftSp1.id, quantity: 1 }],
        card_product_id: card.id,
        card_message: 'Live price check',
        wrap_product_id: wrap.id,
        total_box_price: 1, // tampered!
      },
    },
  });
  assert.equal(addCartRes.status, 201);
  const originalPrice = Number(giftSp1.price);
  await db.query('UPDATE products SET price = ? WHERE id = ?', [originalPrice + 10000, giftSp1.id]);
  const liveCart = await req('GET', '/api/cart', { token: secondCustomerToken });
  assert.equal(liveCart.status, 200);
  const savedBox = liveCart.json.data.custom_boxes[0];
  assert.equal(savedBox.total_box_price, Number(boxL.price) + originalPrice + 10000 + Number(card.price) + Number(wrap.price));
  assert.equal(savedBox.items[0].image_url, '/images/products/SP001.jpg');
  // Restore original price
  await db.query('UPDATE products SET price = ? WHERE id = ?', [originalPrice, giftSp1.id]);
});

test('Gmail OTP Registration Verification: 2-step flow, zero bypass, 5-attempt lockout, 60s cooldown, expiry & replay guard', async () => {
  const testEmail = 'new_gmail_user@gmail.com';

  // 1. Public email-config-status returns status with zero credentials exposed
  const cfg = await req('GET', '/api/auth/email-config-status');
  assert.equal(cfg.status, 200);
  assert.equal(typeof cfg.json.data.smtp_configured, 'boolean');
  assert.equal(cfg.json.data.user, undefined);
  assert.equal(cfg.json.data.pass, undefined);

  // 2. Direct /api/auth/register WITHOUT otp_code must be blocked (400) and create no user
  const bypass = await req('POST', '/api/auth/register', {
    body: { full_name: 'No OTP', email: testEmail, password: 'Password123' },
  });
  assert.equal(bypass.status, 400);
  const [noUser] = await db.query('SELECT id FROM users WHERE email = ?', [testEmail]);
  assert.equal(noUser.length, 0);

  // 3. Invalid inputs rejected cleanly
  const badPhone = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'Test OTP', email: testEmail, password: 'Password123', phone: 'abc' },
  });
  assert.equal(badPhone.status, 400);

  const dupRegistered = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'Duplicate', email: 'khachhang@giftcraft.vn', password: 'Password123', phone: '0912345678' },
  });
  assert.equal(dupRegistered.status, 409);

  // 4. Request OTP succeeds (200), does not create user yet, and captures 6-digit OTP in test outbox
  const step1 = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'Nguyễn Gmail', email: testEmail, password: 'Password123', phone: '0912345678' },
  });
  assert.equal(step1.status, 200);
  assert.equal(step1.json.data.email, testEmail);
  assert.equal(step1.json.data.otp_code, undefined);

  const mail1 = mailer.getLastTestEmail(testEmail);
  assert.ok(mail1 && /^\d{6}$/.test(mail1.otpCode));
  const [stillNoUser] = await db.query('SELECT id FROM users WHERE email = ?', [testEmail]);
  assert.equal(stillNoUser.length, 0);

  // 5. Immediate resend within 60 seconds is blocked with 429
  const fastResend = await req('POST', '/api/auth/register/resend-otp', { body: { email: testEmail } });
  assert.equal(fastResend.status, 429);

  // 6. 5 consecutive wrong OTP attempts persist counter in DB and lock out current OTP (429)
  const wrongOtp = mail1.otpCode === '000000' ? '111111' : '000000';
  for (let i = 1; i <= 4; i++) {
    const w = await req('POST', '/api/auth/register/verify-otp', { body: { email: testEmail, otp_code: wrongOtp } });
    assert.equal(w.status, 400, `Expected 400 on wrong attempt ${i}`);
  }
  const fifthWrong = await req('POST', '/api/auth/register/verify-otp', { body: { email: testEmail, otp_code: wrongOtp } });
  assert.equal(fifthWrong.status, 429);

  // Even entering the real OTP after 5 wrong tries MUST stay locked (429)
  const lockedEvenIfCorrect = await req('POST', '/api/auth/register/verify-otp', {
    body: { email: testEmail, otp_code: mail1.otpCode },
  });
  assert.equal(lockedEvenIfCorrect.status, 429);

  // 7. After cooldown elapses, resend-otp issues a fresh OTP and resets attempts = 0
  await db.query(
    `UPDATE email_verifications SET last_sent_at = '2020-01-01 00:00:00' WHERE email = ?`,
    [testEmail]
  );
  const resendOk = await req('POST', '/api/auth/register/resend-otp', { body: { email: testEmail } });
  assert.equal(resendOk.status, 200);
  const mail2 = mailer.getLastTestEmail(testEmail);
  assert.ok(mail2 && /^\d{6}$/.test(mail2.otpCode));

  // 8. Expired OTP is rejected (400)
  await db.query(
    `UPDATE email_verifications SET expires_at = '2020-01-01 00:00:00' WHERE email = ? AND consumed_at IS NULL`,
    [testEmail]
  );
  const expRes = await req('POST', '/api/auth/register/verify-otp', {
    body: { email: testEmail, otp_code: mail2.otpCode },
  });
  assert.equal(expRes.status, 400);

  // 9. Restore valid expiry -> verify succeeds (201), sets email_verified = 1, JWT works
  const futureUtc = new Date(Date.now() + 10 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query(
    `UPDATE email_verifications SET expires_at = ? WHERE email = ? AND consumed_at IS NULL`,
    [futureUtc, testEmail]
  );
  const verifyOk = await req('POST', '/api/auth/register/verify-otp', {
    body: { email: testEmail, otp_code: mail2.otpCode },
  });
  assert.equal(verifyOk.status, 201);
  assert.equal(verifyOk.json.data.user.email, testEmail);
  assert.equal(verifyOk.json.data.user.email_verified, true);
  assert.ok(verifyOk.json.data.token);

  const meRes = await req('GET', '/api/auth/me', { token: verifyOk.json.data.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.data.email_verified, true);

  // 10. Replaying the consumed OTP fails (400) and requesting OTP again for same email returns 409
  const replay = await req('POST', '/api/auth/register/verify-otp', {
    body: { email: testEmail, otp_code: mail2.otpCode },
  });
  assert.equal(replay.status, 400);

  const dupAfterVerify = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'Again', email: testEmail, password: 'Password123', phone: '0912345678' },
  });
  assert.equal(dupAfterVerify.status, 409);
});

test('Admin SMTP Diagnostics RBAC & Operational Error Message Preservation', async () => {
  // 1. Unauthenticated blocked (401), customer blocked (403)
  const noAuth = await req('POST', '/api/auth/admin/test-smtp', { body: {} });
  assert.equal(noAuth.status, 401);

  const custDenied = await req('POST', '/api/auth/admin/test-smtp', { token: customerToken, body: {} });
  assert.equal(custDenied.status, 403);

  // 2. Admin connectivity verify succeeds (200)
  const adminVerify = await req('POST', '/api/auth/admin/test-smtp', { token: adminToken, body: {} });
  assert.equal(adminVerify.status, 200);
  assert.equal(adminVerify.json.data.configured, true);

  // 3. Invalid test_email rejected (400), valid test_email succeeds (200)
  const badEmail = await req('POST', '/api/auth/admin/test-smtp', {
    token: adminToken,
    body: { test_email: 'not-an-email' },
  });
  assert.equal(badEmail.status, 400);

  const okSend = await req('POST', '/api/auth/admin/test-smtp', {
    token: adminToken,
    body: { test_email: 'diag.admin@gmail.com' },
  });
  assert.equal(okSend.status, 200);
  assert.equal(okSend.json.data.delivered, true);

  // 4. errorHandler preserves operational AppError(502) message while still masking unexpected 500 crashes
  const { AppError, errorHandler } = require('../src/middlewares/error.middleware');
  const mockRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(payload) {
        out.body = payload;
        return this;
      },
      out,
    };
  };

  const r1 = mockRes();
  errorHandler(new AppError(502, 'Xác thực Gmail SMTP thất bại (535).'), { method: 'POST', originalUrl: '/test' }, r1, () => {});
  assert.equal(r1.out.statusCode, 502);
  assert.equal(r1.out.body.message, 'Xác thực Gmail SMTP thất bại (535).');

  const r2 = mockRes();
  errorHandler(new Error('sensitive internal stack detail'), { method: 'GET', originalUrl: '/test' }, r2, () => {});
  assert.equal(r2.out.statusCode, 500);
  assert.equal(r2.out.body.message, 'Đã xảy ra lỗi hệ thống, vui lòng thử lại sau.');
});

test('New Requirements: Mandatory Register Phone, 3-Part Shipping Address, Admin New-Order Notifications & Auto-Best Saved Voucher Ranking', async () => {
  // 1. Mandatory phone number on account registration
  const noPhoneReg = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'No Phone User', email: 'nophone_req@gmail.com', password: 'Password123' },
  });
  assert.equal(noPhoneReg.status, 400);

  const shortPhoneReg = await req('POST', '/api/auth/register/request-otp', {
    body: { full_name: 'Short Phone', email: 'shortphone_req@gmail.com', password: 'Password123', phone: '09123' },
  });
  assert.equal(shortPhoneReg.status, 400);

  // 2. Structured 3-part shipping address validation (Province + District + House/Street)
  const missingParts = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: 'Test Addr',
      recipient_phone: '0912345678',
      shipping_address: 'Quận 1, TP. Hồ Chí Minh',
    },
  });
  assert.equal(missingParts.status, 400);

  const missingDistrict = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: 'Test Addr',
      recipient_phone: '0912345678',
      shipping_province: 'TP. Hồ Chí Minh',
      shipping_district: '',
      shipping_street: '123 Lê Lợi',
    },
  });
  assert.equal(missingDistrict.status, 400);

  // Clear existing notifications before testing new-order notification trigger
  await req('PATCH', '/api/orders/admin/notifications/read-all', { token: adminToken });

  const fullStructOrder = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: 'Trần Minh Quân',
      recipient_phone: '0912345678',
      shipping_province: 'Đà Nẵng',
      shipping_district: 'Quận Hải Châu',
      shipping_street: '88 Bạch Đằng, Phường Hải Châu 1',
    },
  });
  assert.equal(fullStructOrder.status, 201);
  assert.equal(
    fullStructOrder.json.data.order.shipping_address,
    '88 Bạch Đằng, Phường Hải Châu 1, Quận Hải Châu, Đà Nẵng'
  );
  assert.equal(fullStructOrder.json.data.order.delivery_hub, 'Đà Nẵng');

  // 3. Admin New-Order Notification created automatically + RBAC + mark read / read-all
  const custNotifDenied = await req('GET', '/api/orders/admin/notifications', { token: customerToken });
  assert.equal(custNotifDenied.status, 403);

  const notifList = await req('GET', '/api/orders/admin/notifications', { token: adminToken });
  assert.equal(notifList.status, 200);
  assert.ok(notifList.json.data.unread_count >= 1);
  const topNotif = notifList.json.data.notifications[0];
  assert.equal(topNotif.order_id, fullStructOrder.json.data.order.id);
  assert.equal(topNotif.is_read, false);

  const markOne = await req('PATCH', `/api/orders/admin/notifications/${topNotif.id}/read`, { token: adminToken });
  assert.equal(markOne.status, 200);
  const notifAfter = await req('GET', '/api/orders/admin/notifications', { token: adminToken });
  assert.equal(notifAfter.json.data.unread_count, 0);

  // 4. Saved Voucher Ranking: auto-selects highest VND discount & dynamically adapts by subtotal
  const freshEmail = `best_voucher_${Date.now()}@gmail.com`;
  const freshReg = await registerWithGmailOtp({
    full_name: 'Voucher Picker',
    email: freshEmail,
    password: 'Password123',
    phone: '0987654321',
  });
  assert.equal(freshReg.status, 201);
  const freshToken = freshReg.json.data.token;

  const vSmall = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'SAVED20K',
      description: 'Giảm cố định 20k đơn từ 100k',
      distribution_type: 'CLAIMABLE',
      discount_type: 'fixed',
      discount_value: 20000,
      min_order_value: 100000,
      usage_limit: 50,
      per_user_limit: 2,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });
  const vBig = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: {
      code: 'SAVED15PCT',
      description: 'Giảm 15% tối đa 60k đơn từ 100k',
      distribution_type: 'CLAIMABLE',
      discount_type: 'percent',
      discount_value: 15,
      max_discount: 60000,
      min_order_value: 100000,
      usage_limit: 50,
      per_user_limit: 2,
      start_at: '2026-01-01 00:00:00',
      end_at: '2027-12-31 23:59:59',
    },
  });
  assert.equal(vSmall.status, 201);
  assert.equal(vBig.status, 201);

  assert.equal((await req('POST', `/api/vouchers/${vSmall.json.data.id}/claim`, { token: freshToken })).status, 201);
  assert.equal((await req('POST', `/api/vouchers/${vBig.json.data.id}/claim`, { token: freshToken })).status, 201);

  // At 400.000đ subtotal: SAVED15PCT saves 60.000đ > SAVED20K (20.000đ) -> SAVED15PCT must be ranked #1 best choice!
  const wallet400 = await req('GET', '/api/vouchers/my-wallet?subtotal=400000', { token: freshToken });
  assert.equal(wallet400.status, 200);
  assert.equal(wallet400.json.data[0].code, 'SAVED15PCT');
  assert.equal(wallet400.json.data[0].estimated_discount, 60000);
  assert.equal(wallet400.json.data[0].is_best_choice, true);

  // At 100.000đ subtotal: SAVED20K saves 20.000đ > SAVED15PCT (15.000đ) -> SAVED20K must be ranked #1 best choice!
  const wallet100 = await req('GET', '/api/vouchers/my-wallet?subtotal=100000', { token: freshToken });
  assert.equal(wallet100.status, 200);
  assert.equal(wallet100.json.data[0].code, 'SAVED20K');
  assert.equal(wallet100.json.data[0].estimated_discount, 20000);
  assert.equal(wallet100.json.data[0].is_best_choice, true);
});

test('VNPay Sandbox Standardization (IPv4, GMT+7 ExpireDate), Demo Signing Endpoint & Retry Payment', async () => {
  // 1. IPv4 normalization & GMT+7 ExpireDate
  assert.equal(vnpay.normalizeClientIp('::1'), '127.0.0.1');
  assert.equal(vnpay.normalizeClientIp('::ffff:192.168.1.25'), '192.168.1.25');
  assert.equal(vnpay.normalizeClientIp('203.0.113.5, 10.0.0.1'), '203.0.113.5');

  const modeRes = await req('GET', '/api/payments/vnpay/mode');
  assert.equal(modeRes.status, 200);
  assert.equal(modeRes.json.data.is_demo_sandbox, true);

  // 2. Create VNPay order (hide_price=true) -> payment_url points to /vnpay-sandbox with IPv4 + vnp_ExpireDate + HMAC-SHA512
  const [stBefore] = await db.query('SELECT stock FROM products WHERE id = 8');
  const ord1 = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 8, quantity: 1 }],
      payment_method: 'VNPAY',
      hide_price: true,
      recipient_name: 'VNPay Success Test',
      recipient_phone: '0912345678',
      shipping_province: 'TP. Hồ Chí Minh',
      shipping_district: 'Quận 1',
      shipping_street: '10 Lê Duẩn, Phường Bến Nghé',
    },
  });
  assert.equal(ord1.status, 201);
  const payUrl = ord1.json.data.payment_url;
  assert.ok(payUrl.includes('/vnpay-sandbox?'));
  assert.ok(payUrl.includes('vnp_ExpireDate='));
  assert.ok(payUrl.includes('vnp_IpAddr=127.0.0.1'));
  assert.ok(payUrl.includes('vnp_SecureHash='));

  // Retry payment works for owner while PENDING_PAYMENT, blocked for other customer (403)
  const retryDenied = await req('POST', `/api/orders/${ord1.json.data.order.id}/retry-payment`, {
    token: secondCustomerToken,
  });
  assert.equal(retryDenied.status, 403);

  const retryOk = await req('POST', `/api/orders/${ord1.json.data.order.id}/retry-payment`, {
    token: customerToken,
  });
  assert.equal(retryOk.status, 200);
  assert.ok(retryOk.json.data.payment_url.includes(ord1.json.data.txn_ref));

  // Complete payment via sandbox-complete (00) -> signed return URL passes real HMAC-SHA512 /vnpay/return -> PAID & CONFIRMED!
  const signBody = { vnp_TxnRef: ord1.json.data.txn_ref, vnp_BankCode: 'NCB', vnp_ResponseCode: '00' };
  assert.equal((await req('POST', '/api/payments/vnpay/sandbox-complete', { body: signBody })).status, 401);
  assert.equal((await req('POST', '/api/payments/vnpay/sandbox-complete', { token: secondCustomerToken, body: signBody })).status, 403);
  const signOk = await req('POST', '/api/payments/vnpay/sandbox-complete', {
    token: customerToken,
    body: signBody,
  });
  assert.equal(signOk.status, 200);
  const returnQueryOk = signOk.json.data.return_url.split('?')[1];
  const cbOk = await req('GET', `/api/payments/vnpay/return?${returnQueryOk}`);
  assert.equal(cbOk.status, 200);
  assert.equal(cbOk.json.data.payment_status, 'SUCCESS');
  assert.equal(cbOk.json.data.order.status, 'CONFIRMED');
  assert.equal(cbOk.json.data.order.payment_status, 'PAID');

  // Retry on already-PAID order is rejected (400)
  const retryAfterPaid = await req('POST', `/api/orders/${ord1.json.data.order.id}/retry-payment`, {
    token: customerToken,
  });
  assert.equal(retryAfterPaid.status, 400);

  // 3. Second VNPay order cancelled via sandbox-complete (24) -> still payable, released with exact stock at the deadline
  const [stBeforeFail] = await db.query('SELECT stock FROM products WHERE id = 8');
  const ord2 = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 8, quantity: 2 }],
      payment_method: 'VNPAY',
      recipient_name: 'VNPay Cancel Test',
      recipient_phone: '0912345678',
      shipping_province: 'TP. Hồ Chí Minh',
      shipping_district: 'Quận 3',
      shipping_street: '20 Võ Văn Tần, Phường 6',
    },
  });
  assert.equal(ord2.status, 201);
  const signCancel = await req('POST', '/api/payments/vnpay/sandbox-complete', {
    token: customerToken,
    body: { vnp_TxnRef: ord2.json.data.txn_ref, vnp_BankCode: 'NCB', vnp_ResponseCode: '24' },
  });
  assert.equal(signCancel.status, 200);
  const returnQueryCancel = signCancel.json.data.return_url.split('?')[1];
  const cbCancel = await req('GET', `/api/payments/vnpay/return?${returnQueryCancel}`);
  assert.equal(cbCancel.status, 200);
  assert.equal(cbCancel.json.data.payment_status, 'FAILED');
  assert.equal(cbCancel.json.data.order.status, 'PENDING_PAYMENT');
  await backdateOrder(ord2.json.data.order.id, 18);
  assert.equal((await req('GET', '/api/health')).status, 200);

  const [stAfterFail] = await db.query('SELECT stock FROM products WHERE id = 8');
  assert.equal(Number(stAfterFail[0].stock), Number(stBeforeFail[0].stock));
  assert.equal(Number(stBefore[0].stock) - 1, Number(stAfterFail[0].stock));
});

test('QA Remediation (BUG-04 & BUG-09): Reject HTML/script tags in profile/recipient, strip HTML in card_message while keeping <3, and neutralize CSV Formula Injection', async () => {
  const { sanitizePlainText, escapeCsvCell } = require('../src/utils/sanitize');

  // 1. Profile full_name with <script> must be rejected (400)
  const badProfile = await req('PUT', '/api/auth/profile', {
    token: customerToken,
    body: { full_name: '<script>alert("xss")</script>', phone: '0909123456' },
  });
  assert.equal(badProfile.status, 400);

  // 2. Order recipient_name with HTML markup must be rejected (400)
  const badRecipient = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'COD',
      recipient_name: '<img src=x onerror=alert(1)>',
      recipient_phone: '0909123456',
      shipping_province: 'TP. Hồ Chí Minh',
      shipping_district: 'Quận 1',
      shipping_street: '10 Lê Lợi, Phường Bến Nghé',
    },
  });
  assert.equal(badRecipient.status, 400);

  // 3. Gift card message strips HTML tags while preserving innocent "<3" heart emoticon!
  const opts = await req('GET', '/api/giftbox/options');
  const box = opts.json.data.boxes[0];
  const gift = opts.json.data.gifts.find((g) => Number(g.stock) >= 2);
  const card = opts.json.data.cards[0];
  const prev = await req('POST', '/api/giftbox/preview', {
    body: {
      box_product_id: box.id,
      items: [{ product_id: gift.id, quantity: 1 }],
      card_product_id: card.id,
      card_message: '<b>Chúc mừng</b> <script>alert(1)</script> yêu bạn <3',
    },
  });
  assert.equal(prev.status, 200);
  assert.ok(!prev.json.data.card_message.includes('<script>'));
  assert.ok(!prev.json.data.card_message.includes('<b>'));
  assert.ok(prev.json.data.card_message.includes('<3'));
  assert.ok(prev.json.data.card_message.includes('Chúc mừng'));

  // 4. Unit checks for sanitizePlainText & escapeCsvCell (BUG-09 CSV Formula Injection)
  assert.equal(sanitizePlainText('  Xin chào <script>x()</script> bạn <3  '), 'Xin chào  bạn <3');
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), `"'=SUM(A1:A5)"`);
  assert.equal(escapeCsvCell('+cmd|"/C calc"!A0'), `"'+cmd|""/C calc""!A0"`);
  assert.equal(escapeCsvCell('-1+1'), `"'-1+1"`);
  assert.equal(escapeCsvCell('@HYPERLINK("http://evil")'), `"'@HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('GC20260001'), '"GC20260001"');

  // 5. Admin CSV export returns valid UTF-8 BOM CSV with OrderCode header
  const csvRes = await fetch(`${baseUrl}/api/admin/analytics/export-csv`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('OrderCode,Status,DeliveryHub'));
});

test('Pre-Launch Hardening: JSON parse 400, Deep Healthcheck, Param :id guards, Safe URL check, Env & VNPay production rules', async () => {
  // 1. Deep /api/health readiness check & X-Request-Id header
  const healthRes = await req('GET', '/api/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json.db_status, 'up');
  assert.equal(typeof healthRes.json.latency_ms, 'number');
  assert.ok(healthRes.headers.get('x-request-id'));
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');

  // 2. Malformed JSON returns 400 (NOT 500)
  const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"email": "broken@giftcraft.vn", ',
  });
  assert.equal(badJsonRes.status, 400);
  const badJsonBody = await badJsonRes.json();
  assert.equal(badJsonBody.success, false);
  assert.ok(badJsonBody.request_id);

  // 3. Invalid :id parameters & non-numeric filters return 400
  const badProdId = await req('GET', '/api/products/abc');
  assert.equal(badProdId.status, 400);
  const badOrderId = await req('GET', '/api/orders/-5', { token: customerToken });
  assert.equal(badOrderId.status, 400);
  const badCartItem = await req('PUT', '/api/cart/items/1.5', { token: customerToken, body: { quantity: 2 } });
  assert.equal(badCartItem.status, 400);
  const badMinPrice = await req('GET', '/api/products?min_price=notanumber');
  assert.equal(badMinPrice.status, 400);
  const badSuggest = await req('POST', '/api/recommendations/suggest', { body: { budget_max: 'abc' } });
  assert.equal(badSuggest.status, 400);

  // 4. Reject dangerous URL protocols (javascript:, data:)
  const badProductUrl = await req('POST', '/api/admin/products', {
    token: adminToken,
    body: {
      sku: 'SP-XSS-TEST',
      category_id: 1,
      name: 'Sản phẩm test URL',
      price: 50000,
      stock: 5,
      image_url: 'javascript:alert(document.cookie)',
    },
  });
  assert.equal(badProductUrl.status, 400);

  const badReturnUrl = await req('POST', '/api/returns', {
    token: customerToken,
    body: {
      order_id: 1,
      reason: 'Hàng lỗi cần trả lại ngay',
      evidence_url: 'data:text/html,<script>alert(1)</script>',
    },
  });
  assert.equal(badReturnUrl.status, 400);

  // 5. Env fail-fast validation & VNPay prod flag isolation (restores test env after check)
  const env = require('../src/config/env');
  const origSnapshot = {
    nodeEnv: env.nodeEnv,
    jwtSecret: env.jwtSecret,
    dbClient: env.dbClient,
    allowDemoVnpay: env.allowDemoVnpay,
    corsOrigins: env.corsOrigins,
    frontendUrl: env.frontendUrl,
    adminInitialPassword: env.adminInitialPassword,
  };
  try {
    env.nodeEnv = 'production';
    env.jwtSecret = 'giftcraft_dev_jwt_secret_key_change_in_prod';
    env.dbClient = 'sqlite';
    env.corsOrigins = [];
    assert.throws(() => env.validateProductionEnv(), /JWT_SECRET/);

    env.jwtSecret = 'StrongRandomProductionJwtSecretKeyWithMoreThan32Chars!';
    env.dbClient = 'mysql';
    env.corsOrigins = ['https://giftcraft.vercel.app'];
    env.frontendUrl = 'https://giftcraft.vercel.app';
    assert.doesNotThrow(() => env.validateProductionEnv());

    env.allowDemoVnpay = false;
    assert.equal(vnpay.isDemoSandboxMode(), false);

    env.allowDemoVnpay = true;
    assert.equal(vnpay.isDemoSandboxMode(), true);
    const safeUrl = vnpay.buildPaymentUrl({
      txnRef: 'TESTTXN001',
      amount: 150000,
      orderInfo: 'Test origin guard',
      frontendOrigin: 'https://evil-phishing.example',
    });
    assert.ok(safeUrl.startsWith('https://giftcraft.vercel.app/vnpay-sandbox'));

    // 6. Production seed admin password enforcement
    const { resolveSeedAdminPassword } = require('../../database/seed');
    env.adminInitialPassword = '';
    assert.throws(() => resolveSeedAdminPassword(), /ADMIN_INITIAL_PASSWORD/);
    env.adminInitialPassword = 'Admin@123';
    assert.throws(() => resolveSeedAdminPassword(), /ADMIN_INITIAL_PASSWORD/);
    env.adminInitialPassword = 'StrongProdAdminPassword#2026';
    assert.equal(resolveSeedAdminPassword(), 'StrongProdAdminPassword#2026');
  } finally {
    Object.assign(env, origSnapshot);
  }
});

// ---------------------------------------------------------------------------
// 29-item upgrade (FIX-01 .. FIX-29)
// ---------------------------------------------------------------------------
const ADDRESS = '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh';
let fixUser;

function orderBody(extra) {
  return { payment_method: 'COD', recipient_name: 'Người Nhận', recipient_phone: '0909123456', shipping_address: ADDRESS, ...extra };
}

async function placeOrder(body, token = fixUser.token) {
  const res = await req('POST', '/api/orders', { token, body: orderBody(body) });
  assert.equal(res.status, 201, res.text);
  return res.json.data;
}

async function advance(orderId, ...statuses) {
  for (const st of statuses) {
    const res = await req('PATCH', `/api/orders/admin/${orderId}/status`, { token: adminToken, body: statusBody(st) });
    assert.equal(res.status, 200, res.text);
  }
}

async function payVnpay({ order, txn_ref }) {
  const params = { vnp_TxnRef: txn_ref, vnp_ResponseCode: '00', vnp_TransactionNo: `T${order.id}`, vnp_Amount: String(Math.round(Number(order.total_amount) * 100)) };
  const data = vnpay.buildSignData(params);
  return req('GET', `/api/payments/vnpay/return?${data}&vnp_SecureHash=${vnpay.createSignature(data)}`);
}

async function stockOf(productId) {
  const [rows] = await db.query('SELECT stock FROM products WHERE id = ?', [productId]);
  return Number(rows[0].stock);
}

async function waitFor(check) {
  for (let i = 0; i < 50; i += 1) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
}

test('FIX setup: dedicated customer and enough stock', async () => {
  const reg = await registerWithGmailOtp({ full_name: 'Khách Nâng Cấp', email: 'fix29@test.vn', password: 'Password123' });
  assert.equal(reg.status, 201);
  fixUser = { token: reg.json.data.token, id: reg.json.data.user.id };
  await db.query("UPDATE products SET stock = 500 WHERE item_type = 'gift'");
});

test('FIX-01 & FIX-25: admin screens count the sample data like every other order', async () => {
  const [orderCount] = await db.query('SELECT COUNT(*) AS n FROM orders');
  const all = await req('GET', '/api/orders/admin/all?limit=100', { token: adminToken });
  assert.equal(all.json.pagination.total, Number(orderCount[0].n));
  const samples = await req('GET', '/api/orders/admin/all?limit=100&q=GC-SIM-', { token: adminToken });
  assert.equal(samples.json.pagination.total, 30);
  const totals = await req('GET', '/api/admin/analytics/dashboard', { token: adminToken });
  assert.equal(totals.json.data.summary.total_orders, Number(orderCount[0].n));

  // Sample orders are spread over the last 30 days, never in the future, whatever time the seed runs
  const [wrongDates] = await db.query('SELECT COUNT(*) AS n FROM orders WHERE is_simulated = 1 AND (completed_at <= created_at OR updated_at < created_at)');
  assert.equal(Number(wrongDates[0].n), 0);
  const DAY = 86400000;
  for (const clock of ['2027-01-04T16:59:59Z', '2027-01-04T17:00:00Z', '2027-03-01T02:30:00Z']) {
    const now = Date.parse(clock);
    const schedule = buildSampleOrderSchedule(300, now);
    assert.equal(schedule.length, 300);
    assert.ok(schedule.every((o) => o.createdMs < o.updatedMs && o.updatedMs < now && now - o.createdMs < 31 * DAY));
    const soldDays = new Set(schedule.filter((o) => o.status === 'COMPLETED').map((o) => Math.floor((o.updatedMs + 7 * 3600 * 1000) / DAY)));
    assert.equal(soldDays.size, 29);
  }

  // Older databases only have single-gift samples: one start rebuilds them, a later start only moves the dates
  const sampleState = async () => {
    const [rows] = await db.query(
      `SELECT o.id, o.order_code, o.status, o.subtotal, o.total_amount, p.amount,
              (SELECT COALESCE(SUM(line_total), 0) FROM order_items WHERE order_id = o.id) AS single_total,
              (SELECT COALESCE(SUM(total_box_price * quantity), 0) FROM order_gift_boxes WHERE order_id = o.id) AS box_total,
              (SELECT COALESCE(SUM(line_total), 0) FROM order_combos WHERE order_id = o.id) AS combo_total,
              (SELECT COUNT(*) FROM reviews r WHERE r.order_id = o.id) AS reviews
       FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.is_simulated = 1 ORDER BY o.id`
    );
    return rows;
  };
  const realState = async () =>
    JSON.stringify((await db.query('SELECT id, status, subtotal, total_amount, created_at, updated_at, completed_at FROM orders WHERE is_simulated = 0 ORDER BY id'))[0]);
  const seeded = await sampleState();
  for (const o of seeded) {
    assert.equal(Number(o.single_total) + Number(o.box_total) + Number(o.combo_total), Number(o.subtotal), o.order_code);
    assert.equal(Number(o.amount), Number(o.total_amount), o.order_code);
  }
  for (const kind of ['single_total', 'box_total', 'combo_total']) assert.ok(seeded.some((o) => Number(o[kind]) > 0), kind);
  assert.deepEqual(await refreshSampleOrders(), { updated: 0, rebuilt: false });

  // Databases seeded earlier still carry the old placeholder wording: a start replaces it, without changing any date
  const sampleTexts = async () =>
    (await db.query(
      `SELECT o.order_code, o.recipient_name, o.recipient_phone, o.shipping_address, o.updated_at, u.full_name, h.location_note
       FROM orders o JOIN users u ON u.id = o.user_id JOIN order_status_history h ON h.order_id = o.id
       WHERE o.is_simulated = 1 ORDER BY o.id, h.id`
    ))[0];
  const freshTexts = await sampleTexts();
  assert.ok(freshTexts.every((o) => o.recipient_name === o.full_name && o.recipient_phone && o.shipping_address && !/mô phỏng/.test(o.location_note)));
  await db.query("UPDATE order_status_history SET location_note = CONCAT('Cập nhật tự động dữ liệu mô phỏng (', status, ')') WHERE order_id IN (SELECT id FROM orders WHERE is_simulated = 1)");
  await db.query("UPDATE orders SET recipient_name = 'Người nhận mẫu', recipient_phone = '0909000111', shipping_address = 'TP. Thủ Đức, TP.HCM', updated_at = updated_at WHERE is_simulated = 1");
  await refreshSampleOrders();
  assert.deepEqual(await sampleTexts(), freshTexts);

  const realBefore = await realState();
  const simIds = "(SELECT id FROM orders WHERE is_simulated = 1)";
  await db.query(`DELETE FROM order_gift_box_items WHERE order_gift_box_id IN (SELECT id FROM order_gift_boxes WHERE order_id IN ${simIds})`);
  await db.query(`DELETE FROM order_gift_boxes WHERE order_id IN ${simIds}`);
  await db.query(`DELETE FROM order_combo_items WHERE order_combo_id IN (SELECT id FROM order_combos WHERE order_id IN ${simIds})`);
  await db.query(`DELETE FROM order_combos WHERE order_id IN ${simIds}`);
  // Somebody already handled this sample order, so it stays as it is
  const handled = seeded.find((o) => o.status === 'CONFIRMED');
  await db.query("UPDATE orders SET status = 'PACKING', subtotal = 1 WHERE id = ?", [handled.id]);
  assert.deepEqual(await refreshSampleOrders(), { updated: seeded.length - 1, rebuilt: true });
  const [kept] = await db.query('SELECT status, subtotal FROM orders WHERE id = ?', [handled.id]);
  assert.deepEqual([kept[0].status, Number(kept[0].subtotal)], ['PACKING', 1]);
  const others = (rows) => rows.filter((o) => o.id !== handled.id);
  assert.deepEqual(others(await sampleState()), others(seeded));
  const threeDaysLater = Date.now() + 3 * DAY;
  assert.deepEqual(await refreshSampleOrders({ nowMs: threeDaysLater }), { updated: seeded.length - 1, rebuilt: false });
  assert.deepEqual(await refreshSampleOrders({ nowMs: threeDaysLater }), { updated: 0, rebuilt: false });
  assert.equal(await realState(), realBefore, 'real orders are never touched');
  // Back to today for the tests below
  await refreshSampleOrders();

  const crm = await req('GET', '/api/admin/crm/customers?limit=5&page=1', { token: adminToken });
  assert.ok(crm.json.data.length <= 5);
  const sampleCustomers = await req('GET', '/api/admin/crm/customers?q=sim_user_', { token: adminToken });
  assert.equal(sampleCustomers.json.pagination.total, 10);
  const found = await req('GET', '/api/admin/crm/customers?q=fix29', { token: adminToken });
  assert.equal(found.json.pagination.total, 1);
  assert.equal(found.json.data[0].tier, 'Khách mới');
  const vip = await req('GET', `/api/admin/crm/customers?limit=200&tier=${encodeURIComponent('VIP')}`, { token: adminToken });
  assert.ok(vip.json.data.every((c) => c.tier === 'VIP'));
});

test('FIX-03: an unpaid VNPay order older than 15 minutes is released by the health ping', async () => {
  const before = await stockOf(12);
  const placed = await placeOrder({ items: [{ product_id: 12, quantity: 2 }], payment_method: 'VNPAY' });
  const session = await req('GET', `/api/payments/vnpay/session/${placed.txn_ref}`, { token: fixUser.token });
  assert.equal(session.status, 200);
  assert.ok(session.json.data.remaining_seconds > 800 && session.json.data.remaining_seconds <= 900);
  assert.equal(await stockOf(12), before - 2);

  // Two extra minutes let a payment made in the last seconds reach the shop
  await backdateOrder(placed.order.id, 16);
  assert.equal((await req('GET', '/api/health')).status, 200);
  assert.equal(await stockOf(12), before - 2);
  await backdateOrder(placed.order.id, 18);
  assert.equal((await req('GET', '/api/health')).status, 200);
  assert.equal(await stockOf(12), before);
  const [rows] = await db.query('SELECT status FROM orders WHERE id = ?', [placed.order.id]);
  assert.equal(rows[0].status, 'PAYMENT_FAILED');
});

test('FIX-04 & FIX-13: cart caps combos by component stock, reports shared demand, edits messages in place', async () => {
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];
  const gift = combo.items.find((i) => i.item_type === 'gift');
  const before = await stockOf(gift.product_id);
  await db.query('UPDATE products SET stock = 3 WHERE id = ?', [gift.product_id]);

  const tooMany = await req('POST', '/api/cart/items', { token: fixUser.token, body: { item_kind: 'combo', combo_id: combo.id, quantity: 4 } });
  assert.equal(tooMany.status, 409);
  await req('POST', '/api/cart/items', { token: fixUser.token, body: { item_kind: 'combo', combo_id: combo.id, quantity: 2 } });
  await req('POST', '/api/cart/items', { token: fixUser.token, body: { product_id: gift.product_id, quantity: 2 } });
  const cart = (await req('GET', '/api/cart', { token: fixUser.token })).json.data;
  assert.equal(cart.combos[0].max_qty, 3);
  const conflict = cart.stock_conflicts.find((c) => c.product_id === gift.product_id);
  assert.equal(conflict.needed, 4);
  assert.equal(conflict.available, 3);

  const edited = await req('PUT', `/api/cart/items/${cart.combos[0].cart_item_id}/config`, { token: fixUser.token, body: { card_message: 'Lời chúc mới' } });
  assert.equal(edited.json.data.combos[0].card_message, 'Lời chúc mới');
  await req('DELETE', '/api/cart', { token: fixUser.token });
  await db.query('UPDATE products SET stock = ? WHERE id = ?', [before, gift.product_id]);
});

test('FIX-15: guest cart preview uses live prices, caps stock and stores nothing', async () => {
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];
  const boxes = (await req('GET', '/api/products?item_type=box&limit=5')).json.data;
  const [before] = await db.query('SELECT COUNT(*) AS n FROM cart_items');
  const res = await req('POST', '/api/cart/preview', {
    body: {
      items: [{ product_id: 1, quantity: 2, price: 1 }, { product_id: 2, quantity: 99999 }, { product_id: 999999, quantity: 1 }],
      combos: [{ uid: 'g-1', combo_id: combo.id, quantity: 1, card_message: 'Chúc mừng' }],
      custom_boxes: [{ uid: 'g-2', box_product_id: boxes[0].id, items: [{ product_id: 1, quantity: 1 }], quantity: 1 }],
    },
  });
  assert.equal(res.status, 200, res.text);
  const { items, combos, custom_boxes: customBoxes, warnings } = res.json.data;
  assert.equal(items.length, 2);
  assert.ok(items[0].price > 1);
  assert.equal(items[1].quantity, items[1].stock);
  assert.equal(warnings.length, 1);
  assert.equal(combos[0].uid, 'g-1');
  assert.equal(customBoxes[0].id, 'g-2');
  const [after] = await db.query('SELECT COUNT(*) AS n FROM cart_items');
  assert.equal(Number(after[0].n), Number(before[0].n));
  assert.equal((await req('POST', '/api/cart/preview', { body: { items: 'x', combos: [null] } })).status, 200);
});

test('FIX-05, FIX-10 & FIX-22: failed delivery waits for the parcel, refund and voucher are handled once', async () => {
  const v = await req('POST', '/api/vouchers/admin', {
    token: adminToken,
    body: { code: 'ONCE1', distribution_type: 'MANUAL_CODE', discount_type: 'fixed', discount_value: 10000, min_order_value: 0, usage_limit: 1, per_user_limit: 1, start_at: '2026-01-01T00:00:00.000Z', end_at: '2099-01-01T00:00:00.000Z' },
  });
  assert.equal(v.status, 201);
  const placed = await placeOrder({ items: [{ product_id: 13, quantity: 2 }], payment_method: 'VNPAY', voucher_code: 'ONCE1' });
  const oid = placed.order.id;
  assert.equal((await payVnpay(placed)).status, 200);
  const afterSale = await stockOf(13);

  await advance(oid, 'PACKING');
  const noTracking = await req('PATCH', `/api/orders/admin/${oid}/status`, { token: adminToken, body: { status: 'SHIPPING', carrier_name: 'GHN' } });
  assert.equal(noTracking.status, 400);
  await advance(oid, 'SHIPPING', 'DELIVERY_FAILED');
  assert.equal(await stockOf(13), afterSale);
  // FIX-62: the parcel can still go out again, so nobody else may take this single-use voucher yet
  const checkVoucher = () => req('POST', '/api/vouchers/validate', { token: fixUser.token, body: { code: 'ONCE1', subtotal: 100000 } });
  assert.equal((await checkVoucher()).status, 400);

  const tooMuch = await req('POST', `/api/orders/admin/${oid}/confirm-return-receipt`, { token: adminToken, body: { restock_items: [{ product_id: 13, quantity: 3 }] } });
  assert.equal(tooMuch.status, 400);
  const receipt = await req('POST', `/api/orders/admin/${oid}/confirm-return-receipt`, { token: adminToken, body: { restock_items: [{ product_id: 13, quantity: 1 }], damaged_note: '1 món vỡ' } });
  assert.equal(receipt.status, 200);
  assert.equal(await stockOf(13), afterSale + 1);
  assert.equal((await checkVoucher()).status, 200);

  // Re-sending the same status must not queue the same parcel for restocking again
  await advance(oid, 'DELIVERY_FAILED');
  const twice = await req('POST', `/api/orders/admin/${oid}/confirm-return-receipt`, { token: adminToken, body: { restock_items: [{ product_id: 13, quantity: 1 }] } });
  assert.equal(twice.status, 409);

  const refund = await req('POST', `/api/orders/admin/${oid}/complete-refund`, { token: adminToken, body: { refund_amount_actual: 50000, refund_reference: 'FT001' } });
  assert.equal(refund.status, 200);
  assert.equal(refund.json.data.refund_status, 'REFUNDED');
  const [pay] = await db.query('SELECT status FROM payments WHERE order_id = ?', [oid]);
  assert.equal(pay[0].status, 'REFUNDED');
  assert.equal((await req('POST', `/api/orders/admin/${oid}/complete-refund`, { token: adminToken, body: {} })).status, 400);
  assert.ok(await waitFor(() => mailer.getTestCustomerEmails('fix29@test.vn').some((m) => m.kind === 'REFUNDED' && JSON.stringify(m.rows).includes('FT001'))));
});

test('FIX-06: freeship is decided by the amount left after the voucher', async () => {
  const [p] = await db.query('SELECT price FROM products WHERE id = 9');
  const price = Number(p[0].price);
  const [m] = await db.query("SELECT * FROM shipping_methods WHERE code = 'OUTER_STD'");
  const base = { shipping_method_id: m[0].id, delivery_hub: 'Hà Nội', subtotal: 520000 };
  const full = await req('POST', '/api/shipping/calculate', { body: base });
  assert.equal(full.json.data.shipping_fee, 0);
  assert.equal(full.json.data.shipping_subsidy, Number(m[0].fee));
  const discounted = await req('POST', '/api/shipping/calculate', { body: { ...base, discount_amount: 50000 } });
  assert.equal(discounted.json.data.shipping_fee, Number(m[0].fee));
  assert.ok(price > 0);

  // FIX-21: capped subsidy
  await req('PUT', `/api/shipping/admin/methods/${m[0].id}`, { token: adminToken, body: { max_freeship_discount: 15000 } });
  const capped = await req('POST', '/api/shipping/calculate', { body: base });
  assert.equal(capped.json.data.shipping_fee, Number(m[0].fee) - 15000);
  await req('PUT', `/api/shipping/admin/methods/${m[0].id}`, { token: adminToken, body: { max_freeship_discount: '' } });
});

test('FIX-08: standard delivery and other provinces cannot be booked for today', async () => {
  const inner = await req('POST', '/api/orders', { token: fixUser.token, body: orderBody({ items: [{ product_id: 14, quantity: 1 }], shipping_method_id: 1, delivery_date: vnDate(0) }) });
  assert.equal(inner.status, 400);
  const outer = await req('POST', '/api/orders', {
    token: fixUser.token,
    body: orderBody({ items: [{ product_id: 14, quantity: 1 }], shipping_address: '1 Trần Phú, Quận Ba Đình, Hà Nội', delivery_hub: 'Hà Nội', delivery_date: vnDate(0) }),
  });
  assert.equal(outer.status, 400);
});

test('FIX-12: password reset by OTP revokes sessions; VNPay order can switch to COD and be reordered', async () => {
  const reg = await registerWithGmailOtp({ full_name: 'Quên Mật Khẩu', email: 'forgot@test.vn', password: 'OldPassword1' });
  assert.equal((await req('POST', '/api/auth/forgot-password/request-otp', { body: { email: 'forgot@test.vn' } })).status, 200);
  const { otpCode } = mailer.getLastTestEmail('forgot@test.vn');
  const wrong = await req('POST', '/api/auth/forgot-password/reset', { body: { email: 'forgot@test.vn', otp_code: otpCode === '111111' ? '222222' : '111111', new_password: 'NewPassword1' } });
  assert.equal(wrong.status, 400);
  const ok = await req('POST', '/api/auth/forgot-password/reset', { body: { email: 'forgot@test.vn', otp_code: otpCode, new_password: 'NewPassword1' } });
  assert.equal(ok.status, 200);
  assert.equal((await req('GET', '/api/auth/me', { token: reg.json.data.token })).status, 401);
  assert.equal((await req('POST', '/api/auth/login', { body: { email: 'forgot@test.vn', password: 'NewPassword1' } })).status, 200);

  const placed = await placeOrder({ items: [{ product_id: 15, quantity: 1 }], payment_method: 'VNPAY' });
  const cod = await req('POST', `/api/orders/${placed.order.id}/switch-to-cod`, { token: fixUser.token });
  assert.equal(cod.json.data.payment_method, 'COD');
  assert.equal(cod.json.data.status, 'PENDING_CONFIRMATION');
  const re = await req('POST', `/api/orders/${placed.order.id}/reorder`, { token: fixUser.token });
  assert.equal(re.json.data.added_count, 1);
  await req('DELETE', '/api/cart', { token: fixUser.token });
});

test('FIX-14, FIX-20 & FIX-29: honest match percent, suggested box within limits, rule CRUD', async () => {
  const none = await req('POST', '/api/recommendations/suggest', { body: { recipient: 'Không tồn tại', budget_max: 600000 } });
  assert.ok(none.json.data.suggestions.every((s) => s.match_percent === 0));
  const some = await req('POST', '/api/recommendations/suggest', { body: { recipient: 'Bạn bè', occasion: 'Sinh nhật', budget_max: 600000 } });
  const box = some.json.data.suggested_box;
  assert.ok(box.items.length >= 2 && box.total_price <= 600000 && box.used_capacity <= box.box.max_capacity);

  const rule = await req('POST', '/api/recommendations/admin/rules', { token: adminToken, body: { name: 'Quy tắc thử', recipient_tag: 'Bạn bè', boost_score: 10 } });
  const upd = await req('PATCH', `/api/recommendations/admin/rules/${rule.json.data.id}`, { token: adminToken, body: { hobby_tag: 'Dễ thương' } });
  assert.equal(upd.json.data.hobby_tag, 'Dễ thương');
  assert.equal(upd.json.data.recipient_tag, 'Bạn bè');
  assert.equal((await req('DELETE', `/api/recommendations/admin/rules/${rule.json.data.id}`, { token: adminToken })).status, 200);
});

test('FIX-17 & FIX-18: product stats, pairing, back-in-stock email and combo detail', async () => {
  const best = await req('GET', '/api/products?item_type=gift&sort=best_selling&limit=50');
  const sold = best.json.data.map((p) => Number(p.sold_count));
  assert.deepEqual(sold, [...sold].sort((a, b) => b - a));
  const picked = await req('GET', '/api/products?ids=3,5,abc');
  assert.deepEqual(picked.json.data.map((p) => p.id).sort(), [3, 5]);
  assert.equal((await req('GET', '/api/products?ids=')).json.data.length, 0);
  const detail = await req('GET', '/api/products/1');
  assert.ok(detail.json.data.related_products.length > 0);
  assert.ok(detail.json.data.frequently_paired.every((p) => p.cost_price === undefined));

  await db.query('UPDATE products SET stock = 0 WHERE id = 20');
  assert.equal((await req('POST', '/api/products/20/stock-alert', { body: { email: 'cho@test.vn' } })).status, 201);
  assert.equal((await req('POST', '/api/products/21/stock-alert', { body: { email: 'cho@test.vn' } })).status, 400);
  await req('POST', '/api/admin/products/20/restock', { token: adminToken, body: { quantity: 500 } });
  assert.ok(await waitFor(() => mailer.getTestCustomerEmails('cho@test.vn').length === 1));

  const combo = (await req('GET', '/api/giftbox/combos')).json.data[1];
  const comboDetail = await req('GET', `/api/giftbox/combos/${combo.id}`);
  assert.equal(comboDetail.json.data.retail_total, combo.items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0));
  assert.equal(comboDetail.text.includes('cost_'), false);
  assert.equal((await req('GET', '/api/giftbox/combos/999999')).status, 404);
});

test('FIX-21, FIX-23 & FIX-27: address book, customer emails and partial checkout', async () => {
  for (const pid of [16, 17]) await req('POST', '/api/cart/items', { token: fixUser.token, body: { product_id: pid, quantity: 1 } });
  const cart = (await req('GET', '/api/cart', { token: fixUser.token })).json.data;
  const line = cart.items.find((i) => i.product_id === 16);
  const placed = await placeOrder({
    items: [{ product_id: 16, quantity: 1 }], cart_item_ids: [line.cart_item_id], save_address: true,
    is_gift_for_other: true, sender_name: 'Người Gửi', sender_phone: '0911222333', delivery_note: 'Gọi trước khi giao',
  });
  const left = (await req('GET', '/api/cart', { token: fixUser.token })).json.data;
  assert.deepEqual(left.items.map((i) => i.product_id), [17]);
  assert.equal(placed.order.delivery_note, 'Gọi trước khi giao');
  await req('DELETE', '/api/cart', { token: fixUser.token });

  const book = (await req('GET', '/api/auth/addresses', { token: fixUser.token })).json.data;
  assert.equal(book.length, 1);
  assert.equal(Number(book[0].is_default), 1);
  const addr = { label: 'Cơ quan', recipient_name: 'Anh Ba', recipient_phone: '0909000999', province: 'Hà Nội', district: 'Ba Đình', street: '1 Trần Phú' };
  const second = await req('POST', '/api/auth/addresses', { token: fixUser.token, body: { ...addr, is_default: true } });
  assert.equal(second.json.data.filter((a) => Number(a.is_default)).length, 1);
  assert.equal((await req('POST', '/api/auth/addresses', { token: fixUser.token, body: addr })).status, 201);
  assert.equal((await req('POST', '/api/auth/addresses', { token: fixUser.token, body: addr })).status, 400);
  const foreign = await req('DELETE', `/api/auth/addresses/${book[0].id}`, { token: secondCustomerToken });
  assert.equal(foreign.status, 404);
  const removed = await req('DELETE', `/api/auth/addresses/${second.json.data[0].id}`, { token: fixUser.token });
  assert.equal(removed.json.data.filter((a) => Number(a.is_default)).length, 1);

  await advance(placed.order.id, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');
  const kinds = () => mailer.getTestCustomerEmails('fix29@test.vn').filter((m) => JSON.stringify(m.rows).includes(placed.order.order_code)).map((m) => m.kind);
  assert.ok(await waitFor(() => ['CREATED', 'SHIPPING', 'COMPLETED'].every((k) => kinds().includes(k))));

  const me = await req('GET', '/api/auth/me', { token: fixUser.token });
  assert.equal(me.json.data.loyalty_stats.completed_orders, 1);
});

test('FIX-22: a running voucher can be edited but its value is frozen after first use', async () => {
  const list = (await req('GET', '/api/vouchers/admin', { token: adminToken })).json.data;
  const used = list.find((v) => v.code === 'GIFT10');
  const ok = await req('PATCH', `/api/vouchers/admin/${used.id}`, { token: adminToken, body: { max_discount: 60000, per_user_limit: 4, end_at: '2098-01-01T00:00:00+07:00' } });
  assert.equal(ok.status, 200);
  const [row] = await db.query('SELECT max_discount, per_user_limit, is_active FROM vouchers WHERE id = ?', [used.id]);
  assert.deepEqual([Number(row[0].max_discount), Number(row[0].per_user_limit), Number(row[0].is_active)], [60000, 4, 1]);
  assert.equal((await req('PATCH', `/api/vouchers/admin/${used.id}`, { token: adminToken, body: { discount_value: 50 } })).status, 400);
  const pub = (await req('GET', '/api/vouchers/public')).json;
  assert.ok(pub.upcoming.some((v) => v.code === 'FUTURE2028'));
  assert.ok(pub.active.every((v) => v.computed_status !== 'UPCOMING'));

  // Times are stored in UTC: a code ending or starting in 3 hours is judged right whatever the server's own time zone
  const [[saved]] = await db.query('SELECT start_at, end_at FROM vouchers WHERE id = ?', [used.id]);
  const utcIn = (hours) => new Date(Date.now() + hours * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const statusWith = async (startHours, endHours) => {
    await db.query('UPDATE vouchers SET start_at = ?, end_at = ? WHERE id = ?', [utcIn(startHours), utcIn(endHours), used.id]);
    return (await req('GET', '/api/vouchers/admin', { token: adminToken })).json.data.find((v) => v.id === used.id).computed_status;
  };
  assert.deepEqual([await statusWith(-3, 3), await statusWith(3, 6), await statusWith(-6, -3)], ['ACTIVE', 'UPCOMING', 'EXPIRED']);
  await db.query('UPDATE vouchers SET start_at = ?, end_at = ? WHERE id = ?', [saved.start_at, saved.end_at, used.id]);
});

test('FIX-24 & FIX-25: returns (2 tries, faulty items, bank), review edit once, low rating alert', async () => {
  const placed = await placeOrder({ items: [{ product_id: 18, quantity: 2 }] });
  const oid = placed.order.id;
  await advance(oid, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');

  const rev = await req('POST', '/api/reviews', { token: fixUser.token, body: { order_id: oid, product_id: 18, rating: 2, packaging_rating: 4, comment: 'Hơi thất vọng' } });
  assert.equal(rev.status, 201);
  const edit = (rating) => req('PUT', `/api/reviews/${rev.json.data.id}`, { token: fixUser.token, body: { rating } });
  assert.equal((await edit(4)).status, 200);
  assert.equal((await edit(5)).status, 400);
  const four = await req('GET', '/api/reviews/admin?rating=4&unreplied=1', { token: adminToken });
  assert.ok(four.json.data.some((r) => r.id === rev.json.data.id));
  const low = await req('GET', '/api/reviews/admin?max_rating=3&limit=100', { token: adminToken });
  assert.equal(low.status, 200);
  assert.ok(low.json.data.every((r) => r.rating <= 3) && !low.json.data.some((r) => r.id === rev.json.data.id));
  assert.equal((await req('GET', '/api/reviews/admin?max_rating=9', { token: adminToken })).status, 400);

  const body = { order_id: oid, request_type: 'REFUND', reason: 'Một món bị vỡ', faulty_items: [{ product_id: 18, quantity: 1 }], bank_name: 'VCB', bank_account: '0123 456 789', bank_holder: 'NGUYEN A' };
  assert.equal((await req('POST', '/api/returns', { token: fixUser.token, body: { ...body, faulty_items: [{ product_id: 18, quantity: 3 }] } })).status, 400);
  assert.equal((await req('POST', '/api/returns', { token: fixUser.token, body: { ...body, bank_holder: '' } })).status, 400);
  const reject = async () => {
    const r = await req('POST', '/api/returns', { token: fixUser.token, body });
    assert.equal(r.status, 201, r.text);
    await req('PATCH', `/api/returns/admin/${r.json.data.id}`, { token: adminToken, body: { status: 'REJECTED' } });
  };
  await reject();
  await reject();
  assert.equal((await req('POST', '/api/returns', { token: fixUser.token, body })).status, 400);

  const notif = await req('GET', '/api/orders/admin/notifications?limit=100', { token: adminToken });
  const types = new Set(notif.json.data.notifications.map((n) => n.type));
  assert.ok(types.has('NEW_RETURN') && types.has('LOW_RATING') && types.has('PENDING_REFUND'));
  assert.ok(notif.json.data.action_counts.pending_confirmation >= 1);
});

test('FIX-25: crossing the low-stock threshold alerts exactly once', async () => {
  await db.query('UPDATE products SET stock = 7, low_stock_threshold = 5 WHERE id = 19');
  const count = async () => Number((await db.query("SELECT COUNT(*) AS n FROM admin_notifications WHERE type = 'LOW_STOCK'"))[0][0].n);
  const before = await count();
  await placeOrder({ items: [{ product_id: 19, quantity: 2 }] });
  assert.equal(await count(), before + 1);
  await placeOrder({ items: [{ product_id: 19, quantity: 1 }] });
  assert.equal(await count(), before + 1);
});

test('FIX-25: analytics trend, channel mix and CSV profit columns agree', async () => {
  const dash = (await req('GET', '/api/admin/analytics/dashboard', { token: adminToken })).json.data;
  assert.equal(dash.daily_trend.length, 30);
  assert.equal(dash.daily_trend.at(-1).date, vnDate(0));
  const mix = dash.channel_mix;
  assert.ok(mix.single.revenue > 0 && mix.custom_box.revenue > 0);
  assert.ok(dash.summary.aov > 0);

  const csv = (await req('GET', '/api/admin/analytics/export-csv', { token: adminToken })).text.replace('\uFEFF', '').split('\n');
  const header = csv[0].split(',');
  const sum = (name) => csv.slice(1).reduce((s, line) => s + Number(line.slice(1, -1).split('","')[header.indexOf(name)]), 0);
  assert.equal(sum('Cogs'), dash.summary.estimated_cogs);
  assert.equal(sum('GrossProfit'), dash.summary.gross_profit);
});

test('FIX-29: staff can process orders but never sees cost, profit, CRM or refunds; customers never see cost', async () => {
  await registerWithGmailOtp({ full_name: 'Nhân Viên Kho', email: 'staff@test.vn', password: 'Password123' });
  assert.equal((await req('PATCH', '/api/admin/crm/staff', { token: fixUser.token, body: { email: 'staff@test.vn', role: 'staff' } })).status, 403);
  assert.equal((await req('PATCH', '/api/admin/crm/staff', { token: adminToken, body: { email: 'staff@test.vn', role: 'staff' } })).status, 200);
  assert.equal((await req('PATCH', '/api/admin/crm/staff', { token: adminToken, body: { email: 'admin@giftcraft.vn', role: 'customer' } })).status, 404);
  const staff = (await req('POST', '/api/auth/login', { body: { email: 'staff@test.vn', password: 'Password123' } })).json.data.token;

  const placed = await placeOrder({ items: [{ product_id: 1, quantity: 1 }], combos: [{ combo_id: 2, quantity: 1 }] });
  for (const token of [staff, fixUser.token]) {
    const detail = await req('GET', `/api/orders/${placed.order.id}`, { token });
    assert.equal(detail.status, 200);
    assert.equal(detail.text.includes('cost_price'), false);
  }
  assert.ok((await req('GET', `/api/orders/${placed.order.id}`, { token: adminToken })).text.includes('cost_price'));
  assert.equal((await req('GET', '/api/admin/products', { token: staff })).text.includes('cost_price'), false);
  assert.equal((await req('GET', '/api/admin/inventory-logs', { token: staff })).status, 200);
  assert.equal((await req('PATCH', `/api/orders/admin/${placed.order.id}/status`, { token: staff, body: { status: 'CONFIRMED' } })).status, 200);
  for (const path of ['/api/admin/analytics/dashboard', '/api/admin/analytics/export-csv', '/api/admin/crm/customers', '/api/vouchers/admin', '/api/shipping/admin/methods', '/api/returns/admin']) {
    assert.equal((await req('GET', path, { token: staff })).status, 403, path);
  }
  assert.equal((await req('POST', `/api/orders/admin/${placed.order.id}/complete-refund`, { token: staff, body: {} })).status, 403);
  assert.equal((await req('PUT', '/api/admin/products/1', { token: staff, body: { price: 1 } })).status, 403);
});

// ---------------------------------------------------------------------------
// Second review (FIX-31, FIX-32)
// ---------------------------------------------------------------------------
async function orderRow(orderId) {
  const [rows] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
  return rows[0];
}

async function paymentRows(orderId) {
  const [rows] = await db.query('SELECT provider, status, response_code FROM payments WHERE order_id = ? ORDER BY id', [orderId]);
  return rows.map((r) => `${r.provider}:${r.status}:${r.response_code}`);
}

async function placeSwitchedToCod() {
  const placed = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], payment_method: 'VNPAY' });
  assert.equal((await req('POST', `/api/orders/${placed.order.id}/switch-to-cod`, { token: fixUser.token })).status, 200);
  return placed;
}

test('FIX-31: a VNPay payment after switching to COD makes the order prepaid, never free', async () => {
  for (const path of [[], ['CONFIRMED'], ['CONFIRMED', 'PACKING'], ['CONFIRMED', 'PACKING', 'SHIPPING']]) {
    const placed = await placeSwitchedToCod();
    const oid = placed.order.id;
    await advance(oid, ...path);
    const stock = await stockOf(18);

    const res = await payVnpay(placed);
    assert.equal(res.json.data.payment_status, 'SUCCESS');
    const order = await orderRow(oid);
    assert.deepEqual(
      [order.payment_method, order.payment_status, order.refund_status, order.status],
      ['VNPAY', 'PAID', 'NONE', path.at(-1) || 'CONFIRMED']
    );
    assert.deepEqual(await paymentRows(oid), ['VNPAY:SUCCESS:00']);
    assert.equal(await stockOf(18), stock);

    // The gateway reports the same payment twice (return + IPN): nothing may change
    assert.equal((await payVnpay(placed)).json.data.already_processed, true);
    const [bells] = await db.query("SELECT message FROM admin_notifications WHERE order_id = ? AND type = 'COD_PAID_ONLINE'", [oid]);
    assert.equal(bells.length, 1);
    if (path.at(-1) === 'SHIPPING') assert.match(bells[0].message, /đơn vị vận chuyển/);
    assert.equal((await req('POST', `/api/orders/admin/${oid}/complete-refund`, { token: adminToken, body: {} })).status, 400);
  }
});

test('FIX-31: cash collected and VNPay paid later means the extra payment is refunded and the sale stays', async () => {
  const placed = await placeSwitchedToCod();
  const oid = placed.order.id;
  await advance(oid, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');

  assert.equal((await payVnpay(placed)).json.data.late_payment_needs_refund, true);
  assert.equal((await orderRow(oid)).refund_status, 'PENDING_REFUND');
  assert.equal((await payVnpay(placed)).json.data.already_processed, true);

  const refund = await req('POST', `/api/orders/admin/${oid}/complete-refund`, { token: adminToken, body: {} });
  assert.equal(refund.status, 200, refund.text);
  const order = await orderRow(oid);
  assert.deepEqual([order.status, order.payment_status, order.refund_status], ['COMPLETED', 'PAID', 'REFUNDED']);
  assert.deepEqual(await paymentRows(oid), ['VNPAY:REFUNDED:REFUNDED_MANUAL', 'COD:SUCCESS:COD_PAID']);
});

test('FIX-31: paying after the switched order was cancelled still goes to the refund queue', async () => {
  const placed = await placeSwitchedToCod();
  const oid = placed.order.id;
  assert.equal((await req('POST', `/api/orders/${oid}/cancel`, { token: fixUser.token, body: {} })).status, 200);
  assert.equal((await payVnpay(placed)).json.data.late_payment_needs_refund, true);
  assert.equal((await req('POST', `/api/orders/admin/${oid}/complete-refund`, { token: adminToken, body: {} })).status, 200);
  const order = await orderRow(oid);
  assert.deepEqual([order.status, order.payment_status, order.refund_status], ['CANCELLED', 'REFUNDED', 'REFUNDED']);
});

test('FIX-32: people sharing one network are not blocked by each other', async () => {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const env = require('../src/config/env');
  const { applyRateLimits } = require('../src/middlewares/rateLimit.middleware');

  const mini = express();
  mini.use(express.json());
  applyRateLimits(mini, { account: 6, guestIp: 25, credentialFailures: 3, orders: 2 });
  mini.post('/api/auth/login', (r, res) => res.sendStatus(r.body.ok ? 200 : 401));
  mini.post('/api/orders', (r, res) => res.sendStatus(r.body.ok ? 201 : 400));
  mini.use('/api', (r, res) => res.sendStatus(200));
  const miniServer = http.createServer(mini);
  await new Promise((resolve) => miniServer.listen(0, '127.0.0.1', resolve));
  const call = (path, { token, body } = {}) =>
    fetch(`http://127.0.0.1:${miniServer.address().port}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body),
    });
  const tokenOf = (id, secret = env.jwtSecret) => jwt.sign({ id }, secret);
  const statuses = async (count, ...args) => {
    const out = [];
    for (let i = 0; i < count; i += 1) out.push((await call(...args)).status);
    return out;
  };

  try {
    // Two accounts on one IP are counted apart
    assert.deepEqual(await statuses(7, '/api/x', { token: tokenOf(1) }), [200, 200, 200, 200, 200, 200, 429]);
    assert.equal((await call('/api/x', { token: tokenOf(2) })).status, 200);

    // Only orders that went through are counted, per account
    const order = (id, ok) => ({ token: tokenOf(id), body: { ok } });
    assert.deepEqual(await statuses(2, '/api/orders', order(3, false)), [400, 400]);
    assert.deepEqual(await statuses(3, '/api/orders', order(3, true)), [201, 201, 429]);
    assert.equal((await call('/api/orders', order(4, true))).status, 201);

    // Correct logins never use up the allowance; wrong ones do
    assert.ok((await statuses(8, '/api/auth/login', { body: { ok: true } })).every((s) => s === 200));
    assert.deepEqual(await statuses(4, '/api/auth/login', { body: { ok: false } }), [401, 401, 401, 429]);

    // A forged token counts as a guest, and the reply says how long to wait
    await statuses(13, '/api/x', { token: tokenOf(9, 'not-our-secret') });
    const blocked = await call('/api/x');
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).message, /thử lại sau \d+ phút/);
    assert.equal((await call('/api/x', { token: tokenOf(2) })).status, 200);
  } finally {
    await new Promise((resolve) => miniServer.close(resolve));
  }
});

test('FIX-30: codes go out over HTTPS, and a failure tells customers what to do next', async () => {
  const env = require('../src/config/env');
  const calls = [];
  let reply = { status: 201, body: { messageId: '<ok@brevo>' } };
  const brevo = http.createServer((r, res) => {
    let raw = '';
    r.on('data', (c) => { raw += c; });
    r.on('end', () => {
      calls.push({ path: r.url, key: r.headers['api-key'], body: raw ? JSON.parse(raw) : null });
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((resolve) => brevo.listen(0, '127.0.0.1', resolve));

  const saved = { nodeEnv: env.nodeEnv, brevo: env.brevo, smtp: env.smtp };
  // Never pick up real mail accounts from the developer's own backend/.env
  const fs = require('node:fs');
  const realExists = fs.existsSync;
  fs.existsSync = (file) => !/[\\/]backend[\\/]\.env$/.test(String(file)) && realExists(file);
  // "production" is the strict path: nothing may fall back to printing the code in the terminal
  Object.assign(env, {
    nodeEnv: 'production',
    brevo: { apiKey: 'test-key', senderEmail: 'shop@gmail.com', senderName: 'GiftCraft', apiUrl: `http://127.0.0.1:${brevo.address().port}` },
    smtp: { ...env.smtp, user: '', pass: '' },
  });
  const signUp = (email) => req('POST', '/api/auth/register/request-otp', { body: { full_name: 'Khách Mới', email, password: 'Password123', phone: '0901234567' } });

  try {
    // 1. A new customer receives the code and can finish signing up with it
    const sent = await signUp('brevo1@test.vn');
    assert.equal(sent.status, 200, sent.text);
    assert.equal(sent.json.data.delivery_mode, 'brevo_api');
    assert.match(sent.json.message, /^Đã gửi mã xác nhận/);
    const [mail] = calls;
    assert.deepEqual([mail.path, mail.key, mail.body.to[0].email], ['/smtp/email', 'test-key', 'brevo1@test.vn']);
    assert.deepEqual([mail.body.sender.email, mail.body.replyTo.email], ['shop@gmail.com', 'shop@gmail.com']);
    const code = mail.body.textContent.match(/\b\d{6}\b/)[0];
    assert.ok(!sent.text.includes(code));
    const done = await req('POST', '/api/auth/register/verify-otp', { body: { email: 'brevo1@test.vn', otp_code: code } });
    assert.equal(done.status, 201, done.text);

    const forgot = await req('POST', '/api/auth/forgot-password/request-otp', { body: { email: 'brevo1@test.vn' } });
    assert.equal(forgot.json.data.delivery_mode, 'brevo_api');

    // 2. Customers see a hotline, the shop owner sees the reason, and retrying needs no waiting time
    reply = { status: 401, body: { code: 'unauthorized', message: 'We have detected you are using an unrecognised IP address 1.2.3.4' } };
    for (let i = 0; i < 2; i += 1) {
      const failed = await signUp('brevo2@test.vn');
      assert.equal(failed.status, 503);
      assert.match(failed.json.message, /gọi 0334 442 817/);
      assert.doesNotMatch(failed.json.message, /Brevo|SMTP|\.env/);
    }
    await assert.rejects(mailer.sendTestDiagnosticEmail({ to: 'admin@test.vn' }), /Authorized IPs/);
    reply = { status: 401, body: { code: 'unauthorized', message: 'Key not found' } };
    await assert.rejects(mailer.verifyEmailConnection(), /BREVO_API_KEY/);
    reply = { status: 200, body: { senders: [{ email: 'shop@gmail.com', active: false }] } };
    await assert.rejects(mailer.verifyEmailConnection(), /chưa được xác minh/);
    reply = { status: 200, body: { senders: [{ email: 'Shop@gmail.com', active: true }] } };
    assert.equal((await mailer.verifyEmailConnection()).provider, 'Brevo');

    // 3. Nothing configured at all: same clear message, never a code in the response
    env.brevo = { ...env.brevo, apiKey: '' };
    assert.equal(mailer.isEmailConfigured(), false);
    const none = await signUp('brevo3@test.vn');
    assert.equal(none.status, 503);
    assert.match(none.json.message, /gọi 0334 442 817/);

    // 4. Untouched .env.example values do not count as a working setup
    env.nodeEnv = 'test';
    env.smtp = { ...env.smtp, user: 'your_gmail@gmail.com', pass: 'your_16char_google_app_password' };
    assert.equal(mailer.getMailMode(), null);

    // 5. Gmail on Render is reported as likely blocked; Brevo is not
    env.smtp = { ...env.smtp, user: 'shop@gmail.com', pass: 'abcdabcdabcdabcd' };
    process.env.RENDER = 'true';
    assert.equal(mailer.isSmtpLikelyBlocked(), true);
    env.brevo = { ...env.brevo, apiKey: 'test-key' };
    assert.equal(mailer.isSmtpLikelyBlocked(), false);
  } finally {
    delete process.env.RENDER;
    fs.existsSync = realExists;
    Object.assign(env, saved);
    await new Promise((resolve) => brevo.close(resolve));
  }
});

// ---------------------------------------------------------------------------
// Second audit (FIX-33 .. FIX-54)
// ---------------------------------------------------------------------------
const BANK = { bank_name: 'Vietcombank', bank_account: '0123456789', bank_holder: 'NGUYEN VAN A' };
const NEW_ADDRESS = { shipping_address: undefined, shipping_province: 'TP. Hồ Chí Minh', shipping_ward: 'Phường Sài Gòn', shipping_street: '12 Đồng Khởi' };
const asAdmin = (method, path, body) => req(method, path, { token: adminToken, body });
const asCustomer = (method, path, body) => req(method, path, { token: fixUser.token, body });
const expectStatus = (res, status) => assert.equal(res.status, status, res.text);

async function completedOrder(body) {
  const { order } = await placeOrder(body);
  await advance(order.id, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');
  return order.id;
}

async function approvedReturn(orderId, body, resolution) {
  const created = await asCustomer('POST', '/api/returns', { order_id: orderId, request_type: 'RETURN', reason: 'Một món bị vỡ khi mở hộp', ...BANK, ...body });
  expectStatus(created, 201);
  const id = created.json.data.id;
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${id}`, { status: 'APPROVED', resolution }), 200);
  return id;
}

// Kinds of emails the customer got about one order
const emailKinds = (code) => mailer.getTestCustomerEmails('fix29@test.vn').filter((m) => JSON.stringify(m).includes(code)).map((m) => m.kind);

async function methodId(code) {
  const [rows] = await db.query('SELECT id FROM shipping_methods WHERE code = ?', [code]);
  return rows[0].id;
}

test('FIX-33: cancelling at VNPay keeps the order for 15 minutes, so the customer can pay again or switch to COD', async () => {
  for (const next of ['retry', 'cod']) {
    const placed = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], payment_method: 'VNPAY' });
    const stock = await stockOf(18);
    const params = { vnp_TxnRef: placed.txn_ref, vnp_ResponseCode: '24', vnp_TransactionNo: '0', vnp_Amount: String(Math.round(Number(placed.order.total_amount) * 100)) };
    const data = vnpay.buildSignData(params);
    await req('GET', `/api/payments/vnpay/return?${data}&vnp_SecureHash=${vnpay.createSignature(data)}`);
    assert.equal((await orderRow(placed.order.id)).status, 'PENDING_PAYMENT');
    assert.equal(await stockOf(18), stock, 'goods stay reserved');
    if (next === 'cod') {
      expectStatus(await asCustomer('POST', `/api/orders/${placed.order.id}/switch-to-cod`), 200);
      assert.equal((await orderRow(placed.order.id)).status, 'PENDING_CONFIRMATION');
    } else {
      const again = await asCustomer('POST', `/api/orders/${placed.order.id}/retry-payment`);
      expectStatus(again, 200);
      await payVnpay({ order: placed.order, txn_ref: again.json.data.txn_ref });
      assert.deepEqual([(await orderRow(placed.order.id)).status, (await orderRow(placed.order.id)).payment_status], ['CONFIRMED', 'PAID']);
    }
  }
});

test('FIX-36 & FIX-54: a partial refund lowers revenue by that amount only and keeps the sale', async () => {
  const revenue = async () => (await asAdmin('GET', '/api/admin/analytics/dashboard')).json.data.summary;
  const oid = await completedOrder({ items: [{ product_id: 18, quantity: 2 }] });
  const before = await revenue();
  // A complaint about a COD order must leave an account number for the shop
  const rid = await approvedReturn(oid, { request_type: 'COMPLAINT', faulty_items: [{ product_id: 18, quantity: 1 }] }, 'REFUND');
  const row = (await asAdmin('GET', '/api/returns/admin')).json.data.find((r) => r.id === rid);
  assert.equal(row.bank_account, BANK.bank_account);
  const [lines] = await db.query('SELECT unit_price FROM order_items WHERE order_id = ?', [oid]);
  assert.equal(Math.round(Number(row.suggested_refund)), Math.round(Number(lines[0].unit_price)), 'one broken unit, no voucher');

  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: 20000, refund_reference: 'FT1', restock_items: [] }), 200);
  const order = await orderRow(oid);
  assert.deepEqual([order.status, order.payment_status, order.refund_status, Number(order.partial_refund_amount)], ['COMPLETED', 'PAID', 'PARTIAL_REFUNDED', 20000]);
  const after = await revenue();
  assert.equal(Number(before.realized_revenue) - Number(after.realized_revenue), 20000);
  assert.equal(after.completed_orders, before.completed_orders);
});

test('FIX-37: a resend creates a linked 0đ order that takes stock and can be redone when cancelled', async () => {
  const oid = await completedOrder({ items: [{ product_id: 18, quantity: 1 }] });
  const rid = await approvedReturn(oid, { desired_resolution: 'RESEND', faulty_items: [{ product_id: 18, quantity: 1 }] });
  const { order_code: code } = await orderRow(oid);
  assert.ok(await waitFor(() => emailKinds(code).includes('RETURN_APPROVED')));
  const stock = await stockOf(18);
  const send = (items) => asAdmin('POST', `/api/returns/admin/${rid}/replacement`, { items, delivery_date: vnDate(1) });
  expectStatus(await send([]), 400);
  const made = await send([{ product_id: 18, quantity: 1 }]);
  expectStatus(made, 201);
  assert.equal(await stockOf(18), stock - 1);
  const replacementId = made.json.data.replacement_order_id;
  const replacement = await orderRow(replacementId);
  assert.deepEqual([Number(replacement.total_amount), replacement.status, Number(replacement.replacement_for_order_id)], [0, 'CONFIRMED', oid]);
  const seen = await asCustomer('GET', `/api/orders/${oid}`);
  assert.equal(seen.json.data.replacement_orders[0].id, replacementId);
  assert.equal(seen.json.data.status, 'COMPLETED');
  expectStatus(await send([{ product_id: 18, quantity: 1 }]), 400);
  // The replacement was cancelled by mistake: stock is back and another one may be created
  await advance(replacementId, 'CANCELLED');
  assert.equal(await stockOf(18), stock);
  expectStatus(await send([{ product_id: 19, quantity: 1 }]), 201);
});

test('FIX-38: a failed delivery can be booked again twice, and the customer hears about it', async () => {
  const { order } = await placeOrder({ items: [{ product_id: 18, quantity: 1 }] });
  await advance(order.id, 'CONFIRMED', 'PACKING', 'SHIPPING');
  const again = () => asAdmin('POST', `/api/orders/admin/${order.id}/redeliver`, { delivery_date: vnDate(1), delivery_time_slot: '08:00-12:00' });
  expectStatus(await again(), 400);
  for (let i = 1; i <= 2; i += 1) {
    await advance(order.id, 'DELIVERY_FAILED');
    assert.ok(await waitFor(() => emailKinds(order.order_code).filter((k) => k === 'DELIVERY_FAILED').length === i), 'email about the failed delivery');
    expectStatus(await again(), 200);
    const row = await orderRow(order.id);
    assert.deepEqual([row.status, Number(row.redelivery_count), Number(row.return_stock_pending), row.tracking_code], ['PACKING', i, 0, null]);
    await advance(order.id, 'SHIPPING');
  }
  await advance(order.id, 'DELIVERY_FAILED');
  expectStatus(await again(), 400);
  expectStatus(await asAdmin('POST', `/api/orders/admin/${order.id}/confirm-return-receipt`, { restock_items: [{ product_id: 18, quantity: 1 }] }), 200);
});

test('FIX-39: order details can be corrected before packing, with a record of who changed what', async () => {
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];
  const { order } = await placeOrder({ ...NEW_ADDRESS, combos: [{ combo_id: combo.id, quantity: 1, card_message: 'Chúc mừng' }], delivery_date: vnDate(1), delivery_time_slot: '08:00-12:00' });
  const patch = (body) => asAdmin('PATCH', `/api/orders/admin/${order.id}/details`, body);
  const [lines] = await db.query('SELECT id FROM order_combos WHERE order_id = ?', [order.id]);
  expectStatus(await patch({ recipient_phone: '0988777666', delivery_date: vnDate(2), card_messages: [{ kind: 'combo', id: lines[0].id, card_message: 'Chúc mừng sinh nhật' }] }), 200);
  const detail = (await asAdmin('GET', `/api/orders/${order.id}`)).json.data;
  assert.equal(detail.recipient_phone, '0988777666');
  assert.equal(detail.combos[0].card_message, 'Chúc mừng sinh nhật');
  const edits = detail.timeline.filter((t) => /Cửa hàng sửa/.test(t.location_note));
  assert.equal(edits.length, 3);
  assert.ok(edits.every((t) => t.changed_by_name) && edits.some((t) => t.location_note.includes('0909123456 → 0988777666')));
  const own = (await asCustomer('GET', `/api/orders/${order.id}`)).json.data;
  assert.ok(own.timeline.every((t) => t.changed_by_name === undefined));

  expectStatus(await patch({ shipping_province: 'Đà Nẵng', shipping_ward: 'Phường Hải Châu', shipping_street: '1 Bạch Đằng' }), 400);
  expectStatus(await patch({ shipping_province: 'TP. Hồ Chí Minh', shipping_ward: 'Phường Thủ Đức', shipping_street: '9 Võ Văn Ngân' }), 200);
  expectStatus(await patch({}), 400);
  await advance(order.id, 'CONFIRMED', 'PACKING');
  expectStatus(await patch({ recipient_name: 'Tên Mới' }), 400);
});

test('FIX-40 & FIX-45: new wards decide the delivery price, far places get no express, and dates have a limit', async () => {
  const areas = require('../src/utils/deliveryAreas');
  const web = await import('../../frontend/src/utils/vnLocations.js');
  assert.deepEqual(web.HCMC_WARDS, areas.HCMC_WARDS, 'the address form and the server must use the same list');
  assert.equal(web.VN_PROVINCES.length, 34);
  for (const [area, wards] of Object.entries(areas.HCMC_WARDS)) {
    for (const ward of wards) {
      const address = { province: areas.HCMC, ward, district: '' };
      const hub = areas.resolveDeliveryHub(address);
      assert.equal(hub === 'Ho Chi Minh', area === 'core', ward);
      assert.equal(web.deliveryHubOf(address) === 'Ho Chi Minh', area === 'core', ward);
    }
  }

  const items = [{ product_id: 18, quantity: 1 }];
  const { order } = await placeOrder({ ...NEW_ADDRESS, items });
  assert.equal(order.shipping_address, '12 Đồng Khởi, Phường Sài Gòn, TP. Hồ Chí Minh');
  const express = { items, shipping_method_id: await methodId('INNER_EXP'), delivery_date: vnDate(1), delivery_time_slot: '08:00-12:00' };
  expectStatus(await asCustomer('POST', '/api/orders', orderBody({ ...NEW_ADDRESS, ...express, shipping_ward: 'Xã Thạnh An' })), 400);
  expectStatus(await asCustomer('POST', '/api/orders', orderBody({ ...NEW_ADDRESS, ...express })), 201);
  // Old Bình Dương is inside the new TP.HCM but still priced like another province, also with an old-address hint
  for (const shipping_district of ['', 'TP. Dĩ An cũ']) {
    const far = await placeOrder({ ...NEW_ADDRESS, items, shipping_ward: 'Phường Dĩ An', shipping_district });
    assert.equal(far.order.delivery_hub, 'Bình Dương (cũ), TP. Hồ Chí Minh');
    assert.equal(far.order.shipping_method_id, await methodId('OUTER_STD'));
  }

  expectStatus(await asCustomer('POST', '/api/orders', orderBody({ items, delivery_date: vnDate(61), delivery_time_slot: '08:00-12:00' })), 400);
  expectStatus(await asCustomer('PUT', '/api/settings', { delivery_max_days: 90 }), 403);
  expectStatus(await asAdmin('PUT', '/api/settings', { delivery_max_days: 0 }), 400);
  expectStatus(await asAdmin('PUT', '/api/settings', { delivery_max_days: 90 }), 200);
  expectStatus(await asCustomer('POST', '/api/orders', orderBody({ items, delivery_date: vnDate(61), delivery_time_slot: '08:00-12:00' })), 201);
  expectStatus(await asAdmin('PUT', '/api/settings', { delivery_max_days: 60 }), 200);
});

test('FIX-41 & FIX-50: photos are stored by the shop, checked by content, and shown with the request', async () => {
  const send = (data, token = fixUser.token) =>
    fetch(`${baseUrl}/api/uploads`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: data });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
  assert.equal((await send(jpeg, null)).status, 401);
  assert.equal((await send(Buffer.from('<script>alert(1)</script>'))).status, 400);
  assert.equal((await send(Buffer.concat([jpeg, Buffer.alloc(900 * 1024)]))).status, 413);
  const urls = [];
  for (let i = 0; i < 2; i += 1) urls.push((await (await send(jpeg)).json()).data.url);
  const stored = await fetch(`${baseUrl}${urls[0]}`);
  assert.equal(stored.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await stored.arrayBuffer()).equals(jpeg));

  const oid = await completedOrder({ items: [{ product_id: 18, quantity: 1 }] });
  const rid = await approvedReturn(oid, { evidence_urls: urls }, 'REFUND');
  const row = (await asAdmin('GET', '/api/returns/admin')).json.data.find((r) => r.id === rid);
  assert.deepEqual(JSON.parse(row.evidence_urls_json), urls);
  expectStatus(await asAdmin('PUT', '/api/admin/products/18', { image_url: urls[1] }), 200);
  const bad = await asCustomer('POST', '/api/returns', { order_id: oid, request_type: 'RETURN', reason: 'Ảnh không hợp lệ', evidence_urls: ['javascript:alert(1)'], ...BANK });
  expectStatus(bad, 400);
});

test('FIX-42: late orders lead the list with the number of days, and both alerts are counted', async () => {
  const { order } = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], delivery_date: vnDate(1), delivery_time_slot: '08:00-12:00' });
  await placeOrder({ items: [{ product_id: 18, quantity: 1 }] });
  await db.query('UPDATE orders SET delivery_date = ? WHERE id = ?', [vnDate(-3), order.id]);
  await backdateOrder(order.id, 5 * 60);
  const list = async (query) => (await asAdmin('GET', `/api/orders/admin/all?${query}`)).json.data;
  for (const query of ['', 'overdue=1', 'urgent_today=1']) {
    const rows = await list(query);
    assert.deepEqual([rows[0].id, rows[0].days_late], [order.id, 3], query);
  }
  assert.ok((await list('stale_confirmation=1')).some((o) => o.id === order.id));
  const counts = (await asAdmin('GET', '/api/orders/admin/notifications?limit=1')).json.data.action_counts;
  assert.equal(counts.overdue, 1);
  assert.ok(counts.stale_confirmation >= 1);
  await advance(order.id, 'CANCELLED');
  assert.equal((await list('overdue=1')).length, 0);
});

test('FIX-43 & FIX-54: a prepaid order can be cancelled within 30 minutes, with an account for the refund', async () => {
  const pay = async () => {
    const placed = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], payment_method: 'VNPAY' });
    await payVnpay(placed);
    return placed.order.id;
  };
  const oid = await pay();
  assert.equal((await asCustomer('GET', `/api/orders/${oid}`)).json.data.can_cancel, true);
  expectStatus(await asCustomer('POST', `/api/orders/${oid}/cancel`, { reason: 'Đặt nhầm' }), 400);
  expectStatus(await asCustomer('POST', `/api/orders/${oid}/cancel`, { reason: 'Đặt nhầm', ...BANK }), 200);
  const row = await orderRow(oid);
  assert.deepEqual([row.status, row.refund_status, row.refund_bank_account], ['CANCELLED', 'PENDING_REFUND', BANK.bank_account]);
  const queue = (await asAdmin('GET', '/api/orders/admin/all?refund_status=PENDING_REFUND')).json.data;
  assert.ok(queue.some((o) => o.id === oid && o.refund_bank_holder === BANK.bank_holder));

  const old = await pay();
  await backdateOrder(old, 31);
  expectStatus(await asCustomer('POST', `/api/orders/${old}/cancel`, { reason: 'Đặt nhầm', ...BANK }), 400);
  const packing = await pay();
  await advance(packing, 'PACKING');
  expectStatus(await asCustomer('POST', `/api/orders/${packing}/cancel`, { reason: 'Đặt nhầm', ...BANK }), 400);
});

test('FIX-44: an order is not created when the total differs from what the customer saw', async () => {
  const body = { items: [{ product_id: 19, quantity: 1 }] };
  const first = await placeOrder(body);
  const seen = Number(first.order.total_amount);
  expectStatus(await asCustomer('POST', '/api/orders', orderBody({ ...body, expected_total: seen })), 201);
  const [prices] = await db.query('SELECT price FROM products WHERE id = 19');
  await db.query('UPDATE products SET price = price + 50000 WHERE id = 19');
  const stock = await stockOf(19);
  const res = await asCustomer('POST', '/api/orders', orderBody({ ...body, expected_total: seen }));
  expectStatus(res, 409);
  assert.equal(res.json.details.code, 'TOTAL_CHANGED');
  assert.equal(res.json.details.total_amount, seen + 50000);
  assert.equal(await stockOf(19), stock);
  await db.query('UPDATE products SET price = ? WHERE id = 19', [prices[0].price]);
});

test('FIX-35: a custom box stays in the cart when one part is no longer sold', async () => {
  const user = (await registerWithGmailOtp({ full_name: 'Khách Hộp Quà', email: 'boxkeep@test.vn', password: 'Password123' })).json.data.token;
  const [parts] = await db.query("SELECT id, item_type FROM products WHERE item_type IN ('box', 'card') AND is_active = 1 ORDER BY id");
  const box = parts.find((p) => p.item_type === 'box');
  const added = await req('POST', '/api/cart/items', {
    token: user,
    body: { item_kind: 'custom_box', box_config: { box_product_id: box.id, items: [{ product_id: 18, quantity: 1 }], card_message: '' }, quantity: 1 },
  });
  expectStatus(added, 201);
  await db.query('UPDATE products SET is_active = 0 WHERE id = ?', [box.id]);
  try {
    const cart = (await req('GET', '/api/cart', { token: user })).json.data;
    assert.equal(cart.custom_boxes.length, 1);
    assert.equal(cart.custom_boxes[0].unavailable, true);
    assert.ok(cart.custom_boxes[0].unavailable_reason);
  } finally {
    await db.query('UPDATE products SET is_active = 1 WHERE id = ?', [box.id]);
  }
});

test('FIX-47: a combo keeps its add-ons and its free card, and both leave the stock', async () => {
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];
  const [cards] = await db.query("SELECT id FROM products WHERE item_type = 'card' AND is_active = 1 AND stock > 5 ORDER BY id DESC");
  expectStatus(await asAdmin('PATCH', `/api/giftbox/admin/combos/${combo.id}`, { card_product_id: cards[0].id }), 200);
  const [wraps] = await db.query("SELECT id FROM products WHERE item_type = 'wrap' AND is_active = 1 AND stock > 5 ORDER BY id DESC");
  const upgradeId = wraps[0].id;
  const inCombo = (combo.items || []).filter((i) => Number(i.product_id) === upgradeId).reduce((n, i) => n + Number(i.quantity), 0);
  const [cardStock, upStock] = [await stockOf(cards[0].id), await stockOf(upgradeId)];
  const { order } = await placeOrder({ combos: [{ combo_id: combo.id, quantity: 2, card_message: 'Thương tặng', upgrade_ids: [upgradeId] }] });
  const detail = (await asAdmin('GET', `/api/orders/${order.id}`)).json.data;
  assert.equal(detail.items.length, 0, 'add-ons are shown under their combo');
  assert.equal(detail.combos[0].upgrades[0].product_id, upgradeId);
  assert.equal(detail.combos[0].card_product_id, cards[0].id);
  assert.equal(await stockOf(cards[0].id), cardStock - 2);
  assert.equal(await stockOf(upgradeId), upStock - 2 * (1 + inCombo));
  await advance(order.id, 'CANCELLED');
  assert.deepEqual([await stockOf(cards[0].id), await stockOf(upgradeId)], [cardStock, upStock]);
  expectStatus(await asAdmin('PATCH', `/api/giftbox/admin/combos/${combo.id}`, { card_product_id: null }), 200);
});

test('FIX-53: no sample names or codes, and the accounts printed in the README are closed on the live site', async () => {
  const combos = (await req('GET', '/api/giftbox/combos')).json.data;
  assert.ok(combos.every((c) => !/#\d+/.test(c.name)) && new Set(combos.map((c) => c.name)).size === combos.length);
  const { lockSampleAccounts, applyAdminEmail } = require('../src/utils/demoAccounts');
  const env = require('../src/config/env');
  const saved = env.adminInitialPassword;
  const login = (email, password) => req('POST', '/api/auth/login', { body: { email, password } });
  const [before] = await db.query("SELECT id, password_hash, token_version FROM users WHERE email IN ('khachhang@giftcraft.vn', 'admin@giftcraft.vn')");
  const [sharing] = await db.query("SELECT id FROM users WHERE password_hash = (SELECT password_hash FROM users WHERE email = 'khachhang@giftcraft.vn')");
  const customer = before.find((u) => sharing.some((s) => s.id === u.id));
  try {
    env.adminInitialPassword = '';
    assert.equal((await lockSampleAccounts()).adminStillUsesSamplePassword, true);
    assert.equal((await login('khachhang@giftcraft.vn', 'Customer@123')).status, 401);
    env.adminInitialPassword = 'MatKhauRieng9';
    assert.equal((await lockSampleAccounts()).adminStillUsesSamplePassword, false);
    assert.equal((await login('admin@giftcraft.vn', 'Admin@123')).status, 401);
    assert.equal((await login('admin@giftcraft.vn', 'MatKhauRieng9')).status, 200);
    assert.deepEqual((await lockSampleAccounts()).applied, [], 'nothing changes on the next start');

    // ADMIN_EMAIL moves the admin to a real address, but never takes over a customer's account
    assert.equal((await applyAdminEmail()).changed, false);
    env.adminEmail = 'khachhang@giftcraft.vn';
    assert.deepEqual(await applyAdminEmail(), { changed: false, problem: 'taken' });
    env.adminEmail = 'chu.shop@example.com';
    assert.equal((await applyAdminEmail()).changed, true);
    assert.equal((await applyAdminEmail()).changed, false);
    assert.equal((await login('chu.shop@example.com', 'MatKhauRieng9')).status, 200);
    assert.equal((await login('admin@giftcraft.vn', 'MatKhauRieng9')).status, 401);
  } finally {
    env.adminInitialPassword = saved;
    env.adminEmail = '';
    await db.query("UPDATE users SET email = 'admin@giftcraft.vn' WHERE email = 'chu.shop@example.com'");
    for (const u of before) await db.query('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', [u.password_hash, u.token_version, u.id]);
    for (const s of sharing) await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [customer.password_hash, s.id]);
  }
});

// ---------------------------------------------------------------------------
// Hardening: Admin audit logs, deadlock-safe sorted stock deduction, orphan upload cleanup
// ---------------------------------------------------------------------------
test('AUDIT: admin mutations write admin_audit_logs and GET /api/admin/audit-logs filters, paginates & enforces RBAC', async () => {
  // RBAC: customer and staff cannot view audit logs
  expectStatus(await req('GET', '/api/admin/audit-logs', { token: fixUser.token }), 403);
  const staffLogin = await req('POST', '/api/auth/login', { body: { email: 'staff@test.vn', password: 'Password123' } });
  if (staffLogin.status === 200) {
    expectStatus(await req('GET', '/api/admin/audit-logs', { token: staffLogin.json.data.token }), 403);
  }

  // 1. Product create, price update, soft delete
  const createdProd = await asAdmin('POST', '/api/admin/products', {
    sku: 'AUD-TEST-01',
    category_id: 1,
    name: 'Sản phẩm kiểm thử Audit',
    item_type: 'gift',
    cost_price: 50000,
    price: 120000,
    stock: 10,
  });
  expectStatus(createdProd, 201);
  const pid = createdProd.json.data.id;

  expectStatus(await asAdmin('PUT', `/api/admin/products/${pid}`, { price: 150000, cost_price: 60000 }), 200);
  expectStatus(await asAdmin('DELETE', `/api/admin/products/${pid}`), 200);

  // 2. Voucher create + lock
  const createdVoucher = await asAdmin('POST', '/api/vouchers/admin', {
    code: 'AUDITVOUCH',
    description: 'Audit test voucher',
    distribution_type: 'MANUAL_CODE',
    discount_type: 'fixed',
    discount_value: 20000,
    min_order_value: 100000,
    usage_limit: 5,
    per_user_limit: 1,
    start_at: '2026-01-01 00:00:00',
    end_at: '2029-12-31 23:59:59',
  });
  expectStatus(createdVoucher, 201);
  const vid = createdVoucher.json.data.id;
  expectStatus(await asAdmin('PATCH', `/api/vouchers/admin/${vid}`, { is_active: 0 }), 200);

  // 3. CRM lock/unlock + staff role grant/revoke
  const regTarget = await registerWithGmailOtp({
    full_name: 'Audit Target User',
    email: 'audittarget@test.vn',
    password: 'Password123',
  });
  expectStatus(regTarget, 201);
  const targetId = regTarget.json.data.user.id;
  expectStatus(await asAdmin('PATCH', `/api/admin/crm/customers/${targetId}/lock`, { is_locked: true }), 200);
  expectStatus(await asAdmin('PATCH', `/api/admin/crm/customers/${targetId}/lock`, { is_locked: false }), 200);
  expectStatus(await asAdmin('PATCH', '/api/admin/crm/staff', { email: 'audittarget@test.vn', role: 'staff' }), 200);
  expectStatus(await asAdmin('PATCH', '/api/admin/crm/staff', { email: 'audittarget@test.vn', role: 'customer' }), 200);

  // 4. Settings update
  expectStatus(await asAdmin('PUT', '/api/settings', { delivery_max_days: 60 }), 200);

  // 5. Shipping method create + update
  const createdShip = await asAdmin('POST', '/api/shipping/admin/methods', {
    code: 'AUDIT_SHIP',
    name: 'Giao Audit Test',
    zone: 'all',
    fee: 25000,
    free_shipping_threshold: 400000,
  });
  expectStatus(createdShip, 201);
  expectStatus(await asAdmin('PUT', `/api/shipping/admin/methods/${createdShip.json.data.id}`, { fee: 30000, is_active: 0 }), 200);

  // Verify GET /api/admin/audit-logs contract, filters, search, and pagination
  const allRes = await asAdmin('GET', '/api/admin/audit-logs?page=1&limit=50');
  expectStatus(allRes, 200);
  assert.ok(Array.isArray(allRes.json.data) && allRes.json.data.length >= 10);
  assert.ok(allRes.json.pagination && allRes.json.pagination.total >= 10);
  const sample = allRes.json.data[0];
  for (const key of ['id', 'actor_id', 'actor_name', 'actor_email', 'action', 'entity_type', 'entity_id', 'summary', 'before_json', 'after_json', 'created_at']) {
    assert.ok(Object.prototype.hasOwnProperty.call(sample, key), `missing audit field: ${key}`);
  }
  const actions = new Set(allRes.json.data.map((r) => r.action));
  for (const expected of [
    'PRODUCT_CREATE',
    'PRODUCT_PRICE_UPDATE',
    'PRODUCT_DELETE',
    'VOUCHER_CREATE',
    'VOUCHER_LOCK',
    'CUSTOMER_LOCK',
    'CUSTOMER_UNLOCK',
    'STAFF_ROLE_GRANT',
    'STAFF_ROLE_REVOKE',
    'SETTINGS_UPDATE',
    'SHIPPING_METHOD_CREATE',
    'SHIPPING_METHOD_UPDATE',
  ]) {
    assert.ok(actions.has(expected), `expected audit action ${expected}`);
  }

  const priceFilter = await asAdmin('GET', '/api/admin/audit-logs?action=PRODUCT_PRICE_UPDATE&entity_type=product');
  expectStatus(priceFilter, 200);
  assert.ok(priceFilter.json.data.length >= 1);
  assert.ok(priceFilter.json.data.every((r) => r.action === 'PRODUCT_PRICE_UPDATE' && r.entity_type === 'product'));

  const searchRes = await asAdmin('GET', '/api/admin/audit-logs?q=AUDITVOUCH');
  expectStatus(searchRes, 200);
  assert.ok(searchRes.json.data.some((r) => r.action === 'VOUCHER_CREATE' && r.summary.includes('AUDITVOUCH')));

  const pageRes = await asAdmin('GET', '/api/admin/audit-logs?page=2&limit=3');
  expectStatus(pageRes, 200);
  assert.equal(pageRes.json.data.length, 3);
  assert.equal(pageRes.json.pagination.page, 2);
  assert.equal(pageRes.json.pagination.limit, 3);
});

test('CHECKOUT: stock locking & deduction run in deterministic ascending product_id order and enforce aggregate stock', async () => {
  const [boxes] = await db.query("SELECT id FROM products WHERE item_type = 'box' AND is_active = 1 AND stock >= 5 ORDER BY id ASC LIMIT 1");
  const [cards] = await db.query("SELECT id FROM products WHERE item_type = 'card' AND is_active = 1 AND stock >= 5 ORDER BY id ASC LIMIT 1");
  const [wraps] = await db.query("SELECT id FROM products WHERE item_type = 'wrap' AND is_active = 1 AND stock >= 5 ORDER BY id ASC LIMIT 1");
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];

  // Ensure plenty of stock on gifts 18 and 19
  await db.query('UPDATE products SET stock = 30 WHERE id IN (18, 19)');
  const before18 = await stockOf(18);
  const before19 = await stockOf(19);
  const beforeBox = await stockOf(boxes[0].id);
  const beforeCard = await stockOf(cards[0].id);
  const beforeWrap = await stockOf(wraps[0].id);

  // Request items intentionally in DESCENDING product_id order (19 before 18) + custom box using 18 + combo with upgrade
  const { order } = await placeOrder({
    items: [
      { product_id: 19, quantity: 2 },
      { product_id: 18, quantity: 1 },
    ],
    custom_boxes: [
      {
        box_product_id: boxes[0].id,
        card_product_id: cards[0].id,
        card_message: 'Chúc mừng',
        wrap_product_id: wraps[0].id,
        items: [{ product_id: 18, quantity: 2 }],
        quantity: 1,
      },
    ],
    combos: [
      {
        combo_id: combo.id,
        quantity: 1,
        card_message: 'Combo vui vẻ',
        upgrade_ids: [wraps[0].id],
      },
    ],
  });

  // Verify inventory_logs for this order were inserted in strictly non-decreasing (ascending) product_id order
  const [logs] = await db.query(
    'SELECT product_id, change_qty, reason FROM inventory_logs WHERE ref_order_id = ? ORDER BY id ASC',
    [order.id]
  );
  assert.ok(logs.length >= 6, 'expected per-line inventory logs across singles, box, and combo');
  for (let i = 1; i < logs.length; i += 1) {
    assert.ok(
      Number(logs[i].product_id) >= Number(logs[i - 1].product_id),
      `inventory_logs must be deducted in ascending product_id order, got ${logs[i - 1].product_id} -> ${logs[i].product_id}`
    );
  }

  // Product 18 was used in both single item (1) and custom box (2) -> total 3 deducted, 2 separate inventory_logs
  const logs18 = logs.filter((l) => Number(l.product_id) === 18);
  assert.equal(logs18.length, 2);
  assert.equal(logs18.reduce((s, l) => s + Number(l.change_qty), 0), -3);
  assert.equal(await stockOf(18), before18 - 3);
  assert.equal(await stockOf(19), before19 - 2);
  const comboUsesBox = (combo.items || []).filter((i) => Number(i.product_id) === boxes[0].id).reduce((s, i) => s + Number(i.quantity), 0);
  const comboCardLogs = logs.filter((l) => Number(l.product_id) === cards[0].id);
  assert.equal(await stockOf(boxes[0].id), beforeBox - 1 - comboUsesBox);
  assert.equal(await stockOf(cards[0].id), beforeCard + comboCardLogs.reduce((s, l) => s + Number(l.change_qty), 0));

  // Aggregate stock check across lines: set product 18 stock = 2, request 2 in single + 1 in custom box (total 3 > 2) -> must fail 409 and leave all stock untouched
  await db.query('UPDATE products SET stock = 2 WHERE id = 18');
  const boxStockBeforeFail = await stockOf(boxes[0].id);
  const failRes = await asCustomer(
    'POST',
    '/api/orders',
    orderBody({
      items: [{ product_id: 18, quantity: 2 }],
      custom_boxes: [
        {
          box_product_id: boxes[0].id,
          items: [{ product_id: 18, quantity: 1 }],
          quantity: 1,
        },
      ],
    })
  );
  expectStatus(failRes, 409);
  assert.equal(await stockOf(18), 2, 'stock must remain untouched on aggregate shortage');
  assert.equal(await stockOf(boxes[0].id), boxStockBeforeFail, 'box stock must roll back cleanly');
  await db.query('UPDATE products SET stock = 30 WHERE id = 18');
  assert.ok(beforeWrap >= 0);
});

test('UPLOADS: orphan upload cleanup removes old unreferenced uploads and preserves recent & referenced ones', async () => {
  const sendPhoto = async (token = fixUser.token) => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(160, 9)]);
    const res = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` },
      body: jpeg,
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    const url = json.data.url;
    return { url, id: url.split('/').pop() };
  };

  const oldOrphan = await sendPhoto();
  const recentOrphan = await sendPhoto();
  const oldGalleryRef = await sendPhoto();
  const oldComboRef = await sendPhoto();

  // Reference oldGalleryRef in product gallery_images_json and oldComboRef in combos.image_url
  const [prodRow] = await db.query('SELECT gallery_images_json FROM products WHERE id = 19');
  const [comboRow] = await db.query('SELECT id, image_url FROM combos ORDER BY id ASC LIMIT 1');
  await db.query('UPDATE products SET gallery_images_json = ? WHERE id = 19', [JSON.stringify([oldGalleryRef.url])]);
  await db.query('UPDATE combos SET image_url = ? WHERE id = ?', [oldComboRef.url, comboRow[0].id]);

  // Backdate the 3 old uploads to 30 hours ago
  const pastTs = new Date(Date.now() - 30 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE uploads SET created_at = ? WHERE id IN (?, ?, ?)', [
    pastTs,
    oldOrphan.id,
    oldGalleryRef.id,
    oldComboRef.id,
  ]);

  try {
    // Non-admin is forbidden
    expectStatus(await asCustomer('POST', '/api/uploads/admin/cleanup', { older_than_hours: 24 }), 403);

    // Admin cleanup runs
    const cleanup = await asAdmin('POST', '/api/uploads/admin/cleanup', { older_than_hours: 24 });
    expectStatus(cleanup, 200);
    assert.ok(cleanup.json.data.deleted_count >= 1);
    assert.ok(cleanup.json.data.freed_bytes >= 164);

    // Old orphan is gone (404), recent orphan & referenced uploads remain accessible (200)
    assert.equal((await fetch(`${baseUrl}${oldOrphan.url}`)).status, 404);
    assert.equal((await fetch(`${baseUrl}${recentOrphan.url}`)).status, 200);
    assert.equal((await fetch(`${baseUrl}${oldGalleryRef.url}`)).status, 200);
    assert.equal((await fetch(`${baseUrl}${oldComboRef.url}`)).status, 200);

    // Audit log recorded the cleanup
    const auditRes = await asAdmin('GET', '/api/admin/audit-logs?action=UPLOAD_ORPHAN_CLEANUP');
    expectStatus(auditRes, 200);
    assert.ok(auditRes.json.data.length >= 1);
  } finally {
    await db.query('UPDATE products SET gallery_images_json = ? WHERE id = 19', [prodRow[0].gallery_images_json]);
    await db.query('UPDATE combos SET image_url = ? WHERE id = ?', [comboRow[0].image_url, comboRow[0].id]);
  }
});

test('FIX-55: VNPay server calls get the RspCode answers VNPay understands, and only a settled bank transaction counts as paid', async () => {
  const placed = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], payment_method: 'VNPAY' });
  const ipn = async (extra = {}, signature) => {
    const data = vnpay.buildSignData({
      vnp_TxnRef: placed.txn_ref, vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: '9055',
      vnp_Amount: String(Math.round(Number(placed.order.total_amount) * 100)), ...extra,
    });
    const r = await req('GET', `/api/payments/vnpay/ipn?${data}&vnp_SecureHash=${signature || vnpay.createSignature(data)}`);
    expectStatus(r, 200);
    return r.json.RspCode;
  };
  assert.equal(await ipn({}, 'a'.repeat(128)), '97');
  assert.equal(await ipn({ vnp_Amount: '100' }), '04');
  assert.equal(await ipn({ vnp_TxnRef: 'VNPNOTHERE' }), '01');
  assert.equal((await orderRow(placed.order.id)).payment_status, 'UNPAID');
  // The bank has not settled this attempt, so the order must not be marked as paid
  assert.equal(await ipn({ vnp_TransactionStatus: '02' }), '00');
  assert.equal((await orderRow(placed.order.id)).payment_status, 'UNPAID');
  assert.equal(await ipn(), '00');
  assert.deepEqual([(await orderRow(placed.order.id)).status, (await orderRow(placed.order.id)).payment_status], ['CONFIRMED', 'PAID']);
  assert.equal(await ipn(), '02');
});

test('FIX-56: combo prices, refunds and removed reviews are written to the admin log', async () => {
  const combo = (await asAdmin('GET', '/api/giftbox/admin/combos')).json.data[0];
  expectStatus(await asAdmin('PATCH', `/api/giftbox/admin/combos/${combo.id}`, { price: Number(combo.price) + 1000 }), 200);
  expectStatus(await asAdmin('PATCH', `/api/giftbox/admin/combos/${combo.id}`, { price: Number(combo.price) }), 200);

  const prepaid = await placeOrder({ items: [{ product_id: 18, quantity: 1 }], payment_method: 'VNPAY' });
  await payVnpay(prepaid);
  expectStatus(await asAdmin('PATCH', `/api/orders/admin/${prepaid.order.id}/status`, { status: 'CANCELLED' }), 200);
  expectStatus(await asAdmin('POST', `/api/orders/admin/${prepaid.order.id}/complete-refund`, { refund_reference: 'FT56' }), 200);

  const oid = await completedOrder({ items: [{ product_id: 18, quantity: 1 }] });
  const rid = await approvedReturn(oid, { request_type: 'COMPLAINT' }, 'REFUND');
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: 10000, restock_items: [] }), 200);

  const rev = await db.query("INSERT INTO reviews (user_id, product_id, order_id, rating, comment, status) SELECT user_id, 18, id, 1, 'Xấu', 'VISIBLE' FROM orders WHERE id = ?", [oid]);
  expectStatus(await asAdmin('DELETE', `/api/reviews/admin/${rev[0].insertId}`), 200);

  const logs = (await asAdmin('GET', '/api/admin/audit-logs?limit=30')).json.data;
  const find = (action, text) => logs.some((l) => l.action === action && l.summary.includes(text) && l.actor_id);
  assert.ok(find('COMBO_UPDATE', '→'));
  assert.ok(find('ORDER_REFUND', prepaid.order.order_code));
  assert.ok(find('RETURN_APPROVED', '') && find('RETURN_REFUNDED', '10.000đ'));
  assert.ok(find('REVIEW_DELETE', '1 sao'));
  // Customers read this note, so it must not contain system codes
  const notes = (await asCustomer('GET', `/api/orders/${prepaid.order.id}`)).json.data.timeline.map((t) => t.location_note).join(' ');
  assert.doesNotMatch(notes, /[A-Z]+_[A-Z]+/);
});

test('FIX-57: two orders blocking each other are retried instead of failing; other errors are not repeated', async () => {
  const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK', errno: 1213 });
  let runs = 0;
  assert.equal(await db.retryOnDeadlock(async () => { runs += 1; if (runs < 3) throw deadlock; return 'ok'; }), 'ok');
  assert.equal(runs, 3);
  runs = 0;
  await assert.rejects(db.retryOnDeadlock(async () => { runs += 1; throw deadlock; }), /Deadlock/);
  assert.equal(runs, 3);
  runs = 0;
  await assert.rejects(db.retryOnDeadlock(async () => { runs += 1; throw new Error('other'); }), /other/);
  assert.equal(runs, 1);
});

const ONE_GIFT = { items: [{ product_id: 18, quantity: 1 }] };
const changeStatus = (token, id, status) => req('PATCH', `/api/orders/admin/${id}/status`, { token, body: { status, reason: 'Thử', location_note: 'Thử' } });
const redeliver = (id) => asAdmin('POST', `/api/orders/admin/${id}/redeliver`, { delivery_date: vnDate(1), delivery_time_slot: '08:00-12:00' });
const receive = (id, restock_items = []) => asAdmin('POST', `/api/orders/admin/${id}/confirm-return-receipt`, { restock_items });
const dashboard = async () => (await asAdmin('GET', '/api/admin/analytics/dashboard')).json.data.summary;

async function newVoucher(code, limits = {}) {
  expectStatus(
    await asAdmin('POST', '/api/vouchers/admin', {
      code, distribution_type: 'MANUAL_CODE', discount_type: 'fixed', discount_value: 10000, usage_limit: 100, per_user_limit: 1,
      start_at: '2026-01-01T00:00:00.000Z', end_at: '2099-01-01T00:00:00.000Z', ...limits,
    }),
    201
  );
  return async () => Number((await db.query('SELECT used_count FROM vouchers WHERE code = ?', [code]))[0][0].used_count);
}

// Paid by VNPay after the cash was collected, so 1 payment is kept and 1 is owed to the customer
async function paidTwice() {
  const placed = await placeSwitchedToCod();
  await advance(placed.order.id, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');
  await payVnpay(placed);
  return { id: placed.order.id, total: Number(placed.order.total_amount) };
}

test('FIX-60: a voucher for one use per customer survives four orders sent at the same moment', async () => {
  const used = await newVoucher('RACE60');
  const replies = await Promise.all([1, 2, 3, 4].map(() => asCustomer('POST', '/api/orders', orderBody({ ...ONE_GIFT, voucher_code: 'RACE60' }))));
  assert.deepEqual(replies.map((r) => r.status).sort(), [201, 400, 400, 400]);
  assert.equal(await used(), 1);
});

test('FIX-61: returning a twice-paid order refunds the sale and keeps the second payment in the refund queue', async () => {
  const { id, total } = await paidTwice();
  const before = await dashboard();
  const rid = await approvedReturn(id, {}, 'REFUND');
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: total, refund_reference: 'FT61A', restock_items: [] }), 200);
  let order = await orderRow(id);
  assert.deepEqual([order.status, order.refund_status, Number(order.refund_amount_actual)], ['REFUNDED', 'PENDING_REFUND', total]);
  assert.deepEqual(await paymentRows(id), ['VNPAY:PENDING_REFUND:00_LATE_PENDING_REFUND', 'COD:REFUNDED:RETURN_REFUND']);

  expectStatus(await asAdmin('POST', `/api/orders/admin/${id}/complete-refund`, { refund_amount_actual: 0, refund_reference: 'FT61B' }), 400);
  expectStatus(await asAdmin('POST', `/api/orders/admin/${id}/complete-refund`, { refund_reference: 'FT61B' }), 200);
  order = await orderRow(id);
  assert.deepEqual([order.status, order.payment_status, order.refund_status, Number(order.refund_amount_actual)], ['REFUNDED', 'REFUNDED', 'REFUNDED', total * 2]);
  const after = await dashboard();
  assert.equal(after.actual_refunded_amount - before.actual_refunded_amount, total * 2);
  // Each email names the amount that was just sent, not the sum of both
  assert.ok(await waitFor(() => ['FT61A', 'FT61B'].every((ref) =>
    mailer.getTestCustomerEmails('fix29@test.vn').some((m) => m.kind === 'REFUNDED' && JSON.stringify(m.rows).includes(ref) && JSON.stringify(m.rows).includes(total.toLocaleString('vi-VN'))))));
});

test('FIX-61: giving back the second payment first, then part of the goods, keeps both amounts and the sale', async () => {
  const before = await dashboard();
  const { id, total } = await paidTwice();
  expectStatus(await asAdmin('POST', `/api/orders/admin/${id}/complete-refund`, { refund_reference: 'FT61C' }), 200);
  assert.equal((await dashboard()).paid_amount - before.paid_amount, total);
  const rid = await approvedReturn(id, {}, 'REFUND');
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: 1000, refund_reference: 'FT61D', restock_items: [] }), 200);
  const after = await dashboard();
  assert.equal(after.actual_refunded_amount - before.actual_refunded_amount, total + 1000);
  assert.equal(after.paid_amount - before.paid_amount, total - 1000);
});

test('FIX-61: a failed delivery sent out again still owes the customer the second payment', async () => {
  const placed = await placeOrder({ ...ONE_GIFT, payment_method: 'VNPAY' });
  const id = placed.order.id;
  await payVnpay(placed);
  await db.query("INSERT INTO payments (order_id, txn_ref, provider, amount, status, response_code) VALUES (?, 'SECOND61', 'VNPAY', ?, 'PENDING_REFUND', '00_LATE_PENDING_REFUND')", [id, Number(placed.order.total_amount)]);
  await db.query("UPDATE orders SET refund_status = 'PENDING_REFUND' WHERE id = ?", [id]);
  await advance(id, 'PACKING', 'SHIPPING', 'DELIVERY_FAILED');
  expectStatus(await redeliver(id), 200);
  assert.equal((await orderRow(id)).refund_status, 'PENDING_REFUND');
  assert.deepEqual(await paymentRows(id), ['VNPAY:SUCCESS:00', 'VNPAY:PENDING_REFUND:00_LATE_PENDING_REFUND']);
});

test('FIX-61: nobody can mark an order as returned or refunded without the return request', async () => {
  const reg = await registerWithGmailOtp({ full_name: 'Nhân Viên Kho', email: 'staff61@test.vn', password: 'Password123' });
  expectStatus(await asAdmin('PATCH', '/api/admin/crm/staff', { email: 'staff61@test.vn', role: 'staff' }), 200);
  const login = await req('POST', '/api/auth/login', { body: { email: 'staff61@test.vn', password: 'Password123' } });
  assert.equal(reg.status, 201);
  const staff = login.json.data.token;
  const id = await completedOrder(ONE_GIFT);
  const completedAt = String((await orderRow(id)).completed_at);
  for (const token of [staff, adminToken]) expectStatus(await changeStatus(token, id, 'RETURN_REQUESTED'), 400);
  await approvedReturn(id, {}, 'REFUND');
  for (const status of ['REFUNDED', 'COMPLETED']) expectStatus(await changeStatus(staff, id, status), 400);
  const order = await orderRow(id);
  assert.deepEqual([order.status, order.payment_status, String(order.completed_at)], ['REFUNDING', 'PAID', completedAt]);
});

test('FIX-62: a parcel that goes out again uses its voucher once, and gives it back when the goods return', async () => {
  const used = await newVoucher('AGAIN62', { usage_limit: 1 });
  const { order } = await placeOrder({ ...ONE_GIFT, voucher_code: 'AGAIN62' });
  await advance(order.id, 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERY_FAILED');
  expectStatus(await req('POST', '/api/orders', { token: secondCustomerToken, body: orderBody({ ...ONE_GIFT, voucher_code: 'AGAIN62' }) }), 400);
  expectStatus(await redeliver(order.id), 200);
  assert.equal(await used(), 1);
  await advance(order.id, 'SHIPPING', 'DELIVERY_FAILED');
  expectStatus(await receive(order.id), 200);
  assert.equal(await used(), 0);
});

test('FIX-63: when a replacement never arrives, the shop can send another one or refund', async () => {
  const id = await completedOrder(ONE_GIFT);
  const rid = await approvedReturn(id, {}, 'RESEND');
  const send = () => asAdmin('POST', `/api/returns/admin/${rid}/replacement`, { items: [{ product_id: 18, quantity: 1 }] });
  const refund = () => asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: 1000, refund_reference: 'FT63', restock_items: [] });
  const listed = async () => (await asAdmin('GET', '/api/returns/admin')).json.data.find((r) => Number(r.id) === Number(rid));
  const waiting = async () => (await asAdmin('GET', '/api/orders/admin/notifications')).json.data.action_counts.returns;
  const failDelivery = async (made) => {
    expectStatus(made, 201);
    const before = await waiting();
    await advance(made.json.data.replacement_order_id, 'PACKING', 'SHIPPING', 'DELIVERY_FAILED');
    // The parcel is still on its way back: book it again or receive it first
    expectStatus(await send(), 400);
    expectStatus(await refund(), 400);
    assert.equal((await listed()).replacement_failed, false);
    expectStatus(await receive(made.json.data.replacement_order_id, [{ product_id: 18, quantity: 1 }]), 200);
    assert.equal((await listed()).replacement_failed, true);
    assert.equal(await waiting(), before + 1);
  };
  await failDelivery(await send());
  await failDelivery(await send());
  expectStatus(await refund(), 200);
  const order = await orderRow(id);
  assert.deepEqual([order.status, order.refund_status, Number(order.partial_refund_amount)], ['COMPLETED', 'PARTIAL_REFUNDED', 1000]);
  expectStatus(await refund(), 409);
});

test('FIX-64: removing the message puts the free card back, writing it again takes the card of that gift box', async () => {
  const combo = (await req('GET', '/api/giftbox/combos')).json.data[0];
  const [cards] = await db.query("SELECT id FROM products WHERE item_type = 'card' AND is_active = 1 ORDER BY price DESC, id DESC LIMIT 1");
  const cardId = cards[0].id;
  await db.query('UPDATE products SET stock = 50 WHERE id = ?', [cardId]);
  const [old] = await db.query('SELECT card_product_id FROM combos WHERE id = ?', [combo.id]);
  await db.query('UPDATE combos SET card_product_id = ? WHERE id = ?', [cardId, combo.id]);
  const { order } = await placeOrder({ combos: [{ combo_id: combo.id, quantity: 2, card_message: 'Chúc mừng' }] });
  const [lines] = await db.query('SELECT id FROM order_combos WHERE order_id = ?', [order.id]);
  const write = (card_message) => asAdmin('PATCH', `/api/orders/admin/${order.id}/details`, { card_messages: [{ kind: 'combo', id: lines[0].id, card_message }] });
  assert.equal(await stockOf(cardId), 48);
  expectStatus(await write(''), 200);
  assert.equal(await stockOf(cardId), 50);
  expectStatus(await write('Thương tặng'), 200);
  assert.equal(await stockOf(cardId), 48);
  await advance(order.id, 'CANCELLED');
  assert.equal(await stockOf(cardId), 50);
  await db.query('UPDATE combos SET card_product_id = ? WHERE id = ?', [old[0].card_product_id, combo.id]);
});

test('FIX-65: the order limit counts both addresses of the order service', async () => {
  const express = require('express');
  const { applyRateLimits } = require('../src/middlewares/rateLimit.middleware');
  const mini = express();
  applyRateLimits(mini, { orders: 2 });
  mini.use((q, s) => s.json({ ok: true }));
  const srv = http.createServer(mini);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const post = async (path) => (await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method: 'POST' })).status;
  const seen = [await post('/api/orders'), await post('/api/payments'), await post('/api/payments'), await post('/api/orders')];
  await new Promise((resolve) => srv.close(resolve));
  assert.deepEqual(seen, [200, 200, 429, 429]);
});

test('FIX-66: one code per request burst, and a finished lock gives back all tries', async () => {
  const body = { full_name: 'Khách Bấm Nhanh', email: 'burst66@test.vn', password: 'Password123', phone: '0901234567' };
  const replies = await Promise.all([1, 2, 3, 4, 5].map(() => req('POST', '/api/auth/register/request-otp', { body })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 429, 429, 429, 429]);

  const wrong = () => req('POST', '/api/auth/login', { body: { email: 'staff61@test.vn', password: 'sai' } });
  for (let i = 0; i < 4; i += 1) assert.equal((await wrong()).status, 401);
  assert.equal((await wrong()).status, 429);
  await db.query("UPDATE users SET locked_until = '2020-01-01 00:00:00' WHERE email = 'staff61@test.vn'");
  for (let i = 0; i < 4; i += 1) assert.equal((await wrong()).status, 401);
  assert.equal((await wrong()).status, 429);
});

test('FIX-67: old district addresses pay the right price, and a switched-off area is refused instead of free', async () => {
  const areas = require('../src/utils/deliveryAreas');
  const web = await import('../../frontend/src/utils/vnLocations.js');
  const cases = [
    ['Thành phố Vũng Tàu', '', false], ['TP. Thủ Dầu Một', 'Phường Phú Hòa', false], ['Huyện Long Điền', '', false], ['Thị xã Phú Mỹ', '', false],
    ['Quận 1', '', true], ['Quận Tân Phú', 'Phường Tân Thành', true], ['Thành phố Thủ Đức', '', true], ['Huyện Cần Giờ', '', true], ['', 'Phường Sài Gòn', true],
  ];
  for (const [district, ward, inner] of cases) {
    const address = { province: areas.HCMC, district, ward };
    assert.equal(areas.resolveDeliveryHub(address) === 'Ho Chi Minh', inner, district);
    assert.equal(web.deliveryHubOf(address) === 'Ho Chi Minh', inner, district);
  }
  for (const [district, far] of [['Cần Giờ', true], ['Huyện Củ Chi', true], ['Bình Chánh', false], ['Quận 7', false]]) {
    assert.equal(areas.isExpressExcluded({ district }, areas.DEFAULT_EXPRESS_EXCLUDED), far, district);
    assert.equal(web.isExpressExcluded({ district }, areas.DEFAULT_EXPRESS_EXCLUDED), far, district);
  }
  const { order } = await placeOrder({ ...ONE_GIFT, shipping_address: '12 Đường A, Phường 1, Thành phố Vũng Tàu, TP. Hồ Chí Minh' });
  assert.equal(order.shipping_method_id, await methodId('OUTER_STD'));

  await db.query("UPDATE shipping_methods SET is_active = 0 WHERE zone = 'outer_province'");
  const hanoi = { ...ONE_GIFT, shipping_address: undefined, shipping_province: 'Hà Nội', shipping_ward: 'Phường Ba Đình', shipping_street: '12 Đường A' };
  const refused = await asCustomer('POST', '/api/orders', orderBody(hanoi));
  await db.query("UPDATE shipping_methods SET is_active = 1 WHERE zone = 'outer_province'");
  expectStatus(refused, 400);
  assert.match(refused.json.message, /tạm ngưng giao/);
});

test('FIX-69: saving the same product form three times at once changes the stock once', async () => {
  const before = await stockOf(20);
  const replies = await Promise.all([1, 2, 3].map(() => asAdmin('PUT', '/api/admin/products/20', { stock: before + 10 })));
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
  assert.equal(await stockOf(20), before + 10);
  expectStatus(await asAdmin('PUT', '/api/admin/products/20', { price: 99000 }), 200);
  assert.equal(await stockOf(20), before + 10);
  const [logs] = await db.query("SELECT SUM(change_qty) AS n FROM inventory_logs WHERE product_id = 20 AND reason = 'Sửa tồn kho trong form sản phẩm'");
  assert.equal(Number(logs[0].n), 10);
});

test('FIX-72: a free replacement is not counted as a sale', async () => {
  const sold = async () => Number((await req('GET', '/api/products/18')).json.data.sold_count);
  const id = await completedOrder(ONE_GIFT);
  const before = await sold();
  const rid = await approvedReturn(id, {}, 'RESEND');
  const made = await asAdmin('POST', `/api/returns/admin/${rid}/replacement`, { items: [{ product_id: 18, quantity: 1 }] });
  await advance(made.json.data.replacement_order_id, 'PACKING', 'SHIPPING', 'COMPLETED');
  assert.equal(await sold(), before);
});

test('FIX-73: returning all goods cancels the sale even when the delivery fee is kept', async () => {
  const used = await newVoucher('RETURN73', { usage_limit: 1 });
  const before = await dashboard();
  const { order } = await placeOrder({ ...ONE_GIFT, voucher_code: 'RETURN73' });
  const fee = Number(order.shipping_fee);
  const goods = Number(order.subtotal) - Number(order.discount_amount);
  assert.ok(fee > 0 && goods > 0 && Number(order.discount_amount) > 0);
  await advance(order.id, 'CONFIRMED', 'PACKING', 'SHIPPING', 'COMPLETED');
  const stock = await stockOf(18);
  const rid = await approvedReturn(order.id, {}, 'REFUND');
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: goods, refund_reference: 'FT73', restock_items: [{ product_id: 18, quantity: 1 }] }), 200);

  const row = await orderRow(order.id);
  assert.deepEqual(
    [row.status, row.payment_status, row.refund_status, Number(row.refund_amount_actual), Number(row.partial_refund_amount)],
    ['REFUNDED', 'REFUNDED', 'REFUNDED', goods, 0]
  );
  assert.equal(await stockOf(18), stock + 1);
  assert.equal(await used(), 0, 'the voucher can be used again');
  const after = await dashboard();
  assert.equal(after.completed_orders, before.completed_orders);
  assert.equal(after.net_product_revenue, before.net_product_revenue);
  assert.equal(after.gross_profit, before.gross_profit);
  assert.equal(after.shipping_collected - before.shipping_collected, fee);
  assert.equal(after.realized_revenue - before.realized_revenue, fee);
  assert.equal(after.actual_refunded_amount - before.actual_refunded_amount, goods);
});

test('FIX-73: one đồng below the value of the goods is still a partial refund', async () => {
  const id = await completedOrder(ONE_GIFT);
  const order = await orderRow(id);
  const rid = await approvedReturn(id, {}, 'REFUND');
  const amount = Number(order.subtotal) - Number(order.discount_amount) - 1;
  expectStatus(await asAdmin('PATCH', `/api/returns/admin/${rid}`, { status: 'REFUNDED', refund_amount: amount, refund_reference: 'FT73B', restock_items: [] }), 200);
  const row = await orderRow(id);
  assert.deepEqual([row.status, row.refund_status, Number(row.partial_refund_amount)], ['COMPLETED', 'PARTIAL_REFUNDED', amount]);
});

test('FIX-73: a free replacement is left out of the daily orders and the best sellers', async () => {
  const load = async () => (await asAdmin('GET', '/api/admin/analytics/dashboard')).json.data;
  const count = (d) => d.daily_trend.reduce((sum, day) => sum + day.orders, 0);
  const sold = (d) => d.top_products.reduce((sum, p) => sum + Number(p.total_sold), 0);
  const id = await completedOrder(ONE_GIFT);
  const before = await load();
  const rid = await approvedReturn(id, {}, 'RESEND');
  const made = await asAdmin('POST', `/api/returns/admin/${rid}/replacement`, { items: [{ product_id: 18, quantity: 1 }] });
  await advance(made.json.data.replacement_order_id, 'PACKING', 'SHIPPING', 'COMPLETED');
  const after = await load();
  assert.equal(count(after), count(before));
  assert.equal(sold(after), sold(before));
});

test('P0-PREDEPLOY: /api/payments split blocks POST /api/payments & duplicated admin routes (404)', async () => {
  const postPay = await req('POST', '/api/payments', {
    token: customerToken,
    body: orderBody(ONE_GIFT),
  });
  assert.equal(postPay.status, 404);

  const dupAdmin = await req('GET', '/api/payments/admin/all', { token: adminToken });
  assert.equal(dupAdmin.status, 404);

  const modeRes = await req('GET', '/api/payments/vnpay/mode');
  assert.equal(modeRes.status, 200);
});

test('P0-PREDEPLOY: VNPay session & sandbox-complete enforce requireAuth and owner/admin RBAC', async () => {
  const placed = await placeOrder({ ...ONE_GIFT, payment_method: 'VNPAY' }, customerToken);
  const txnRef = placed.txn_ref;

  // GET /vnpay/session/:txnRef rejects unauthenticated (401) and other customer (403)
  assert.equal((await req('GET', `/api/payments/vnpay/session/${txnRef}`)).status, 401);
  assert.equal((await req('GET', `/api/payments/vnpay/session/${txnRef}`, { token: secondCustomerToken })).status, 403);
  // Allows owner and admin (200)
  assert.equal((await req('GET', `/api/payments/vnpay/session/${txnRef}`, { token: customerToken })).status, 200);
  assert.equal((await req('GET', `/api/payments/vnpay/session/${txnRef}`, { token: adminToken })).status, 200);

  // POST /vnpay/sandbox-complete rejects unauthenticated (401) and other customer (403)
  const body = { vnp_TxnRef: txnRef, vnp_BankCode: 'NCB', vnp_ResponseCode: '00' };
  assert.equal((await req('POST', '/api/payments/vnpay/sandbox-complete', { body })).status, 401);
  assert.equal((await req('POST', '/api/payments/vnpay/sandbox-complete', { token: secondCustomerToken, body })).status, 403);
  // Allows owner (200)
  assert.equal((await req('POST', '/api/payments/vnpay/sandbox-complete', { token: customerToken, body })).status, 200);
  // Allows admin (200) on a separate pending VNPay order
  const placed2 = await placeOrder({ ...ONE_GIFT, payment_method: 'VNPAY' }, customerToken);
  assert.equal(
    (await req('POST', '/api/payments/vnpay/sandbox-complete', {
      token: adminToken,
      body: { vnp_TxnRef: placed2.txn_ref, vnp_BankCode: 'NCB', vnp_ResponseCode: '00' },
    })).status,
    200
  );
});

test('P0-PREDEPLOY: staff cannot set REFUNDED/REFUNDING/RETURN_REQUESTED, completed_at is preserved, admin cancel preserves bank details', async () => {
  // Create a fresh staff user
  const reg = await registerWithGmailOtp({ full_name: 'Staff P0', email: 'staff_p0@test.vn', password: 'Password123' });
  assert.equal(reg.status, 201);
  expectStatus(await asAdmin('PATCH', '/api/admin/crm/staff', { email: 'staff_p0@test.vn', role: 'staff' }), 200);
  const staffLogin = await req('POST', '/api/auth/login', { body: { email: 'staff_p0@test.vn', password: 'Password123' } });
  const staffToken = staffLogin.json.data.token;

  // 1. Staff cannot transition to RETURN_REQUESTED, REFUNDING, or REFUNDED via PATCH /orders/admin/:id/status
  const oid = await completedOrder(ONE_GIFT);
  expectStatus(await changeStatus(staffToken, oid, 'RETURN_REQUESTED'), 400);
  expectStatus(await changeStatus(staffToken, oid, 'REFUNDING'), 400);
  expectStatus(await changeStatus(staffToken, oid, 'REFUNDED'), 400);
  await approvedReturn(oid, {}, 'REFUND');
  expectStatus(await changeStatus(staffToken, oid, 'REFUNDED'), 400);

  // 2. completed_at is NEVER overwritten if already non-null (COALESCE(completed_at, NOW()))
  const { order: shipOrder } = await placeOrder(ONE_GIFT);
  await advance(shipOrder.id, 'CONFIRMED', 'PACKING', 'SHIPPING');
  const sentinelTs = '2026-01-15 10:20:30';
  await db.query('UPDATE orders SET completed_at = ? WHERE id = ?', [sentinelTs, shipOrder.id]);
  expectStatus(await asAdmin('PATCH', `/api/orders/admin/${shipOrder.id}/status`, { status: 'COMPLETED' }), 200);
  // SQLite returns text, MySQL returns a Date
  const { parseOrderUtcMs } = require('../src/modules/order/order.service');
  assert.equal(parseOrderUtcMs((await orderRow(shipOrder.id)).completed_at), Date.UTC(2026, 0, 15, 10, 20, 30));

  // 3. Admin cancel without bank fields preserves existing refund_bank_name/account/holder
  const placedPaid = await placeOrder({ ...ONE_GIFT, payment_method: 'VNPAY' });
  await payVnpay(placedPaid);
  await db.query(
    'UPDATE orders SET refund_bank_name = ?, refund_bank_account = ?, refund_bank_holder = ? WHERE id = ?',
    ['Vietcombank', '0123456789', 'NGUYEN MINH ANH', placedPaid.order.id]
  );
  const admCancel = await asAdmin('POST', `/api/orders/${placedPaid.order.id}/cancel`, { reason: 'Admin hủy theo yêu cầu' });
  expectStatus(admCancel, 200);
  const afterCancel = await orderRow(placedPaid.order.id);
  assert.deepEqual(
    [afterCancel.refund_bank_name, afterCancel.refund_bank_account, afterCancel.refund_bank_holder],
    ['Vietcombank', '0123456789', 'NGUYEN MINH ANH']
  );
});

test('P0-PREDEPLOY: Cần Giờ without prefix blocked from INNER_EXP & TP.HCM outer districts resolve to outer-province hub', async () => {
  const areas = require('../src/utils/deliveryAreas');
  const expressId = await methodId('INNER_EXP');

  // 1. isExpressExcluded blocks Cần Giờ without prefix in both district and ward
  assert.equal(areas.isExpressExcluded({ district: 'Cần Giờ' }, areas.DEFAULT_EXPRESS_EXCLUDED), true);
  assert.equal(areas.isExpressExcluded({ ward: 'Cần Giờ' }, areas.DEFAULT_EXPRESS_EXCLUDED), true);
  assert.equal(areas.isExpressExcluded({ district: 'Huyện Cần Giờ' }, areas.DEFAULT_EXPRESS_EXCLUDED), true);
  assert.equal(areas.isExpressExcluded({ ward: 'Xã Cần Giờ' }, areas.DEFAULT_EXPRESS_EXCLUDED), true);

  // End-to-end order check: "Cần Giờ" without "Huyện " prefix is blocked from INNER_EXP (400)
  const blockedRes = await req('POST', '/api/orders', {
    token: customerToken,
    body: {
      ...ONE_GIFT,
      payment_method: 'COD',
      shipping_method_id: expressId,
      recipient_name: 'Khách Cần Giờ',
      recipient_phone: '0909123456',
      shipping_province: 'TP. Hồ Chí Minh',
      shipping_district: 'Cần Giờ',
      shipping_street: '12 Duyên Hải',
    },
  });
  assert.equal(blockedRes.status, 400);

  // 2. resolveDeliveryHub returns outer-province hub for all outer districts even when ward is empty
  const outerDistricts = [
    'Bình Dương', 'Vũng Tàu', 'Bà Rịa', 'Côn Đảo', 'Đặc khu Côn Đảo',
    'Dĩ An', 'Thuận An', 'Thủ Dầu Một', 'Tân Uyên', 'Bến Cát',
    'Phú Mỹ', 'Long Hải', 'Xuyên Mộc', 'Đất Đỏ', 'Châu Đức',
    'Long Điền', 'Bàu Bàng', 'Dầu Tiếng', 'Phú Giáo', 'Bắc Tân Uyên',
  ];
  for (const district of outerDistricts) {
    const hub = areas.resolveDeliveryHub({ province: 'TP. Hồ Chí Minh', district, ward: '' });
    assert.notEqual(hub, 'Ho Chi Minh', `Expected outer-province hub for district "${district}"`);
  }
});

test('P0-PREDEPLOY: lockSampleAccounts locks sim_user_%@giftcraft.demo independently of khachhang@giftcraft.vn', async () => {
  const bcrypt = require('bcryptjs');
  const { lockSampleAccounts, DEMO_CUSTOMER_PASSWORD } = require('../src/utils/demoAccounts');
  const login = (email, password) => req('POST', '/api/auth/login', { body: { email, password } });

  const [before] = await db.query(
    "SELECT id, email, password_hash, token_version FROM users WHERE email = 'khachhang@giftcraft.vn' OR email LIKE 'sim_user_%@giftcraft.demo'"
  );
  assert.ok(before.some((u) => u.email === 'sim_user_1@giftcraft.demo'));

  try {
    // Change khachhang@giftcraft.vn's password to a non-sample password while sim_user_1 still has Customer@123 (with a distinct salt)
    const customHash = await bcrypt.hash('CustomPass#2027', 10);
    const distinctSampleHash = await bcrypt.hash(DEMO_CUSTOMER_PASSWORD, 10);
    await db.query("UPDATE users SET password_hash = ? WHERE email = 'khachhang@giftcraft.vn'", [customHash]);
    await db.query("UPDATE users SET password_hash = ? WHERE email = 'sim_user_1@giftcraft.demo'", [distinctSampleHash]);

    const res = await lockSampleAccounts();
    assert.ok(res.applied.includes('users.demo_customers(locked)'));
    // khachhang@giftcraft.vn keeps its custom password, while sim_user_1 is locked
    assert.equal((await login('khachhang@giftcraft.vn', 'CustomPass#2027')).status, 200);
    assert.equal((await login('sim_user_1@giftcraft.demo', DEMO_CUSTOMER_PASSWORD)).status, 401);
  } finally {
    for (const u of before) {
      await db.query('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', [
        u.password_hash,
        u.token_version,
        u.id,
      ]);
    }
  }
});

test('P0-PREDEPLOY: Google Apps Script webhook (gas_webhook) mail delivery, ping verify, priority & /email-config-status', async () => {
  const env = require('../src/config/env');
  const fs = require('node:fs');
  const realExists = fs.existsSync;
  const realFetch = global.fetch;
  const saved = { nodeEnv: env.nodeEnv, onRailway: env.onRailway, gas: env.gas, brevo: env.brevo, smtp: env.smtp };
  const gasCalls = [];
  let gasReply = { status: 200, body: { ok: true, messageId: 'gas-msg-1' } };

  fs.existsSync = (file) => !/[\\/]backend[\\/]\.env$/.test(String(file)) && realExists(file);
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://script.google.com/')) {
      gasCalls.push({ url: String(url), method: opts?.method, redirect: opts?.redirect, body: JSON.parse(opts?.body || '{}') });
      return {
        ok: gasReply.status >= 200 && gasReply.status < 300,
        status: gasReply.status,
        text: async () => JSON.stringify(gasReply.body),
      };
    }
    return realFetch(url, opts);
  };

  try {
    Object.assign(env, {
      nodeEnv: 'production',
      onRailway: true,
      gas: {
        url: 'https://script.google.com/macros/s/TEST_DEPLOY_ID/exec',
        secret: 'gas-secret-123',
        senderEmail: 'shop-gas@gmail.com',
        senderName: 'GiftCraft Shop',
      },
      brevo: { ...env.brevo, apiKey: 'brevo-key', senderEmail: 'shop@brevo.vn' },
      smtp: { ...env.smtp, user: 'shop@gmail.com', pass: 'abcdabcdabcdabcd' },
    });

    // Priority: gas_webhook wins over brevo_api & gmail_smtp, and is not blocked on Railway
    assert.equal(mailer.getMailMode(), 'gas_webhook');
    assert.equal(mailer.isEmailConfigured(), true);
    assert.equal(mailer.isSmtpLikelyBlocked(), false);

    // /api/auth/email-config-status reports Google Apps Script
    const cfgStatus = await req('GET', '/api/auth/email-config-status');
    assert.equal(cfgStatus.status, 200);
    assert.equal(cfgStatus.json.data.provider, 'Google Apps Script');
    assert.equal(cfgStatus.json.data.smtp_configured, true);
    assert.equal(cfgStatus.json.data.likely_blocked, false);

    // verifyEmailConnection sends { secret, ping: true } and returns Google Apps Script
    const pingRes = await mailer.verifyEmailConnection();
    assert.deepEqual(pingRes, { configured: true, mode: 'gas_webhook', provider: 'Google Apps Script' });
    assert.equal(gasCalls[0].redirect, 'follow');
    assert.deepEqual(gasCalls[0].body, { secret: 'gas-secret-123', ping: true });

    // deliverMail sends { secret, to, subject, text, html, name }
    const diagRes = await mailer.sendTestDiagnosticEmail({ to: 'owner@test.vn' });
    assert.equal(diagRes.delivered, true);
    assert.equal(diagRes.mode, 'gas_webhook');
    assert.equal(gasCalls[1].body.secret, 'gas-secret-123');
    assert.equal(gasCalls[1].body.to, 'owner@test.vn');
    assert.equal(gasCalls[1].body.name, 'GiftCraft Shop');
    assert.ok(gasCalls[1].body.subject && gasCalls[1].body.text && gasCalls[1].body.html);

    // Admin urgent alert uses GAS_SENDER_EMAIL when ADMIN_ALERT_EMAIL is unset
    const savedAlert = process.env.ADMIN_ALERT_EMAIL;
    delete process.env.ADMIN_ALERT_EMAIL;
    try {
      await mailer.sendAdminUrgentAlertEmail({ type: 'TEST', title: 'Test alert', message: 'Check inbox' });
      assert.equal(gasCalls[2].body.to, 'shop-gas@gmail.com');
    } finally {
      if (savedAlert !== undefined) process.env.ADMIN_ALERT_EMAIL = savedAlert;
    }

    // Error handling: !res.ok or !data.ok throws AppError(502)
    gasReply = { status: 200, body: { ok: false, error: 'Invalid secret' } };
    await assert.rejects(mailer.verifyEmailConnection(), (err) => err.statusCode === 502 && /Invalid secret/.test(err.message));

    gasReply = { status: 500, body: {} };
    await assert.rejects(mailer.sendTestDiagnosticEmail({ to: 'owner@test.vn' }), (err) => err.statusCode === 502);

    // Non-HTTPS URL does not activate gas_webhook
    env.gas = { ...env.gas, url: 'http://insecure.example.com/exec' };
    assert.equal(mailer.getMailMode(), 'brevo_api');
  } finally {
    global.fetch = realFetch;
    fs.existsSync = realExists;
    Object.assign(env, saved);
  }
});

// Hosting on Render or Railway (FIX-74)
test('FIX-74: visitors are told apart on Render and Railway, and a forged address is ignored elsewhere', async () => {
  const express = require('express');
  const env = require('../src/config/env');
  const { applyRateLimits } = require('../src/middlewares/rateLimit.middleware');
  const mini = express();
  mini.set('trust proxy', 1);
  applyRateLimits(mini, { credentialFailures: 2 });
  mini.post('/api/auth/login', (r, res) => res.sendStatus(401));
  const miniServer = http.createServer(mini);
  await new Promise((resolve) => miniServer.listen(0, '127.0.0.1', resolve));
  const wrongLogin = async (visitor, header = 'X-Real-IP') =>
    (await fetch(`http://127.0.0.1:${miniServer.address().port}/api/auth/login`, {
      method: 'POST',
      // The last hop is always the same machine of the host
      headers: { [header]: visitor, 'X-Forwarded-For': `${visitor}, 152.233.0.1` },
    })).status;

  const before = { onRailway: env.onRailway, onRender: env.onRender };
  try {
    Object.assign(env, { onRailway: true, onRender: false });
    assert.deepEqual([await wrongLogin('14.161.1.1'), await wrongLogin('14.161.1.1'), await wrongLogin('14.161.1.1')], [401, 401, 429]);
    assert.equal(await wrongLogin('14.161.2.2'), 401, 'another visitor is not locked out');

    Object.assign(env, { onRailway: false, onRender: true });
    const cf = 'CF-Connecting-IP';
    assert.deepEqual([await wrongLogin('14.161.3.3', cf), await wrongLogin('14.161.3.3', cf), await wrongLogin('14.161.3.3', cf)], [401, 401, 429]);
    assert.equal(await wrongLogin('14.161.4.4', cf), 401, 'another visitor is not locked out');

    env.onRender = false;
    assert.deepEqual([await wrongLogin('1.1.1.1'), await wrongLogin('2.2.2.2'), await wrongLogin('3.3.3.3')], [401, 401, 429]);
  } finally {
    Object.assign(env, before);
    await new Promise((resolve) => miniServer.close(resolve));
  }
});
