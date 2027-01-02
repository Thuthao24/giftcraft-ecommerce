const crypto = require('crypto');
const db = require('./db');
const env = require('./env');
const logger = require('../utils/logger');
const { SCHEMA_ADDITIONS } = require('./schemaAdditions');
const { buildComboName, LEGACY_COMBO_NAME } = require('../utils/comboNames');
const { lockSampleAccounts, applyAdminEmail } = require('../utils/demoAccounts');

async function getTableColumns(tableName) {
  const [rows] = await db.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = COALESCE(DATABASE(), ?) AND TABLE_NAME = ?`,
    [env.db.database, tableName]
  );
  const map = new Map();
  for (const row of rows) {
    map.set(String(row.COLUMN_NAME).toLowerCase(), {
      type: String(row.COLUMN_TYPE || '').toLowerCase(),
      defaultVal: row.COLUMN_DEFAULT,
    });
  }
  return map;
}

async function addMissingColumns(tableName, columnSpecs, applied) {
  const colMap = await getTableColumns(tableName);
  if (colMap.size === 0) return colMap;

  for (const spec of columnSpecs) {
    const key = spec.name.toLowerCase();
    if (!colMap.has(key)) {
      await db.query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${spec.name} ${spec.ddl}`);
      applied.push(`${tableName}.${spec.name}`);
      colMap.set(key, { type: spec.ddl.toLowerCase(), defaultVal: null });
    }
  }
  return colMap;
}

async function ensureNewTables() {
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

  await db.query(`
    CREATE TABLE IF NOT EXISTS email_verifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(160) NOT NULL,
      purpose ENUM('REGISTER', 'RESET_PASSWORD') NOT NULL DEFAULT 'REGISTER',
      otp_hash VARCHAR(128) NOT NULL,
      full_name VARCHAR(120) NOT NULL DEFAULT '',
      password_hash VARCHAR(255) NOT NULL DEFAULT '',
      phone VARCHAR(25) DEFAULT '',
      default_address VARCHAR(300) DEFAULT '',
      attempts INT NOT NULL DEFAULT 0,
      max_attempts INT NOT NULL DEFAULT 5,
      expires_at DATETIME NOT NULL,
      last_sent_at DATETIME NOT NULL,
      consumed_at DATETIME DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_email_verif_lookup (email, purpose, consumed_at),
      INDEX idx_email_verif_expires (expires_at)
    ) ENGINE=InnoDB
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS user_addresses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      label VARCHAR(60) NOT NULL DEFAULT 'Nhà riêng',
      recipient_name VARCHAR(120) NOT NULL DEFAULT '',
      recipient_phone VARCHAR(25) NOT NULL DEFAULT '',
      province VARCHAR(100) NOT NULL DEFAULT '',
      district VARCHAR(100) NOT NULL DEFAULT '',
      street VARCHAR(200) NOT NULL DEFAULT '',
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_user_addresses_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_user_addresses_user (user_id, is_default)
    ) ENGINE=InnoDB
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS stock_alerts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      product_id INT NOT NULL,
      email VARCHAR(160) NOT NULL,
      notified_at DATETIME DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_stock_alerts_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      UNIQUE KEY uq_stock_alerts_product_email (product_id, email),
      INDEX idx_stock_alerts_pending (product_id, notified_at)
    ) ENGINE=InnoDB
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(60) PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS uploads (
      id CHAR(32) PRIMARY KEY,
      user_id INT DEFAULT NULL,
      mime_type VARCHAR(40) NOT NULL,
      byte_size INT NOT NULL,
      data MEDIUMBLOB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_uploads_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      INDEX idx_uploads_user (user_id, created_at)
    ) ENGINE=InnoDB
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      actor_id INT DEFAULT NULL,
      actor_name VARCHAR(120) DEFAULT '',
      actor_email VARCHAR(160) DEFAULT '',
      action VARCHAR(64) NOT NULL,
      entity_type VARCHAR(40) NOT NULL,
      entity_id VARCHAR(64) DEFAULT NULL,
      summary VARCHAR(500) NOT NULL DEFAULT '',
      before_json TEXT DEFAULT NULL,
      after_json TEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
      INDEX idx_audit_entity (entity_type, entity_id),
      INDEX idx_audit_action (action, created_at),
      INDEX idx_audit_created (created_at)
    ) ENGINE=InnoDB
  `);
}

