const db = require('../../config/db');

async function findByCodeForUpdate(code, exec = db) {
  const [rows] = await exec.query('SELECT * FROM vouchers WHERE code = ? FOR UPDATE', [code]);
  return rows[0] || null;
}

async function countActiveOrdersUsingVoucher(userId, voucherId, exec = db) {
  const [rows] = await exec.query(
    "SELECT COUNT(*) AS cnt FROM orders WHERE user_id = ? AND voucher_id = ? AND status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'REFUNDED') AND NOT (status = 'DELIVERY_FAILED' AND return_stock_pending = 0)",
    [userId, voucherId]
  );
  return Number(rows[0].cnt);
}

async function findUserVoucher(userId, voucherId, exec = db) {
  const [rows] = await exec.query(
    'SELECT * FROM user_vouchers WHERE user_id = ? AND voucher_id = ?',
    [userId, voucherId]
  );
  return rows[0] || null;
}

async function findPublicClaimableVouchers(exec = db) {
  const [rows] = await exec.query(
    `SELECT id, code, description, distribution_type, discount_type, discount_value, max_discount,
            min_order_value, usage_limit, claimed_count, used_count, per_user_limit, start_at, end_at, is_active, is_manually_locked
     FROM vouchers
     WHERE distribution_type = 'CLAIMABLE' AND is_active = 1 AND is_manually_locked = 0 AND used_count < usage_limit
     ORDER BY min_order_value ASC`
  );
  return rows;
}

async function findUserWalletVouchers(userId, exec = db) {
  const [rows] = await exec.query(
    `SELECT uv.id AS wallet_id, uv.status AS wallet_status, uv.used_count AS wallet_used_count, uv.claimed_at, uv.used_at,
            v.id, v.code, v.description, v.distribution_type, v.discount_type, v.discount_value,
            v.max_discount, v.min_order_value, v.usage_limit, v.claimed_count, v.used_count, v.per_user_limit,
            v.start_at, v.end_at, v.is_active, v.is_manually_locked
     FROM user_vouchers uv
     JOIN vouchers v ON uv.voucher_id = v.id
     WHERE uv.user_id = ?
     ORDER BY uv.claimed_at DESC`,
    [userId]
  );
  return rows;
}

async function findByIdForUpdate(voucherId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM vouchers WHERE id = ? FOR UPDATE', [voucherId]);
  return rows[0] || null;
}

async function incrementClaimedCountIfAvailable(voucherId, exec = db) {
  const [upd] = await exec.query(
    'UPDATE vouchers SET claimed_count = claimed_count + 1 WHERE id = ? AND is_active = 1 AND is_manually_locked = 0 AND claimed_count < usage_limit',
    [voucherId]
  );
  return Number(upd.affectedRows || 0);
}

async function insertUserVoucher(userId, voucherId, exec = db) {
  const [ins] = await exec.query(
    "INSERT INTO user_vouchers (user_id, voucher_id, status, used_count) VALUES (?, ?, 'SAVED', 0)",
    [userId, voucherId]
  );
  return ins.insertId;
}

async function findAllVouchers(exec = db) {
  const [rows] = await exec.query('SELECT * FROM vouchers ORDER BY id DESC');
  return rows;
}

async function createVoucher(
  {
    code,
    description,
    distribution_type,
    discount_type,
    discount_value,
    max_discount,
    min_order_value,
    usage_limit,
    per_user_limit,
    start_at,
    end_at,
  },
  exec = db
) {
  const [resDb] = await exec.query(
    `INSERT INTO vouchers (code, description, distribution_type, discount_type, discount_value, max_discount, min_order_value, usage_limit, claimed_count, used_count, per_user_limit, start_at, end_at, is_active, is_manually_locked)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, 0)`,
    [
      code,
      description,
      distribution_type,
      discount_type,
      discount_value,
      max_discount,
      min_order_value,
      usage_limit,
      per_user_limit,
      start_at,
      end_at,
    ]
  );
  return resDb.insertId;
}

async function findById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM vouchers WHERE id = ?', [id]);
  return rows[0] || null;
}

async function updateVoucher(
  id,
  {
    is_active,
    is_manually_locked,
    usage_limit,
    per_user_limit,
    min_order_value,
    discount_type,
    discount_value,
    max_discount,
    start_at,
    end_at,
    description,
  },
  exec = db
) {
  await exec.query(
    `UPDATE vouchers SET is_active = ?, is_manually_locked = ?, usage_limit = ?, per_user_limit = ?, min_order_value = ?,
       discount_type = ?, discount_value = ?, max_discount = ?, start_at = ?, end_at = ?, description = ? WHERE id = ?`,
    [
      is_active,
      is_manually_locked,
      usage_limit,
      per_user_limit,
      min_order_value,
      discount_type,
      discount_value,
      max_discount,
      start_at,
      end_at,
      description,
      id,
    ]
  );
}

module.exports = {
  findByCodeForUpdate,
  countActiveOrdersUsingVoucher,
  findUserVoucher,
  findPublicClaimableVouchers,
  findUserWalletVouchers,
  findByIdForUpdate,
  incrementClaimedCountIfAvailable,
  insertUserVoucher,
  findAllVouchers,
  createVoucher,
  findById,
  updateVoucher,
};
