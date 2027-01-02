// Columns added after the first release, listed once and applied to MySQL (migrate.js) and SQLite (db.js).
// Keep database/schema.sql in step with this file.
const SCHEMA_ADDITIONS = {
  orders: [
    { name: 'refund_bank_name', ddl: "VARCHAR(120) DEFAULT ''" },
    { name: 'refund_bank_account', ddl: "VARCHAR(60) DEFAULT ''" },
    { name: 'refund_bank_holder', ddl: "VARCHAR(120) DEFAULT ''" },
    // Money given back on a sale that still stands (faulty item, goodwill). Reports subtract exactly this amount.
    { name: 'partial_refund_amount', ddl: 'DECIMAL(12,2) NOT NULL DEFAULT 0' },
    { name: 'redelivery_count', ddl: 'INT NOT NULL DEFAULT 0' },
    { name: 'replacement_for_order_id', ddl: 'INT DEFAULT NULL' },
  ],
  order_items: [{ name: 'order_combo_id', ddl: 'INT DEFAULT NULL' }],
  order_combos: [
    { name: 'card_product_id', ddl: 'INT DEFAULT NULL' },
    { name: 'card_name', ddl: 'VARCHAR(180) DEFAULT NULL' },
    { name: 'card_cost_price', ddl: 'DECIMAL(12,2) NOT NULL DEFAULT 0' },
  ],
  combos: [{ name: 'card_product_id', ddl: 'INT DEFAULT NULL' }],
  cart_items: [{ name: 'upgrades_json', ddl: 'TEXT DEFAULT NULL' }],
  reviews: [{ name: 'image_urls_json', ddl: 'TEXT DEFAULT NULL' }],
  return_requests: [
    { name: 'evidence_urls_json', ddl: 'TEXT DEFAULT NULL' },
    { name: 'desired_resolution', ddl: "VARCHAR(20) DEFAULT ''" },
    { name: 'resolution', ddl: "VARCHAR(20) DEFAULT ''" },
    { name: 'replacement_order_id', ddl: 'INT DEFAULT NULL' },
  ],
  user_addresses: [{ name: 'ward', ddl: "VARCHAR(100) NOT NULL DEFAULT ''" }],
};

module.exports = { SCHEMA_ADDITIONS };