// The Christmas code runs 1–26 December (Vietnam time) of the current or the coming season
function christmasVoucherPeriod(now = new Date()) {
  const thisYear = now.getUTCFullYear();
  const year = now.getTime() > Date.UTC(thisYear, 11, 26, 16, 59, 59) ? thisYear + 1 : thisYear;
  return { startAt: `${year}-11-30 17:00:00`, endAt: `${year}-12-26 16:59:59` };
}

// Words outside the lists customers choose from hid these goods from the gift finder: [sku, column, old, new]
const SAMPLE_TAG_FIXES = [
  ['SP001', 'occasions', 'Sinh nhật, Lễ tốt nghiệp, Tết thiếu nhi', 'Sinh nhật, Tốt nghiệp, Tết thiếu nhi'],
  ['SP004', 'hobbies', 'Đáng yêu, tinh nghịch, gần gũi', 'Dễ thương, tinh nghịch, gần gũi'],
  ['SP006', 'recipients', 'Bạn thân, Người yêu', 'Bạn bè, Người yêu'],
  ['SP007', 'hobbies', 'Đáng  yêu, vui nhộn', 'Dễ thương, vui nhộn'],
  ['SP009', 'hobbies', 'Đáng yêu, ngộ nghĩnh, ấm áp', 'Dễ thương, ngộ nghĩnh, ấm áp'],
  ['SP010', 'recipients', 'Người thân, Ban bè', 'Người thân, Bạn bè'],
  ['SP010', 'hobbies', 'Đáng yêu, vui nhộn', 'Dễ thương, vui nhộn'],
  ['SP021', 'occasions', 'Sinh nhật, Kỷ niệm, Chúc mừng, Lễ tình nhân, Ngày nhà giáo', 'Sinh nhật, Kỷ niệm, Chúc mừng, Valentine, Ngày nhà giáo'],
  ['SP024', 'occasions', 'Sinh nhật, Tri ân', 'Sinh nhật, Cảm ơn'],
  ['SP026', 'hobbies', 'Ngọt ngào, Dễ thương, Đáng yêu, Lãng mạn', 'Ngọt ngào, Dễ thương, Lãng mạn'],
  ['SP027', 'occasions', 'Tốt nghiệp, Tri ân', 'Tốt nghiệp, Cảm ơn'],
  ['SP029', 'occasions', 'Quà cảm ơn, Kỷ niệm, 8/3, 20/10', 'Cảm ơn, Kỷ niệm, 8/3, 20/10'],
  ['SP030', 'occasions', 'Tốt nghiệp, Tri ân', 'Tốt nghiệp, Cảm ơn'],
  ['SP030', 'hobbies', 'Sang trọng, Vintage hoài cổ, Trang nhã', 'Sang trọng, Vintage, Trang nhã'],
];

async function fixSampleTags(applied) {
  const skus = [...new Set(SAMPLE_TAG_FIXES.map(([sku]) => sku))];
  const [rows] = await db.query(
    `SELECT id, sku, recipients, occasions, hobbies FROM products WHERE sku IN (${skus.map(() => '?').join(',')})`,
    skus
  );
  const bySku = new Map(rows.map((r) => [r.sku, r]));
  for (const [sku, column, from, to] of SAMPLE_TAG_FIXES) {
    const product = bySku.get(sku);
    if (product?.[column] !== from) continue;
    await db.query(`UPDATE products SET ${column} = ? WHERE id = ?`, [to, product.id]);
    applied.push(`products.${sku}.${column}(tags)`);
  }
}

