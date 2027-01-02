const db = require('../../config/db');

async function findPendingVerificationForUpdate(email, purpose, exec = db) {
  const [rows] = await exec.query(
    `SELECT * FROM email_verifications
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [email, purpose]
  );
  return rows[0] || null;
}

async function findLatestPendingVerification(email, purpose, exec = db) {
  const [rows] = await exec.query(
    `SELECT id, full_name, last_sent_at FROM email_verifications
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    [email, purpose]
  );
  return rows[0] || null;
}

async function updateVerificationAttempts(id, attempts, exec = db) {
  await exec.query('UPDATE email_verifications SET attempts = ? WHERE id = ?', [attempts, id]);
}

async function consumePendingVerifications(email, purpose, consumedAtSql, exec = db) {
  await exec.query(
    `UPDATE email_verifications SET consumed_at = ?
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL`,
    [consumedAtSql, email, purpose]
  );
}

async function insertEmailVerification(
  { email, purpose, otpHash, fullName, passwordHash, phone, defaultAddress, maxAttempts, expiresSql, lastSentSql },
  exec = db
) {
  const [result] = await exec.query(
    `INSERT INTO email_verifications (
       email, purpose, otp_hash, full_name, password_hash, phone, default_address,
       attempts, max_attempts, expires_at, last_sent_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [email, purpose, otpHash, fullName, passwordHash, phone, defaultAddress, maxAttempts, expiresSql, lastSentSql]
  );
  return result.insertId;
}

async function refreshEmailVerification(id, { otpHash, expiresSql, lastSentSql }, exec = db) {
  await exec.query(
    `UPDATE email_verifications
     SET otp_hash = ?, attempts = 0, expires_at = ?, last_sent_at = ?
     WHERE id = ?`,
    [otpHash, expiresSql, lastSentSql, id]
  );
}

async function findUserIdByEmail(email, { forUpdate = false } = {}, exec = db) {
  const sql = forUpdate ? 'SELECT id FROM users WHERE email = ? FOR UPDATE' : 'SELECT id FROM users WHERE email = ?';
  const [rows] = await exec.query(sql, [email]);
  return rows[0] || null;
}

async function findUserForLoginByEmail(email, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, full_name, email, password_hash, phone, default_address, role, email_verified, is_locked, token_version, failed_login_attempts, locked_until FROM users WHERE email = ?',
    [email]
  );
  return rows[0] || null;
}

async function findUserForForgotPasswordByEmail(email, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, full_name, email, is_locked FROM users WHERE email = ?',
    [email]
  );
  return rows[0] || null;
}

async function findUserForResetPasswordForUpdate(email, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, is_locked, token_version FROM users WHERE email = ? FOR UPDATE',
    [email]
  );
  return rows[0] || null;
}

async function insertVerifiedCustomer({ fullName, email, passwordHash, phone, defaultAddress }, exec = db) {
  const [result] = await exec.query(
    `INSERT INTO users (full_name, email, password_hash, phone, default_address, role, email_verified, token_version)
     VALUES (?, ?, ?, ?, ?, 'customer', 1, 0)`,
    [fullName, email, passwordHash, phone || '', defaultAddress || '']
  );
  return result.insertId;
}

async function updateFailedLogin(userId, failedAttempts, lockedUntilSql, exec = db) {
  await exec.query('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?', [
    failedAttempts,
    lockedUntilSql,
    userId,
  ]);
}

async function incrementTokenVersion(userId, exec = db) {
  await exec.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [userId]);
}

async function getCustomerLoyaltyAggregates(userId, exec = db) {
  const [rows] = await exec.query(
    `SELECT COUNT(*) AS completed_orders, COALESCE(SUM(total_amount - partial_refund_amount), 0) AS total_spent
     FROM orders WHERE user_id = ? AND status = 'COMPLETED' AND is_simulated = 0 AND replacement_for_order_id IS NULL`,
    [userId]
  );
  return rows[0] || { completed_orders: 0, total_spent: 0 };
}

async function lockUserById(userId, exec = db) {
  const [rows] = await exec.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  return rows[0] || null;
}

async function listAddresses(userId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id ASC', [
    userId,
  ]);
  return rows;
}

async function clearDefaultAddresses(userId, exec = db) {
  await exec.query('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [userId]);
}

async function insertAddress(
  { userId, label, recipient_name, recipient_phone, province, district, ward, street, isDefault },
  exec = db
) {
  const [result] = await exec.query(
    `INSERT INTO user_addresses (user_id, label, recipient_name, recipient_phone, province, district, ward, street, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, label, recipient_name, recipient_phone, province, district, ward, street, isDefault ? 1 : 0]
  );
  return result.insertId;
}

