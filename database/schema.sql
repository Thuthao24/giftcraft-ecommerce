-- GiftCraft E-Commerce MySQL 8.0 Schema
-- Standardized for UC01-UC20, UC22-UC25 (T01 + T12) + Stage B Audit Hardening + Wave 1-3 Upgrades (26 Tables)

CREATE DATABASE IF NOT EXISTS giftcraft_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE giftcraft_db;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  phone VARCHAR(25) DEFAULT '',
  default_address VARCHAR(300) DEFAULT '',
  role ENUM('customer', 'staff', 'admin') NOT NULL DEFAULT 'customer',
  email_verified TINYINT(1) NOT NULL DEFAULT 1,
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  token_version INT NOT NULL DEFAULT 0,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until DATETIME DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role (role)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(300) DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(40) NOT NULL UNIQUE,
  category_id INT NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  item_type ENUM('gift', 'box', 'card', 'wrap') NOT NULL DEFAULT 'gift',
  cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  price DECIMAL(12,2) NOT NULL,
  stock INT NOT NULL DEFAULT 0,
  low_stock_threshold INT NOT NULL DEFAULT 5,
  dimensions VARCHAR(60) DEFAULT '',
  material VARCHAR(255) DEFAULT '',
  color VARCHAR(200) DEFAULT '',
  weight_g INT NOT NULL DEFAULT 0,
  box_suggestion VARCHAR(350) DEFAULT '',
  capacity_units INT NOT NULL DEFAULT 1,
  max_capacity INT NOT NULL DEFAULT 0,
  recipients VARCHAR(255) DEFAULT '',
  occasions VARCHAR(255) DEFAULT '',
  hobbies VARCHAR(255) DEFAULT '',
  image_url VARCHAR(500) DEFAULT '',
  gallery_images_json TEXT DEFAULT NULL,
  source_ref VARCHAR(300) DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id),
  CONSTRAINT chk_products_cost_price CHECK (cost_price >= 0),
  CONSTRAINT chk_products_price CHECK (price >= 0),
  CONSTRAINT chk_products_stock CHECK (stock >= 0),
  INDEX idx_products_category (category_id),
  INDEX idx_products_type_active (item_type, is_active),
  INDEX idx_products_price (price)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS combos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  price DECIMAL(12,2) NOT NULL,
  recipients VARCHAR(255) DEFAULT '',
  occasions VARCHAR(255) DEFAULT '',
  hobbies VARCHAR(255) DEFAULT '',
  image_url VARCHAR(500) DEFAULT '',
  card_product_id INT DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_combos_price CHECK (price >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS combo_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  combo_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_combo_items_combo FOREIGN KEY (combo_id) REFERENCES combos(id) ON DELETE CASCADE,
  CONSTRAINT fk_combo_items_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_combo_items_qty CHECK (quantity >= 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS vouchers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  description VARCHAR(255) DEFAULT '',
  distribution_type ENUM('CLAIMABLE', 'MANUAL_CODE') NOT NULL DEFAULT 'CLAIMABLE',
  discount_type ENUM('percent', 'fixed') NOT NULL DEFAULT 'percent',
  discount_value DECIMAL(12,2) NOT NULL,
  max_discount DECIMAL(12,2) DEFAULT NULL,
  min_order_value DECIMAL(12,2) NOT NULL DEFAULT 0,
  usage_limit INT NOT NULL DEFAULT 100,
  claimed_count INT NOT NULL DEFAULT 0,
  used_count INT NOT NULL DEFAULT 0,
  per_user_limit INT NOT NULL DEFAULT 1,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_manually_locked TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_vouchers_value CHECK (discount_value > 0),
  CONSTRAINT chk_vouchers_min_order CHECK (min_order_value >= 0),
  CONSTRAINT chk_vouchers_limits CHECK (usage_limit >= 1 AND per_user_limit >= 1),
  INDEX idx_vouchers_code_active (code, is_active)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS shipping_methods (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  zone ENUM('inner_city', 'outer_province', 'all') NOT NULL DEFAULT 'all',
  fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  free_shipping_threshold DECIMAL(12,2) NOT NULL DEFAULT 500000,
  max_freeship_discount DECIMAL(12,2) DEFAULT NULL,
  estimated_days VARCHAR(50) DEFAULT '2-3 ngày',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT chk_shipping_fee CHECK (fee >= 0 AND free_shipping_threshold >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS carts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_carts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cart_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cart_id INT NOT NULL,
  item_kind ENUM('product', 'custom_box', 'combo') NOT NULL DEFAULT 'product',
  product_id INT DEFAULT NULL,
  combo_id INT DEFAULT NULL,
  quantity INT NOT NULL DEFAULT 1,
  card_message VARCHAR(100) DEFAULT '',
  box_config_json TEXT DEFAULT NULL,
  upgrades_json TEXT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cart_items_cart FOREIGN KEY (cart_id) REFERENCES carts(id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_items_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_cart_items_combo FOREIGN KEY (combo_id) REFERENCES combos(id),
  CONSTRAINT chk_cart_items_qty CHECK (quantity >= 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_code VARCHAR(40) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  idempotency_key VARCHAR(80) DEFAULT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_CONFIRMATION',
  payment_method ENUM('COD', 'VNPAY') NOT NULL DEFAULT 'COD',
  payment_status ENUM('UNPAID', 'PAID', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'UNPAID',
  refund_status VARCHAR(24) NOT NULL DEFAULT 'NONE',
  refund_amount_actual DECIMAL(12,2) NOT NULL DEFAULT 0,
  refund_reference VARCHAR(120) DEFAULT '',
  refund_bank_name VARCHAR(120) DEFAULT '',
  refund_bank_account VARCHAR(60) DEFAULT '',
  refund_bank_holder VARCHAR(120) DEFAULT '',
  partial_refund_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  voucher_id INT DEFAULT NULL,
  voucher_code VARCHAR(40) DEFAULT NULL,
  shipping_method_id INT DEFAULT NULL,
  shipping_method_name VARCHAR(120) DEFAULT '',
  subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  shipping_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  shipping_subsidy DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  recipient_name VARCHAR(120) NOT NULL,
  recipient_phone VARCHAR(25) NOT NULL,
  shipping_address VARCHAR(600) NOT NULL,
  hide_price TINYINT(1) NOT NULL DEFAULT 0,
  is_gift_for_other TINYINT(1) NOT NULL DEFAULT 0,
  sender_name VARCHAR(120) DEFAULT '',
  sender_phone VARCHAR(25) DEFAULT '',
  delivery_hub VARCHAR(80) DEFAULT 'Ho Chi Minh',
  delivery_date VARCHAR(20) DEFAULT NULL,
  delivery_time_slot VARCHAR(40) DEFAULT NULL,
  delivery_note VARCHAR(300) DEFAULT '',
  carrier_name VARCHAR(80) DEFAULT NULL,
  tracking_code VARCHAR(80) DEFAULT NULL,
  stock_restored TINYINT(1) NOT NULL DEFAULT 0,
  return_stock_pending TINYINT(1) NOT NULL DEFAULT 0,
  redelivery_count INT NOT NULL DEFAULT 0,
  replacement_for_order_id INT DEFAULT NULL,
  is_simulated TINYINT(1) NOT NULL DEFAULT 0,
  completed_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_orders_voucher FOREIGN KEY (voucher_id) REFERENCES vouchers(id),
  CONSTRAINT fk_orders_shipping FOREIGN KEY (shipping_method_id) REFERENCES shipping_methods(id),
  UNIQUE KEY uq_orders_user_idem (user_id, idempotency_key),
  INDEX idx_orders_user_created (user_id, created_at),
  INDEX idx_orders_status (status),
  INDEX idx_orders_status_created (status, created_at),
  INDEX idx_orders_status_completed (status, completed_at),
  INDEX idx_orders_refund_status (refund_status),
  INDEX idx_orders_simulated (is_simulated)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_vouchers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  voucher_id INT NOT NULL,
  status ENUM('SAVED', 'USED') NOT NULL DEFAULT 'SAVED',
  used_count INT NOT NULL DEFAULT 0,
  used_order_id INT DEFAULT NULL,
  claimed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  used_at DATETIME DEFAULT NULL,
  CONSTRAINT fk_uv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_uv_voucher FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE,
  CONSTRAINT fk_uv_order FOREIGN KEY (used_order_id) REFERENCES orders(id) ON DELETE SET NULL,
  UNIQUE KEY uq_user_voucher (user_id, voucher_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  product_id INT NOT NULL,
  product_name VARCHAR(180) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  quantity INT NOT NULL,
  line_total DECIMAL(12,2) NOT NULL,
  order_combo_id INT DEFAULT NULL,
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_order_items_qty CHECK (quantity >= 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_gift_boxes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  box_product_id INT NOT NULL,
  box_name VARCHAR(180) NOT NULL,
  box_price DECIMAL(12,2) NOT NULL,
  box_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  card_product_id INT DEFAULT NULL,
  card_name VARCHAR(180) DEFAULT NULL,
  card_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  card_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  card_message VARCHAR(100) DEFAULT '',
  wrap_product_id INT DEFAULT NULL,
  wrap_name VARCHAR(180) DEFAULT NULL,
  wrap_fee DECIMAL(12,2) NOT NULL DEFAULT 0,
  wrap_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  quantity INT NOT NULL DEFAULT 1,
  total_box_price DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_ogb_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ogb_box FOREIGN KEY (box_product_id) REFERENCES products(id),
  CONSTRAINT fk_ogb_card FOREIGN KEY (card_product_id) REFERENCES products(id),
  CONSTRAINT fk_ogb_wrap FOREIGN KEY (wrap_product_id) REFERENCES products(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_gift_box_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_gift_box_id INT NOT NULL,
  product_id INT NOT NULL,
  product_name VARCHAR(180) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  quantity INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_ogbi_box FOREIGN KEY (order_gift_box_id) REFERENCES order_gift_boxes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ogbi_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_combos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  combo_id INT NOT NULL,
  combo_name VARCHAR(180) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  card_message VARCHAR(100) DEFAULT '',
  line_total DECIMAL(12,2) NOT NULL,
  card_product_id INT DEFAULT NULL,
  card_name VARCHAR(180) DEFAULT NULL,
  card_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  CONSTRAINT fk_oc_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_oc_combo FOREIGN KEY (combo_id) REFERENCES combos(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_combo_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_combo_id INT NOT NULL,
  product_id INT NOT NULL,
  product_name VARCHAR(180) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit_cost_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  quantity INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_oci_combo FOREIGN KEY (order_combo_id) REFERENCES order_combos(id) ON DELETE RESTRICT,
  CONSTRAINT fk_oci_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  txn_ref VARCHAR(80) NOT NULL UNIQUE,
  provider VARCHAR(40) NOT NULL DEFAULT 'VNPAY',
  amount DECIMAL(12,2) NOT NULL,
  status ENUM('PENDING', 'SUCCESS', 'FAILED', 'PENDING_REFUND', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
  provider_txn_no VARCHAR(80) DEFAULT NULL,
  response_code VARCHAR(60) DEFAULT NULL,
  raw_payload TEXT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_status_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  status VARCHAR(32) NOT NULL,
  location_note VARCHAR(800) DEFAULT '',
  changed_by INT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_osh_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_osh_actor FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_osh_order (order_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  order_id INT NOT NULL,
  product_id INT NOT NULL,
  combo_id INT DEFAULT NULL,
  rating TINYINT NOT NULL,
  packaging_rating TINYINT DEFAULT NULL,
  comment TEXT,
  image_url VARCHAR(500) DEFAULT '',
  image_urls_json TEXT DEFAULT NULL,
  status ENUM('VISIBLE', 'HIDDEN') NOT NULL DEFAULT 'VISIBLE',
  admin_reply TEXT DEFAULT NULL,
  edit_count TINYINT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT NULL,
  CONSTRAINT fk_reviews_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_reviews_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_reviews_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  UNIQUE KEY uq_review_user_order_product (user_id, order_id, product_id),
  INDEX idx_reviews_combo (combo_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS return_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  user_id INT NOT NULL,
  request_type ENUM('RETURN', 'REFUND', 'COMPLAINT') NOT NULL DEFAULT 'RETURN',
  reason TEXT NOT NULL,
  faulty_items_json TEXT DEFAULT NULL,
  evidence_url VARCHAR(500) DEFAULT '',
  evidence_urls_json TEXT DEFAULT NULL,
  desired_resolution VARCHAR(20) DEFAULT '',
  resolution VARCHAR(20) DEFAULT '',
  replacement_order_id INT DEFAULT NULL,
  bank_name VARCHAR(120) DEFAULT '',
  bank_account VARCHAR(60) DEFAULT '',
  bank_holder VARCHAR(120) DEFAULT '',
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'REFUNDED', 'REPLACED') NOT NULL DEFAULT 'PENDING',
  refund_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  refund_reference VARCHAR(120) DEFAULT '',
  admin_note TEXT DEFAULT NULL,
  restocked TINYINT(1) NOT NULL DEFAULT 0,
  restocked_items_json TEXT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_returns_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_returns_user FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_returns_order (order_id),
  INDEX idx_returns_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recommendation_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  occasion_tag VARCHAR(80) DEFAULT '',
  recipient_tag VARCHAR(80) DEFAULT '',
  hobby_tag VARCHAR(80) DEFAULT '',
  boost_score INT NOT NULL DEFAULT 20,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS inventory_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  change_qty INT NOT NULL,
  reason VARCHAR(160) NOT NULL,
  ref_order_id INT DEFAULT NULL,
  actor_id INT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_invlog_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_invlog_order FOREIGN KEY (ref_order_id) REFERENCES orders(id) ON DELETE SET NULL,
  CONSTRAINT fk_invlog_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_invlog_product (product_id, created_at)
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_addresses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  label VARCHAR(60) NOT NULL DEFAULT 'Nhà riêng',
  recipient_name VARCHAR(120) NOT NULL DEFAULT '',
  recipient_phone VARCHAR(25) NOT NULL DEFAULT '',
  province VARCHAR(100) NOT NULL DEFAULT '',
  district VARCHAR(100) NOT NULL DEFAULT '',
  ward VARCHAR(100) NOT NULL DEFAULT '',
  street VARCHAR(200) NOT NULL DEFAULT '',
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_addresses_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_addresses_user (user_id, is_default)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_alerts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  email VARCHAR(160) NOT NULL,
  notified_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_stock_alerts_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  UNIQUE KEY uq_stock_alerts_product_email (product_id, email),
  INDEX idx_stock_alerts_pending (product_id, notified_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key VARCHAR(60) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS uploads (
  id CHAR(32) PRIMARY KEY,
  user_id INT DEFAULT NULL,
  mime_type VARCHAR(40) NOT NULL,
  byte_size INT NOT NULL,
  data MEDIUMBLOB NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_uploads_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_uploads_user (user_id, created_at)
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;