async function runRuntimeMigrations({ silent = false } = {}) {
  if (env.dbClient === 'sqlite') {
    return { skipped: true, reason: 'sqlite', applied: [] };
  }

  db.initDb();
  const applied = [];

  await ensureNewTables();

  // 1. users: email_verified + expand role ENUM('customer', 'staff', 'admin')
  const userCols = await addMissingColumns(
    'users',
    [{ name: 'email_verified', ddl: 'TINYINT(1) NOT NULL DEFAULT 1 AFTER role' }],
    applied
  );
  if (userCols.has('role') && !userCols.get('role').type.includes("'staff'")) {
    await db.query(
      "ALTER TABLE users MODIFY COLUMN role ENUM('customer', 'staff', 'admin') NOT NULL DEFAULT 'customer'"
    );
    applied.push('users.role(ENUM+staff)');
  }

  // 2. email_verifications: expand purpose ENUM('REGISTER', 'RESET_PASSWORD') + safe defaults
  const evCols = await getTableColumns('email_verifications');
  if (evCols.has('purpose') && !evCols.get('purpose').type.includes("'reset_password'")) {
    await db.query(
      "ALTER TABLE email_verifications MODIFY COLUMN purpose ENUM('REGISTER', 'RESET_PASSWORD') NOT NULL DEFAULT 'REGISTER'"
    );
    applied.push('email_verifications.purpose(ENUM+RESET_PASSWORD)');
  }
  if (evCols.has('full_name') && evCols.get('full_name').defaultVal === null) {
    await db.query("ALTER TABLE email_verifications MODIFY COLUMN full_name VARCHAR(120) NOT NULL DEFAULT ''");
    applied.push('email_verifications.full_name(default)');
  }
  if (evCols.has('password_hash') && evCols.get('password_hash').defaultVal === null) {
    await db.query("ALTER TABLE email_verifications MODIFY COLUMN password_hash VARCHAR(255) NOT NULL DEFAULT ''");
    applied.push('email_verifications.password_hash(default)');
  }

  // 3. products: metadata + low_stock_threshold + gallery_images_json
  await addMissingColumns(
    'products',
    [
      { name: 'low_stock_threshold', ddl: 'INT NOT NULL DEFAULT 5 AFTER stock' },
      { name: 'material', ddl: "VARCHAR(255) DEFAULT '' AFTER dimensions" },
      { name: 'color', ddl: "VARCHAR(200) DEFAULT '' AFTER material" },
      { name: 'weight_g', ddl: 'INT NOT NULL DEFAULT 0 AFTER color' },
      { name: 'box_suggestion', ddl: "VARCHAR(350) DEFAULT '' AFTER weight_g" },
      { name: 'gallery_images_json', ddl: 'TEXT DEFAULT NULL AFTER image_url' },
    ],
    applied
  );

  // Set packaging default low-stock threshold = 15 where still default 5
  // FIX-68: only right after the column is created, otherwise every restart undoes a level of 5 chosen by the shop
  if (applied.includes('products.low_stock_threshold')) {
    await db.query("UPDATE products SET low_stock_threshold = 15 WHERE item_type IN ('box', 'card', 'wrap')");
  }

  // 4. shipping_methods: max_freeship_discount
  await addMissingColumns(
    'shipping_methods',
    [{ name: 'max_freeship_discount', ddl: 'DECIMAL(12,2) DEFAULT NULL AFTER free_shipping_threshold' }],
    applied
  );

  // 5. orders: shipping_subsidy, refund tracking, return stock pending, gift sender & delivery note
  await addMissingColumns(
    'orders',
    [
      { name: 'refund_status', ddl: "VARCHAR(24) NOT NULL DEFAULT 'NONE' AFTER payment_status" },
      { name: 'refund_amount_actual', ddl: 'DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER refund_status' },
      { name: 'refund_reference', ddl: "VARCHAR(120) DEFAULT '' AFTER refund_amount_actual" },
      { name: 'shipping_subsidy', ddl: 'DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER shipping_fee' },
      { name: 'is_gift_for_other', ddl: 'TINYINT(1) NOT NULL DEFAULT 0 AFTER hide_price' },
      { name: 'sender_name', ddl: "VARCHAR(120) DEFAULT '' AFTER is_gift_for_other" },
      { name: 'sender_phone', ddl: "VARCHAR(25) DEFAULT '' AFTER sender_name" },
      { name: 'delivery_note', ddl: "VARCHAR(300) DEFAULT '' AFTER delivery_time_slot" },
      { name: 'return_stock_pending', ddl: 'TINYINT(1) NOT NULL DEFAULT 0 AFTER stock_restored' },
    ],
    applied
  );

  // 6. payments: expand status ENUM to include PENDING_REFUND
  const payCols = await getTableColumns('payments');
  if (payCols.has('status') && !payCols.get('status').type.includes("'pending_refund'")) {
    await db.query(
      "ALTER TABLE payments MODIFY COLUMN status ENUM('PENDING', 'SUCCESS', 'FAILED', 'PENDING_REFUND', 'REFUNDED') NOT NULL DEFAULT 'PENDING'"
    );
    applied.push('payments.status(ENUM+PENDING_REFUND)');
  }
  // VARCHAR(20) rejected codes such as CANCELLED_PENDING_REFUND, so cancelling a paid order failed
  if (payCols.has('response_code') && payCols.get('response_code').type === 'varchar(20)') {
    await db.query('ALTER TABLE payments MODIFY COLUMN response_code VARCHAR(60) DEFAULT NULL');
    applied.push('payments.response_code(VARCHAR 60)');
  }

  // 7. return_requests: bank info, refund_reference, faulty/restocked item JSON
  await addMissingColumns(
    'return_requests',
    [
      { name: 'faulty_items_json', ddl: 'TEXT DEFAULT NULL AFTER reason' },
      { name: 'bank_name', ddl: "VARCHAR(120) DEFAULT '' AFTER evidence_url" },
      { name: 'bank_account', ddl: "VARCHAR(60) DEFAULT '' AFTER bank_name" },
      { name: 'bank_holder', ddl: "VARCHAR(120) DEFAULT '' AFTER bank_account" },
      { name: 'refund_reference', ddl: "VARCHAR(120) DEFAULT '' AFTER refund_amount" },
      { name: 'restocked_items_json', ddl: 'TEXT DEFAULT NULL AFTER restocked' },
    ],
    applied
  );

  // 8. reviews: combo_id, packaging_rating, image_url, edit_count, updated_at
  await addMissingColumns(
    'reviews',
    [
      { name: 'combo_id', ddl: 'INT DEFAULT NULL AFTER product_id' },
      { name: 'packaging_rating', ddl: 'TINYINT DEFAULT NULL AFTER rating' },
      { name: 'image_url', ddl: "VARCHAR(500) DEFAULT '' AFTER comment" },
      { name: 'edit_count', ddl: 'TINYINT NOT NULL DEFAULT 0 AFTER admin_reply' },
      { name: 'updated_at', ddl: 'DATETIME DEFAULT NULL AFTER created_at' },
    ],
    applied
  );

  // 9. FIX-06: LOVE15 / VIP20 were printed in the public UI. Rename the leaked seed vouchers once
  // (usage history keeps working because orders reference voucher_id).
  for (const leaked of ['LOVE15', 'VIP20']) {
    const nextCode = `${leaked.replace(/\d+$/, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const [res] = await db.query(
      "UPDATE vouchers SET code = ? WHERE code = ? AND distribution_type = 'MANUAL_CODE' AND description LIKE 'Mã bí mật%'",
      [nextCode, leaked]
    );
    if (Number(res.affectedRows || 0) > 0) applied.push(`vouchers.${leaked}(renamed)`);
  }

  // 10. FIX-33 → FIX-54: bank details for refunds, partial refunds, redelivery, replacements, combo cards, photos, wards
  for (const [table, columns] of Object.entries(SCHEMA_ADDITIONS)) {
    await addMissingColumns(table, columns, applied);
  }
  const returnCols = await getTableColumns('return_requests');
  if (returnCols.has('status') && !returnCols.get('status').type.includes("'replaced'")) {
    await db.query(
      "ALTER TABLE return_requests MODIFY COLUMN status ENUM('PENDING', 'APPROVED', 'REJECTED', 'REFUNDED', 'REPLACED') NOT NULL DEFAULT 'PENDING'"
    );
    applied.push('return_requests.status(ENUM+REPLACED)');
  }
  // A full complaint or an address change does not fit in 255 characters, and MySQL rejects longer text
  const historyCols = await getTableColumns('order_status_history');
  if (historyCols.has('location_note') && historyCols.get('location_note').type === 'varchar(255)') {
    await db.query("ALTER TABLE order_status_history MODIFY COLUMN location_note VARCHAR(800) DEFAULT ''");
    applied.push('order_status_history.location_note(VARCHAR 800)');
  }
  // Street, ward, old district and province together can be longer than the old 350 characters
  const orderCols = await getTableColumns('orders');
  if (orderCols.has('shipping_address') && orderCols.get('shipping_address').type === 'varchar(350)') {
    await db.query('ALTER TABLE orders MODIFY COLUMN shipping_address VARCHAR(600) NOT NULL');
    applied.push('orders.shipping_address(VARCHAR 600)');
  }

  // 11. FIX-53: tidy the sample data that customers can see. Each step only touches rows still holding the sample text.
  const [legacyCombos] = await db.query('SELECT id, name, recipients, occasions FROM combos ORDER BY id ASC');
  const takenNames = new Set(legacyCombos.map((c) => c.name));
  for (const combo of legacyCombos.filter((c) => LEGACY_COMBO_NAME.test(c.name))) {
    const [parts] = await db.query(
      "SELECT p.name FROM combo_items ci JOIN products p ON ci.product_id = p.id WHERE ci.combo_id = ? AND p.item_type = 'gift' ORDER BY ci.id ASC",
      [combo.id]
    );
    const name = buildComboName({ ...combo, itemNames: parts.map((p) => p.name) }, takenNames);
    await db.query('UPDATE combos SET name = ? WHERE id = ?', [name, combo.id]);
    applied.push(`combos.${combo.id}(renamed)`);
  }
  const [testVouchers] = await db.query(
    "UPDATE vouchers SET is_active = 0, is_manually_locked = 1 WHERE is_manually_locked = 0 AND (description LIKE 'Flash Voucher 1 suất duy nhất%' OR description LIKE 'Mã đã hết hạn (phục vụ kiểm thử%')"
  );
  if (Number(testVouchers.affectedRows || 0) > 0) applied.push('vouchers.test(locked)');
  const { startAt, endAt } = christmasVoucherPeriod();
  const [noel] = await db.query(
    "UPDATE vouchers SET start_at = ?, end_at = ? WHERE code = 'NOEL25K' AND start_at = '2026-01-01 00:00:00' AND end_at = '2027-12-31 23:59:59'",
    [startAt, endAt]
  );
  if (Number(noel.affectedRows || 0) > 0) applied.push('vouchers.NOEL25K(season)');
  await fixSampleTags(applied);
  if (env.nodeEnv === 'production') {
    const sampleAccounts = await lockSampleAccounts();
    applied.push(...sampleAccounts.applied);
    if (sampleAccounts.adminStillUsesSamplePassword) {
      logger.warn('admin@giftcraft.vn vẫn dùng mật khẩu mẫu Admin@123. Hãy đặt ADMIN_INITIAL_PASSWORD (từ 8 ký tự) rồi khởi động lại.');
    } else {
      const { changed, problem } = await applyAdminEmail();
      if (changed) applied.push('users.admin(email from ADMIN_EMAIL)');
      if (problem === 'taken') {
        logger.warn('ADMIN_EMAIL đang là tài khoản khách hàng nên chưa đổi được email đăng nhập admin. Hãy dùng email khác. Thư báo đơn vẫn gửi về địa chỉ này.');
      } else if (problem === 'invalid') {
        logger.warn('ADMIN_EMAIL không đúng dạng email nên chưa đổi email admin.');
      }
    }
  }

  if (!silent) {
    logger.info('Runtime MySQL migrations verified', {
      database: env.db.database,
      appliedCount: applied.length,
      applied,
    });
  }

  return { skipped: false, applied };
}

module.exports = { runRuntimeMigrations, christmasVoucherPeriod };
