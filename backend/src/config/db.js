const mysql = require('mysql2/promise');
const env = require('./env');
const logger = require('../utils/logger');
const { SCHEMA_ADDITIONS } = require('./schemaAdditions');

let mysqlPool = null;
let sqliteDb = null;

function createSqliteSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      phone TEXT DEFAULT '',
      default_address TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'customer',
      email_verified INTEGER NOT NULL DEFAULT 1,
      is_locked INTEGER NOT NULL DEFAULT 0,
      token_version INTEGER NOT NULL DEFAULT 0,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      item_type TEXT NOT NULL DEFAULT 'gift',
      cost_price REAL NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
      price REAL NOT NULL CHECK (price >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      low_stock_threshold INTEGER NOT NULL DEFAULT 5,
      dimensions TEXT DEFAULT '',
      material TEXT DEFAULT '',
      color TEXT DEFAULT '',
      weight_g INTEGER NOT NULL DEFAULT 0,
      box_suggestion TEXT DEFAULT '',
      capacity_units INTEGER NOT NULL DEFAULT 1,
      max_capacity INTEGER NOT NULL DEFAULT 0,
      recipients TEXT DEFAULT '',
      occasions TEXT DEFAULT '',
      hobbies TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      gallery_images_json TEXT DEFAULT NULL,
      source_ref TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS combos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      price REAL NOT NULL CHECK (price >= 0),
      recipients TEXT DEFAULT '',
      occasions TEXT DEFAULT '',
      hobbies TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS combo_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      combo_id INTEGER NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1)
    );
    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      distribution_type TEXT NOT NULL DEFAULT 'CLAIMABLE',
      discount_type TEXT NOT NULL DEFAULT 'percent',
      discount_value REAL NOT NULL CHECK (discount_value > 0),
      max_discount REAL DEFAULT NULL,
      min_order_value REAL NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
      usage_limit INTEGER NOT NULL DEFAULT 100 CHECK (usage_limit >= 1),
      claimed_count INTEGER NOT NULL DEFAULT 0,
      used_count INTEGER NOT NULL DEFAULT 0,
      per_user_limit INTEGER NOT NULL DEFAULT 1 CHECK (per_user_limit >= 1),
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_manually_locked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS shipping_methods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      zone TEXT NOT NULL DEFAULT 'all',
      fee REAL NOT NULL DEFAULT 0 CHECK (fee >= 0),
      free_shipping_threshold REAL NOT NULL DEFAULT 500000 CHECK (free_shipping_threshold >= 0),
      max_freeship_discount REAL DEFAULT NULL,
      estimated_days TEXT DEFAULT '2-3 ngày',
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS carts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cart_id INTEGER NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
      item_kind TEXT NOT NULL DEFAULT 'product',
      product_id INTEGER DEFAULT NULL REFERENCES products(id),
      combo_id INTEGER DEFAULT NULL REFERENCES combos(id),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
      card_message TEXT DEFAULT '',
      box_config_json TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      idempotency_key TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION',
      payment_method TEXT NOT NULL DEFAULT 'COD',
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      refund_status TEXT NOT NULL DEFAULT 'NONE',
      refund_amount_actual REAL NOT NULL DEFAULT 0,
      refund_reference TEXT DEFAULT '',
      voucher_id INTEGER DEFAULT NULL REFERENCES vouchers(id),
      voucher_code TEXT DEFAULT NULL,
      shipping_method_id INTEGER DEFAULT NULL REFERENCES shipping_methods(id),
      shipping_method_name TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      shipping_fee REAL NOT NULL DEFAULT 0,
      shipping_subsidy REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      recipient_name TEXT NOT NULL,
      recipient_phone TEXT NOT NULL,
      shipping_address TEXT NOT NULL,
      hide_price INTEGER NOT NULL DEFAULT 0,
      is_gift_for_other INTEGER NOT NULL DEFAULT 0,
      sender_name TEXT DEFAULT '',
      sender_phone TEXT DEFAULT '',
      delivery_hub TEXT DEFAULT 'Ho Chi Minh',
      delivery_date TEXT DEFAULT NULL,
      delivery_time_slot TEXT DEFAULT NULL,
      delivery_note TEXT DEFAULT '',
      carrier_name TEXT DEFAULT NULL,
      tracking_code TEXT DEFAULT NULL,
      stock_restored INTEGER NOT NULL DEFAULT 0,
      return_stock_pending INTEGER NOT NULL DEFAULT 0,
      is_simulated INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(user_id, idempotency_key)
    );
    CREATE TABLE IF NOT EXISTS user_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'SAVED',
      used_count INTEGER NOT NULL DEFAULT 0,
      used_order_id INTEGER DEFAULT NULL REFERENCES orders(id) ON DELETE SET NULL,
      claimed_at TEXT DEFAULT (datetime('now')),
      used_at TEXT DEFAULT NULL,
      UNIQUE(user_id, voucher_id)
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost_price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL CHECK (quantity >= 1),
      line_total REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_gift_boxes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      box_product_id INTEGER NOT NULL REFERENCES products(id),
      box_name TEXT NOT NULL,
      box_price REAL NOT NULL,
      box_cost_price REAL NOT NULL DEFAULT 0,
      card_product_id INTEGER DEFAULT NULL REFERENCES products(id),
      card_name TEXT DEFAULT NULL,
      card_fee REAL NOT NULL DEFAULT 0,
      card_cost_price REAL NOT NULL DEFAULT 0,
      card_message TEXT DEFAULT '',
      wrap_product_id INTEGER DEFAULT NULL REFERENCES products(id),
      wrap_name TEXT DEFAULT NULL,
      wrap_fee REAL NOT NULL DEFAULT 0,
      wrap_cost_price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1,
      total_box_price REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_gift_box_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_gift_box_id INTEGER NOT NULL REFERENCES order_gift_boxes(id) ON DELETE RESTRICT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost_price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS order_combos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      combo_id INTEGER NOT NULL REFERENCES combos(id),
      combo_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      card_message TEXT DEFAULT '',
      line_total REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_combo_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_combo_id INTEGER NOT NULL REFERENCES order_combos(id) ON DELETE RESTRICT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost_price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      txn_ref TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'VNPAY',
      amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      provider_txn_no TEXT DEFAULT NULL,
      response_code TEXT DEFAULT NULL,
      raw_payload TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      status TEXT NOT NULL,
      location_note TEXT DEFAULT '',
      changed_by INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      order_id INTEGER NOT NULL REFERENCES orders(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      combo_id INTEGER DEFAULT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      packaging_rating INTEGER DEFAULT NULL,
      comment TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'VISIBLE',
      admin_reply TEXT DEFAULT NULL,
      edit_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT NULL,
      UNIQUE(user_id, order_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS return_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      request_type TEXT NOT NULL DEFAULT 'RETURN',
      reason TEXT NOT NULL,
      faulty_items_json TEXT DEFAULT NULL,
      evidence_url TEXT DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_account TEXT DEFAULT '',
      bank_holder TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING',
      refund_amount REAL NOT NULL DEFAULT 0,
      refund_reference TEXT DEFAULT '',
      admin_note TEXT DEFAULT NULL,
      restocked INTEGER NOT NULL DEFAULT 0,
      restocked_items_json TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS recommendation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      occasion_tag TEXT DEFAULT '',
      recipient_tag TEXT DEFAULT '',
      hobby_tag TEXT DEFAULT '',
      boost_score INTEGER NOT NULL DEFAULT 20,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS inventory_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      change_qty INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref_order_id INTEGER DEFAULT NULL REFERENCES orders(id) ON DELETE SET NULL,
      actor_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS email_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'REGISTER',
      otp_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      phone TEXT DEFAULT '',
      default_address TEXT DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      last_sent_at TEXT NOT NULL,
      consumed_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS admin_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'NEW_ORDER',
      order_id INTEGER DEFAULT NULL REFERENCES orders(id) ON DELETE CASCADE,
      order_code TEXT DEFAULT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      total_amount REAL NOT NULL DEFAULT 0,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Nhà riêng',
      recipient_name TEXT NOT NULL DEFAULT '',
      recipient_phone TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      street TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS stock_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      notified_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(product_id, email)
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      user_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT DEFAULT '',
      actor_email TEXT DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT DEFAULT NULL,
      summary TEXT NOT NULL DEFAULT '',
      before_json TEXT DEFAULT NULL,
      after_json TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  for (const [table, columns] of Object.entries(SCHEMA_ADDITIONS)) {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const col of columns) {
      if (!existing.has(col.name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

function normalizeSqlForSqlite(sql) {
  return sql
    .replace(/\bFOR UPDATE\b/gi, '')
    .replace(/\bNOW\(\)/gi, "datetime('now')")
    .replace(/INSERT IGNORE INTO/gi, 'INSERT OR IGNORE INTO');
}

function sqliteExecutor(db) {
  return {
    async query(sql, params = []) {
      const normalized = normalizeSqlForSqlite(sql).trim();
      const stmt = db.prepare(normalized);
      const isSelect = /^(SELECT|WITH|PRAGMA)\b/i.test(normalized);
      if (isSelect) {
        const rows = stmt.all(...params);
        return [rows];
      }
      const res = stmt.run(...params);
      return [{ insertId: Number(res.lastInsertRowid || 0), affectedRows: Number(res.changes || 0) }];
    },
  };
}

// With the CA certificate at hand the server is always verified, whatever DB_SSL_REJECT_UNAUTHORIZED says
function sslOptions() {
  if (!env.db.ssl) return {};
  return { ssl: env.db.sslCa ? { ca: env.db.sslCa, rejectUnauthorized: true } : { rejectUnauthorized: env.db.sslRejectUnauthorized } };
}

function initDb() {
  if (env.dbClient === 'sqlite') {
    if (!sqliteDb) {
      const { DatabaseSync } = require('node:sqlite');
      sqliteDb = new DatabaseSync(env.sqlitePath);
      createSqliteSchema(sqliteDb);
      logger.info('SQLite database initialized (test/local fallback mode)', { path: env.sqlitePath });
    }
    return sqliteDb;
  }
  if (!mysqlPool) {
    mysqlPool = mysql.createPool({
      host: env.db.host,
      port: env.db.port,
      user: env.db.user,
      password: env.db.password,
      database: env.db.database,
      waitForConnections: true,
      connectionLimit: env.db.connectionLimit,
      queueLimit: 0,
      connectTimeout: 10000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      decimalNumbers: true,
      timezone: 'Z',
      allowPublicKeyRetrieval: true,
      ...sslOptions(),
    });
    // NOW()/CURRENT_TIMESTAMP must match `timezone: 'Z'` above; otherwise a server running in VN time
    // reports created_at 7h in the future and the 15-minute VNPay expiry never fires.
    mysqlPool.on('connection', (conn) => {
      conn.query("SET time_zone = '+00:00'");
    });
    logger.info('MySQL connection pool initialized', {
      host: env.db.host,
      database: env.db.database,
      connectionLimit: env.db.connectionLimit,
      ssl: Boolean(env.db.ssl),
    });
  }
  return mysqlPool;
}

async function query(sql, params = []) {
  const db = initDb();
  if (env.dbClient === 'sqlite') {
    return sqliteExecutor(db).query(sql, params);
  }
  // AUD-03: Use mysql2 parameterized query() to avoid MySQL 8.0.22+ binary prepared statement ER_WRONG_ARGUMENTS on LIMIT/OFFSET
  return db.query(sql, params);
}

let sqliteTxDepth = 0;

async function withTransaction(callback) {
  const db = initDb();
  if (env.dbClient === 'sqlite') {
    const exec = sqliteExecutor(db);
    const isOuter = sqliteTxDepth === 0;
    sqliteTxDepth += 1;
    if (isOuter) db.exec('BEGIN IMMEDIATE');
    try {
      const result = await callback(exec);
      if (isOuter) db.exec('COMMIT');
      sqliteTxDepth -= 1;
      return result;
    } catch (err) {
      if (isOuter) {
        try { db.exec('ROLLBACK'); } catch (_) {}
      }
      sqliteTxDepth -= 1;
      throw err;
    }
  }

  return retryOnDeadlock(async () => {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const exec = {
        query: (sql, params = []) => conn.query(sql, params),
      };
      const result = await callback(exec);
      await conn.commit();
      return result;
    } catch (err) {
      // A dropped connection cannot roll back either; the first error is the useful one
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  });
}

// Two customers buying the same goods at the same moment can block each other. MySQL then undoes one of the two
// completely, so running that one again is safe and the customer never sees an error.
async function retryOnDeadlock(run, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      if ((err?.code !== 'ER_LOCK_DEADLOCK' && err?.errno !== 1213) || attempt >= attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.random() * 30));
    }
  }
}

async function pingDb() {
  const startedAt = Date.now();
  await query('SELECT 1 AS ok');
  return { ok: true, latencyMs: Date.now() - startedAt };
}

async function closeDb() {
  if (mysqlPool) {
    await mysqlPool.end();
    mysqlPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
}

module.exports = {
  sslOptions,
  retryOnDeadlock,
  initDb,
  query,
  withTransaction,
  pingDb,
  closeDb,
};
