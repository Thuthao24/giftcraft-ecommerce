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
  assert.equal(cbFail.json.data.order.status, 'PAYMENT_FAILED');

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
  const dash = await req('GET', '/api/admin/analytics/dashboard?from=2025-01-01&to=2099-12-31&include_simulated=1', { token: adminToken });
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
  const signOk = await req('POST', '/api/payments/vnpay/sandbox-complete', {
    body: { vnp_TxnRef: ord1.json.data.txn_ref, vnp_BankCode: 'NCB', vnp_ResponseCode: '00' },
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

  // 3. Second VNPay order cancelled via sandbox-complete (24) -> PAYMENT_FAILED & exact stock restored!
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
    body: { vnp_TxnRef: ord2.json.data.txn_ref, vnp_BankCode: 'NCB', vnp_ResponseCode: '24' },
  });
  assert.equal(signCancel.status, 200);
  const returnQueryCancel = signCancel.json.data.return_url.split('?')[1];
  const cbCancel = await req('GET', `/api/payments/vnpay/return?${returnQueryCancel}`);
  assert.equal(cbCancel.status, 200);
  assert.equal(cbCancel.json.data.payment_status, 'FAILED');
  assert.equal(cbCancel.json.data.order.status, 'PAYMENT_FAILED');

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

test('FIX-01 & FIX-25: admin screens hide simulated data by default and expose it on demand', async () => {
  const real = await req('GET', '/api/orders/admin/all?limit=100', { token: adminToken });
  assert.ok(real.json.data.every((o) => Number(o.is_simulated) === 0));
  const all = await req('GET', '/api/orders/admin/all?limit=100&include_simulated=1', { token: adminToken });
  assert.ok(all.json.pagination.total >= real.json.pagination.total + 30);

  const crm = await req('GET', '/api/admin/crm/customers?limit=5&page=1', { token: adminToken });
  assert.ok(crm.json.data.length <= 5);
  assert.ok(crm.json.data.every((c) => !c.email.endsWith('.demo')));
  const found = await req('GET', '/api/admin/crm/customers?q=fix29', { token: adminToken });
  assert.equal(found.json.pagination.total, 1);
  assert.equal(found.json.data[0].tier, 'Khách mới');
  const vip = await req('GET', `/api/admin/crm/customers?include_simulated=1&limit=200&tier=${encodeURIComponent('VIP')}`, { token: adminToken });
  assert.ok(vip.json.data.every((c) => c.tier === 'VIP'));
});

test('FIX-03: an unpaid VNPay order older than 15 minutes is released by the health ping', async () => {
  const before = await stockOf(12);
  const placed = await placeOrder({ items: [{ product_id: 12, quantity: 2 }], payment_method: 'VNPAY' });
  const session = await req('GET', `/api/payments/vnpay/session/${placed.txn_ref}`);
  assert.ok(session.json.data.remaining_seconds > 800 && session.json.data.remaining_seconds <= 900);
  assert.equal(await stockOf(12), before - 2);

  const old = new Date(Date.now() - 16 * 60000).toISOString().replace('T', ' ').slice(0, 19);
  await db.query('UPDATE orders SET created_at = ? WHERE id = ?', [old, placed.order.id]);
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
  const again = await req('POST', '/api/vouchers/validate', { token: fixUser.token, body: { code: 'ONCE1', subtotal: 100000 } });
  assert.equal(again.status, 200);

  const tooMuch = await req('POST', `/api/orders/admin/${oid}/confirm-return-receipt`, { token: adminToken, body: { restock_items: [{ product_id: 13, quantity: 3 }] } });
  assert.equal(tooMuch.status, 400);
  const receipt = await req('POST', `/api/orders/admin/${oid}/confirm-return-receipt`, { token: adminToken, body: { restock_items: [{ product_id: 13, quantity: 1 }], damaged_note: '1 món vỡ' } });
  assert.equal(receipt.status, 200);
  assert.equal(await stockOf(13), afterSale + 1);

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
