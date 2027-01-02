const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mysql = require('../backend/node_modules/mysql2/promise');
const bcrypt = require('../backend/node_modules/bcryptjs');
const db = require('../backend/src/config/db');
const env = require('../backend/src/config/env');
const { runRuntimeMigrations, christmasVoucherPeriod } = require('../backend/src/config/migrate');
const { buildComboName } = require('../backend/src/utils/comboNames');
const { DEMO_CUSTOMER_PASSWORD, randomPasswordHash } = require('../backend/src/utils/demoAccounts');
const { ensureProductMetadataColumns, PACKAGING_IMAGES_BY_SKU } = require('./sync_products_master');

const MASTER_DATA_PATH = path.join(__dirname, 'products_master_data.json');

async function ensureMysqlSchema({ silent = false } = {}) {
  if (env.dbClient !== 'mysql') return;
  const schemaPath = path.join(__dirname, 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  const dbName = String(env.db.database || 'giftcraft_db').replace(/[^a-zA-Z0-9_]/g, '');
  const sqlWithCreateDb = rawSql
    .replace(/CREATE DATABASE IF NOT EXISTS\s+giftcraft_db/gi, `CREATE DATABASE IF NOT EXISTS \`${dbName}\``)
    .replace(/USE\s+giftcraft_db;/gi, `USE \`${dbName}\`;`);
  const sqlDirectDb = rawSql
    .replace(/CREATE DATABASE IF NOT EXISTS\s+giftcraft_db[\s\S]*?COLLATE\s+utf8mb4_unicode_ci;/gi, '')
    .replace(/USE\s+giftcraft_db;/gi, '');

  const baseConnOpts = {
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    multipleStatements: true,
    allowPublicKeyRetrieval: true,
    ...db.sslOptions(),
  };

  let conn;
  try {
    conn = await mysql.createConnection(baseConnOpts);
    await conn.query(sqlWithCreateDb);
    if (!silent) console.log(`Verified MySQL database "${dbName}" and all tables from database/schema.sql.`);
  } catch (err) {
    if (conn) {
      try { await conn.end(); } catch (_) {}
      conn = null;
    }
    if (err && (err.code === 'ER_DBACCESS_DENIED_ERROR' || err.code === 'ER_ACCESS_DENIED_ERROR')) {
      conn = await mysql.createConnection({ ...baseConnOpts, database: dbName });
      await conn.query(sqlDirectDb);
      if (!silent) console.log(`Verified managed MySQL database "${dbName}" and all tables from database/schema.sql.`);
    } else {
      throw err;
    }
  } finally {
    if (conn) await conn.end();
  }
}

async function ensureAdminNotificationsSchema() {
  if (env.dbClient === 'sqlite') return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS admin_notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      type VARCHAR(40) NOT NULL DEFAULT 'NEW_ORDER',
      order_id INT DEFAULT NULL,
      order_code VARCHAR(40) DEFAULT NULL,
      title VARCHAR(180) NOT NULL,
      message VARCHAR(500) NOT NULL,
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_admin_notif_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      INDEX idx_admin_notif_read (is_read, created_at)
    ) ENGINE=InnoDB
  `);
}

async function ensureAuthVerificationSchema() {
  if (env.dbClient === 'sqlite') return;
  const [existingCols] = await db.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users'`,
    [env.db.database]
  );
  const colSet = new Set(existingCols.map((r) => String(r.COLUMN_NAME).toLowerCase()));
  if (!colSet.has('email_verified')) {
    await db.query('ALTER TABLE users ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 1 AFTER role');
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS email_verifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(160) NOT NULL,
      purpose ENUM('REGISTER', 'RESET_PASSWORD') NOT NULL DEFAULT 'REGISTER',
      otp_hash VARCHAR(128) NOT NULL,
      full_name VARCHAR(120) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      phone VARCHAR(30) DEFAULT '',
      default_address VARCHAR(255) DEFAULT '',
      attempts INT NOT NULL DEFAULT 0,
      max_attempts INT NOT NULL DEFAULT 5,
      expires_at DATETIME NOT NULL,
      last_sent_at DATETIME NOT NULL,
      consumed_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_email_verifications_lookup (email, purpose, consumed_at, created_at),
      INDEX idx_email_verifications_expires (expires_at)
    ) ENGINE=InnoDB
  `);
}

const CATEGORIES = [
  { slug: 'gau-bong', name: 'Gấu bông', description: 'Gấu bông mềm mại, đáng yêu làm quà tặng' },
  { slug: 'nen-thom', name: 'Nến thơm', description: 'Nến thơm thư giãn hương tự nhiên' },
  { slug: 'hoa-kho', name: 'Hoa khô', description: 'Hoa khô nghệ thuật lưu giữ kỷ niệm lâu dài' },
  { slug: 'so-tay-but', name: 'Sổ tay & Bút', description: 'Sổ tay bìa da, bút ký tinh tế' },
  { slug: 'moc-khoa', name: 'Móc khóa', description: 'Móc khóa lưu niệm tinh tế, nhỏ gọn dễ thương' },
  { slug: 'ly-coc', name: 'Ly, cốc', description: 'Ly sứ, cốc giữ nhiệt và cốc quà tặng thanh lịch' },
  { slug: 'hop-qua', name: 'Hộp quà', description: 'Các mẫu hộp quà cứng cao cấp với nhiều sức chứa' },
  { slug: 'thiep-phu-kien', name: 'Thiệp & Phụ kiện', description: 'Thiệp chúc mừng, giấy gói và ruy băng cao cấp' },
];

const BOX_SEEDS = [
  ['SP061', 'Hộp quà Kraft mộc mạc size S', 35000, 6, '20x15x8 cm'],
  ['SP062', 'Hộp quà Hồng Pastel nam châm size M', 55000, 10, '25x20x10 cm'],
  ['SP063', 'Hộp quà Xanh Navy sang trọng size M', 59000, 10, '25x20x10 cm'],
  ['SP064', 'Hộp quà Trắng Ngọc Trai nắp kính size M', 65000, 10, '26x20x10 cm'],
  ['SP065', 'Hộp quà Đỏ Nhung Valentine size M', 69000, 10, '25x20x10 cm'],
  ['SP066', 'Hộp quà Kraft cao cấp size L', 55000, 14, '30x25x12 cm'],
  ['SP067', 'Hộp quà Kem Vàng Hoàng Gia size L', 79000, 14, '32x25x12 cm'],
  ['SP068', 'Hộp quà Xanh Rêu Giáng sinh size L', 75000, 14, '30x25x12 cm'],
  ['SP069', 'Hộp quà Đen Tối Giản nắp nam châm size L', 85000, 15, '32x26x12 cm'],
  ['SP070', 'Hộp quà VIP Gỗ Thông nắp trượt size XL', 120000, 18, '35x28x14 cm'],
];

const CARD_AND_WRAP_SEEDS = [
  ['SP071', 'Thiệp chúc mừng giấy mỹ thuật tối giản', 'card', 10000],
  ['SP072', 'Thiệp ép kim hoa hồng lãng mạn', 'card', 15000],
  ['SP073', 'Thiệp Pop-up 3D sinh nhật dễ thương', 'card', 25000],
  ['SP074', 'Thiệp Vintage kèm phong bì sáp niêm phong', 'card', 20000],
  ['SP075', 'Thiệp Giáng sinh & Lễ hội ánh kim', 'card', 15000],
  ['SP076', 'Gói giấy Kraft + dây thừng mộc', 'wrap', 12000],
  ['SP077', 'Gói giấy lụa hồng pastel + ruy băng satin', 'wrap', 18000],
  ['SP078', 'Gói giấy nhũ vàng cao cấp + nơ đôi', 'wrap', 25000],
  ['SP079', 'Gói giấy xanh navy tối giản + ruy băng bạc', 'wrap', 20000],
  ['SP080', 'Gói cao cấp kèm rơm giấy & đèn LED dây mini', 'wrap', 35000],
];

function resolveSeedAdminPassword() {
  if (env.nodeEnv === 'production') {
    if (!env.adminInitialPassword || env.adminInitialPassword.length < 8 || env.adminInitialPassword === 'Admin@123') {
      throw new Error('Ở NODE_ENV=production, bắt buộc đặt ADMIN_INITIAL_PASSWORD (>= 8 ký tự, khác Admin@123) trong biến môi trường khi seed!');
    }
    return env.adminInitialPassword;
  }
  return env.adminInitialPassword || 'Admin@123';
}

async function seedDatabase({ silent = false, simulatedOrdersCount = 300, simulatedUsersCount = 100 } = {}) {
  await ensureMysqlSchema({ silent });
  db.initDb();
  await runRuntimeMigrations({ silent });
  await ensureProductMetadataColumns();
  await ensureAuthVerificationSchema();
  await ensureAdminNotificationsSchema();

  // Check if already seeded
  const [existingCats] = await db.query('SELECT COUNT(*) AS cnt FROM categories');
  if (Number(existingCats[0].cnt) > 0) {
    if (!silent) console.log('Database already seeded. Skipping duplicate seed.');
    return;
  }

  const adminPlainPassword = resolveSeedAdminPassword();

  const masterData = JSON.parse(fs.readFileSync(MASTER_DATA_PATH, 'utf8'));
  const masterProducts = masterData.products || [];

  // 1. Seed categories
  const catIds = {};
  for (const cat of CATEGORIES) {
    const [res] = await db.query(
      'INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)',
      [cat.slug, cat.name, cat.description]
    );
    catIds[cat.slug] = res.insertId;
  }

  // 2. Seed all 40 real gift products directly from Google Sheet products_master (SP001-SP040)
  const productIds = [];
  for (const p of masterProducts) {
    const costPrice = Math.round(Number(p.price) * 0.55);
    const [res] = await db.query(
      `INSERT INTO products (
        sku, category_id, name, description, item_type, cost_price, price, stock,
        dimensions, material, color, weight_g, box_suggestion,
        capacity_units, max_capacity, recipients, occasions, hobbies, image_url, source_ref, is_active
      ) VALUES (?, ?, ?, ?, 'gift', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 1)`,
      [
        p.sku,
        catIds[p.category_slug],
        p.name,
        p.description,
        costPrice,
        Number(p.price),
        Number(p.stock),
        p.dimensions || '',
        p.material || '',
        p.color || '',
        Number(p.weight_g || 0),
        p.box_suggestion || '',
        Number(p.capacity_units || 2),
        p.recipients || '',
        p.occasions || '',
        p.hobbies || '',
        p.image_url,
        p.source_ref || '',
      ]
    );
    productIds.push({
      id: res.insertId,
      sku: p.sku,
      name: p.name,
      price: Number(p.price),
      costPrice,
      category: p.category_slug,
      image_url: p.image_url,
    });
  }

  // 3. Seed 10 gift boxes (SP061-SP070) for Gift Box Builder (packaging low_stock_threshold = 15)
  const boxIds = [];
  for (const [sku, name, price, maxCap, dims] of BOX_SEEDS) {
    const imgUrl = PACKAGING_IMAGES_BY_SKU[sku] || '/images/boxes/box-m-pink.svg';
    const [res] = await db.query(
      `INSERT INTO products (sku, category_id, name, description, item_type, cost_price, price, stock, low_stock_threshold, dimensions, capacity_units, max_capacity, recipients, occasions, hobbies, image_url, source_ref, is_active)
       VALUES (?, ?, ?, ?, 'box', ?, ?, 60, 15, ?, 0, ?, 'Bạn bè,Người yêu,Người thân,Đồng nghiệp', 'Sinh nhật,Valentine,8/3,Kỷ niệm,Giáng sinh', 'Tối giản', ?, 'Bao bì GiftCraft', 1)`,
      [sku, catIds['hop-qua'], name, `${name} – sức chứa tối đa ${maxCap} đơn vị quà tặng, chất liệu giấy bồi cứng chống sốc.`, Math.round(price * 0.5), price, dims, maxCap, imgUrl]
    );
    boxIds.push({ id: res.insertId, name, price, maxCap });
  }

  // 4. Seed 10 cards & wraps (SP071-SP080) for Gift Box Builder (packaging low_stock_threshold = 15)
  for (const [sku, name, itemType, price] of CARD_AND_WRAP_SEEDS) {
    const imgUrl = PACKAGING_IMAGES_BY_SKU[sku] || '/images/accessories/card-minimal.svg';
    await db.query(
      `INSERT INTO products (sku, category_id, name, description, item_type, cost_price, price, stock, low_stock_threshold, dimensions, capacity_units, max_capacity, image_url, source_ref, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 100, 15, '12x8 cm', 0, 0, ?, 'Phụ kiện GiftCraft', 1)`,
      [sku, catIds['thiep-phu-kien'], name, `${name} – phụ kiện cá nhân hóa hộp quà GiftCraft.`, itemType, Math.round(price * 0.4), price, imgUrl]
    );
  }

  // 5. Seed 15 curated combos built from real Google Sheet products
  const comboNames = new Set();
  for (let i = 0; i < 15; i++) {
    const p1 = productIds[i % 10];
    const p2 = productIds[10 + (i % 10)];
    const p3 = productIds[20 + (i % 10)];
    const box = boxIds[i % boxIds.length];
    const rawSum = p1.price + p2.price + p3.price + box.price;
    const comboPrice = Math.round((rawSum * 0.9) / 1000) * 1000;
    const occasions = i % 3 === 0 ? 'Valentine,Kỷ niệm' : i % 3 === 1 ? 'Sinh nhật,8/3' : 'Giáng sinh,Tốt nghiệp';
    const recipients = i % 2 === 0 ? 'Người yêu,Bạn bè' : 'Đồng nghiệp,Người thân';
    const hobbies = i % 3 === 0 ? 'Lãng mạn' : i % 3 === 1 ? 'Dễ thương' : 'Thư giãn';
    const [cRes] = await db.query(
      `INSERT INTO combos (code, name, description, price, recipients, occasions, hobbies, image_url, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [`CB${String(i + 1).padStart(2, '0')}`, buildComboName({ id: i, occasions, itemNames: [p1.name, p2.name, p3.name] }, comboNames), `Gồm ${box.name}, ${p1.name}, ${p2.name}, ${p3.name} (tiết kiệm 10%).`, comboPrice, recipients, occasions, hobbies, p1.image_url]
    );
    for (const item of [box, p1, p2, p3]) {
      await db.query('INSERT INTO combo_items (combo_id, product_id, quantity) VALUES (?, ?, 1)', [cRes.insertId, item.id]);
    }
  }

  // FIX-06: secret codes are random outside tests so they can never be guessed from the source code
  const secretCode = (prefix) =>
    env.nodeEnv === 'test' ? `${prefix}-TEST` : `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  // 6. Seed 10 vouchers (CLAIMABLE public wallet vs MANUAL_CODE secret, expired, exhausted)
  const christmas = christmasVoucherPeriod();
  const vouchers = [
    ['GIFT10', 'Giảm 10% cho đơn từ 200.000đ (tối đa 50.000đ)', 'CLAIMABLE', 'percent', 10, 50000, 200000, 200, 12, 12, 3, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    ['WELCOME30K', 'Giảm ngay 30.000đ cho khách mới đơn từ 250.000đ', 'CLAIMABLE', 'fixed', 30000, 30000, 250000, 150, 25, 25, 1, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    [secretCode('LOVE'), 'Mã bí mật nhập tay: Giảm 15% đơn từ 400.000đ', 'MANUAL_CODE', 'percent', 15, 80000, 400000, 100, 0, 8, 2, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    ['BOX50K', 'Giảm 50.000đ cho hộp quà từ 500.000đ', 'CLAIMABLE', 'fixed', 50000, 50000, 500000, 80, 5, 5, 2, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    [secretCode('VIP'), 'Mã bí mật VIP nhập tay: Giảm 20% đơn từ 700.000đ', 'MANUAL_CODE', 'percent', 20, 150000, 700000, 50, 0, 3, 2, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    ['NOEL25K', 'Giảm 25.000đ mùa Giáng sinh đơn từ 180.000đ', 'CLAIMABLE', 'fixed', 25000, 25000, 180000, 120, 0, 0, 2, christmas.startAt, christmas.endAt, 1],
    ['FREEMAX', 'Giảm 20.000đ mọi đơn từ 150.000đ', 'CLAIMABLE', 'fixed', 20000, 20000, 150000, 300, 40, 40, 5, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
    // Codes that only exist to exercise the automated tests never reach a real shop
    ...(env.nodeEnv === 'test'
      ? [
          ['SINGLE1', 'Flash Voucher 1 suất duy nhất (Lưu & Dùng)', 'CLAIMABLE', 'fixed', 15000, 15000, 100000, 1, 0, 0, 1, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 1],
          ['EXPIRED2025', 'Mã đã hết hạn (phục vụ kiểm thử TC16)', 'CLAIMABLE', 'percent', 20, 50000, 100000, 50, 0, 0, 1, '2025-01-01 00:00:00', '2025-12-31 23:59:59', 1],
        ]
      : []),
    ['SOLDOUT', 'Mã đã hết lượt sử dụng – Tự khóa', 'CLAIMABLE', 'fixed', 40000, 40000, 200000, 10, 10, 10, 1, '2026-01-01 00:00:00', '2027-12-31 23:59:59', 0],
  ];
  for (const v of vouchers) {
    await db.query(
      `INSERT INTO vouchers (code, description, distribution_type, discount_type, discount_value, max_discount, min_order_value, usage_limit, claimed_count, used_count, per_user_limit, start_at, end_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      v
    );
  }

  // 7. Seed shipping methods (UC22)
  const shipMethods = [
    ['INNER_STD', 'Giao tiêu chuẩn nội thành TP.HCM', 'inner_city', 20000, 500000, '1–2 ngày'],
    ['INNER_EXP', 'Giao hỏa tốc nội thành TP.HCM', 'inner_city', 45000, 800000, '2–4 giờ'],
    ['OUTER_STD', 'Giao tiêu chuẩn ngoại tỉnh', 'outer_province', 35000, 500000, '3–5 ngày'],
    ['OUTER_EXP', 'Chuyển phát nhanh liên tỉnh (Đường bay)', 'outer_province', 55000, 800000, '1–2 ngày'],
  ];
  for (const sm of shipMethods) {
    await db.query(
      'INSERT INTO shipping_methods (code, name, zone, fee, free_shipping_threshold, estimated_days, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
      sm
    );
  }

  // 8. Seed recommendation rules (UC23)
  const recRules = [
    ['Ưu tiên mùa Giáng sinh', 'Giáng sinh', '', '', 25],
    ['Ưu tiên quà Sinh nhật dễ thương', 'Sinh nhật', 'Bạn bè', 'Dễ thương', 20],
    ['Ưu tiên Valentine lãng mạn', 'Valentine', 'Người yêu', 'Lãng mạn', 25],
    ['Ưu tiên quà Đồng nghiệp tối giản', 'Tốt nghiệp', 'Đồng nghiệp', 'Tối giản', 15],
  ];
  for (const r of recRules) {
    await db.query(
      'INSERT INTO recommendation_rules (name, occasion_tag, recipient_tag, hobby_tag, boost_score, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      r
    );
  }

  // 9. Seed Users (1 Admin + 1 Customer + N simulated customers)
  const adminHash = await bcrypt.hash(adminPlainPassword, 10);
  // The sample password is public, so on the live site these accounts get a random one nobody knows
  const custHash = env.nodeEnv === 'production' ? await randomPasswordHash() : await bcrypt.hash(DEMO_CUSTOMER_PASSWORD, 10);

  await db.query(
    `INSERT INTO users (full_name, email, password_hash, phone, default_address, role) VALUES (?, ?, ?, ?, ?, 'admin')`,
    ['Quản trị viên GiftCraft', 'admin@giftcraft.vn', adminHash, '0901000001', '01 Võ Văn Ngân, TP. Thủ Đức, TP.HCM']
  );

  const [demoCust] = await db.query(
    `INSERT INTO users (full_name, email, password_hash, phone, default_address, role) VALUES (?, ?, ?, ?, ?, 'customer')`,
    ['Nguyễn Minh Anh', 'khachhang@giftcraft.vn', custHash, '0909123456', '123 Lê Lợi, Quận 1, TP.HCM']
  );

  const customerIds = [demoCust.insertId];
  const firstNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ'];
  const midNames = ['Minh', 'Thị', 'Quốc', 'Ngọc', 'Thanh', 'Gia', 'Hoài', 'Khánh', 'Bảo', 'Thu'];
  const lastNames = ['Anh', 'Hương', 'Tuấn', 'Vy', 'Khoa', 'Linh', 'Huy', 'Trâm', 'Nam', 'Thảo'];

  for (let i = 1; i <= simulatedUsersCount; i++) {
    const fullName = `${firstNames[i % 10]} ${midNames[(i * 3) % 10]} ${lastNames[(i * 7) % 10]}`;
    const [uRes] = await db.query(
      `INSERT INTO users (full_name, email, password_hash, phone, default_address, role) VALUES (?, ?, ?, ?, ?, 'customer')`,
      [fullName, `sim_user_${i}@giftcraft.demo`, custHash, `09${String(10000000 + i).slice(0, 8)}`, `${i * 5} Nguyễn Thị Minh Khai, TP.HCM`]
    );
    customerIds.push(uRes.insertId);
  }

  // 10. Seed simulated orders
  const statuses = ['COMPLETED', 'COMPLETED', 'COMPLETED', 'SHIPPING', 'PACKING', 'CONFIRMED', 'CANCELLED'];
  const completedOrdersForReviews = [];

  for (let i = 1; i <= simulatedOrdersCount; i++) {
    const uid = customerIds[i % customerIds.length];
    const p = productIds[i % productIds.length];
    const qty = (i % 2) + 1;
    const subtotal = p.price * qty;
    const shipFee = subtotal >= 500000 ? 0 : 20000;
    const total = subtotal + shipFee;
    const status = statuses[i % statuses.length];
    const payMethod = i % 2 === 0 ? 'VNPAY' : 'COD';
    const payStatus = status === 'COMPLETED' ? 'PAID' : status === 'CANCELLED' ? 'FAILED' : payMethod === 'VNPAY' ? 'PAID' : 'UNPAID';
    const orderCode = `GC-SIM-${String(i).padStart(4, '0')}`;

    const completedAt = status === 'COMPLETED' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
    const [oRes] = await db.query(
      `INSERT INTO orders (order_code, user_id, status, payment_method, payment_status, shipping_method_id, shipping_method_name, subtotal, discount_amount, shipping_fee, total_amount, recipient_name, recipient_phone, shipping_address, carrier_name, tracking_code, completed_at, is_simulated)
       VALUES (?, ?, ?, ?, ?, 1, 'Giao tiêu chuẩn nội thành TP.HCM', ?, 0, ?, ?, 'Người nhận mẫu', '0909000111', 'TP. Thủ Đức, TP.HCM', 'GHN', ?, ?, 1)`,
      [orderCode, uid, status, payMethod, payStatus, subtotal, shipFee, total, `GHN-SIM-${String(i).padStart(4, '0')}`, completedAt]
    );

    await db.query(
      `INSERT INTO order_items (order_id, product_id, product_name, unit_price, unit_cost_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [oRes.insertId, p.id, p.name, p.price, p.costPrice, qty, subtotal]
    );

    await db.query(
      `INSERT INTO payments (order_id, txn_ref, provider, amount, status, response_code) VALUES (?, ?, ?, ?, ?, ?)`,
      [oRes.insertId, `TXN-SIM-${String(i).padStart(4, '0')}`, payMethod, total, payStatus === 'PAID' ? 'SUCCESS' : payStatus === 'FAILED' ? 'FAILED' : 'PENDING', payStatus === 'PAID' ? '00' : '99']
    );

    await db.query(
      `INSERT INTO order_status_history (order_id, status, location_note) VALUES (?, ?, ?)`,
      [oRes.insertId, status, `Cập nhật tự động dữ liệu mô phỏng (${status})`]
    );

    if (status === 'COMPLETED' && completedOrdersForReviews.length < 80) {
      completedOrdersForReviews.push({ userId: uid, orderId: oRes.insertId, productId: p.id });
    }
  }

  // 11. Seed simulated reviews
  const sampleComments = [
    'Hộp quà đóng gói siêu chắc chắn, mùi nến thơm rất dễ chịu!',
    'Giao hàng nhanh, thiệp viết đẹp đúng nội dung mình đặt.',
    'Sản phẩm giống hình 100%, người yêu mình rất thích!',
    'Đóng gói chống sốc cẩn thận, sẽ ủng hộ GiftCraft tiếp.',
    'Giá hợp lý, tự chọn từng món trong hộp rất tiện lợi.',
  ];
  for (let i = 0; i < completedOrdersForReviews.length; i++) {
    const item = completedOrdersForReviews[i];
    await db.query(
      `INSERT IGNORE INTO reviews (user_id, order_id, product_id, rating, comment, status) VALUES (?, ?, ?, ?, ?, 'VISIBLE')`,
      [item.userId, item.orderId, item.productId, i % 5 === 0 ? 4 : 5, sampleComments[i % sampleComments.length]]
    );
  }

  if (!silent) {
    console.log(`Seeded GiftCraft DB from products_master: ${CATEGORIES.length} categories, ${masterProducts.length} real gifts + 20 packaging items, 15 combos, 10 vouchers, ${simulatedUsersCount + 2} users, ${simulatedOrdersCount} simulated orders.`);
  }
}

if (require.main === module) {
  seedDatabase()
    .then(() => db.closeDb())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

module.exports = { seedDatabase, ensureAuthVerificationSchema, resolveSeedAdminPassword };