async function findAddressForUpdate(id, userId, exec = db) {
  const [rows] = await exec.query('SELECT * FROM user_addresses WHERE id = ? AND user_id = ? FOR UPDATE', [id, userId]);
  return rows[0] || null;
}

async function updateAddress(
  id,
  { label, recipient_name, recipient_phone, province, district, ward, street, isDefault },
  exec = db
) {
  await exec.query(
    `UPDATE user_addresses SET label = ?, recipient_name = ?, recipient_phone = ?, province = ?, district = ?, ward = ?, street = ?, is_default = ?
     WHERE id = ?`,
    [label, recipient_name, recipient_phone, province, district, ward, street, isDefault, id]
  );
}

async function deleteAddress(id, userId, exec = db) {
  const [result] = await exec.query('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', [id, userId]);
  return result.affectedRows;
}

async function setDefaultAddressById(id, exec = db) {
  await exec.query('UPDATE user_addresses SET is_default = 1 WHERE id = ?', [id]);
}

async function updateUserProfile(userId, { fullName, phone, defaultAddress }, exec = db) {
  await exec.query('UPDATE users SET full_name = ?, phone = ?, default_address = ? WHERE id = ?', [
    fullName,
    phone,
    defaultAddress,
    userId,
  ]);
}

async function findUserProfileById(userId, exec = db) {
  const [rows] = await exec.query(
    'SELECT id, full_name, email, phone, default_address, role, email_verified FROM users WHERE id = ?',
    [userId]
  );
  return rows[0] || null;
}

async function findUserPasswordAndVersion(userId, exec = db) {
  const [rows] = await exec.query('SELECT password_hash, token_version FROM users WHERE id = ?', [userId]);
  return rows[0] || null;
}

async function updateUserPasswordAndVersion(userId, passwordHash, nextVersion, exec = db) {
  await exec.query('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', [
    passwordHash,
    nextVersion,
    userId,
  ]);
}

async function resetUserPasswordAndUnlock(userId, passwordHash, exec = db) {
  await exec.query(
    `UPDATE users
     SET password_hash = ?, token_version = token_version + 1, failed_login_attempts = 0, locked_until = NULL
     WHERE id = ?`,
    [passwordHash, userId]
  );
}

module.exports = {
  findPendingVerificationForUpdate,
  findLatestPendingVerification,
  updateVerificationAttempts,
  consumePendingVerifications,
  insertEmailVerification,
  refreshEmailVerification,
  findUserIdByEmail,
  findUserForLoginByEmail,
  findUserForForgotPasswordByEmail,
  findUserForResetPasswordForUpdate,
  insertVerifiedCustomer,
  updateFailedLogin,
  incrementTokenVersion,
  getCustomerLoyaltyAggregates,
  lockUserById,
  listAddresses,
  clearDefaultAddresses,
  insertAddress,
  findAddressForUpdate,
  updateAddress,
  deleteAddress,
  setDefaultAddressById,
  updateUserProfile,
  findUserProfileById,
  findUserPasswordAndVersion,
  updateUserPasswordAndVersion,
  resetUserPasswordAndUnlock,
};
