const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/db');
const env = require('../config/env');

// Both passwords are printed in the README, so neither may open an account on the live site (FIX-53)
const DEMO_CUSTOMER_EMAIL = 'khachhang@giftcraft.vn';
const DEMO_CUSTOMER_PASSWORD = 'Customer@123';
const DEMO_ADMIN_EMAIL = 'admin@giftcraft.vn';
const DEMO_ADMIN_PASSWORD = 'Admin@123';

const randomPasswordHash = () => bcrypt.hash(crypto.randomBytes(24).toString('base64url'), 10);

async function findSampleAccount(email, samplePassword) {
  const [rows] = await db.query('SELECT id, password_hash FROM users WHERE email = ?', [email]);
  return rows.length > 0 && (await bcrypt.compare(samplePassword, rows[0].password_hash)) ? rows[0] : null;
}

// Runs on every production start. An account whose password was already changed is left alone.
async function lockSampleAccounts() {
  const applied = [];

  // Always inspect both khachhang@giftcraft.vn and every sim_user_%@giftcraft.demo independently
  const [demoCandidates] = await db.query(
    "SELECT id, email, password_hash FROM users WHERE email = ? OR email LIKE 'sim_user_%@giftcraft.demo'",
    [DEMO_CUSTOMER_EMAIL]
  );
  const hashMatchesSample = new Map();
  const idsToLock = [];
  for (const user of demoCandidates) {
    let matches = hashMatchesSample.get(user.password_hash);
    if (matches === undefined) {
      matches = await bcrypt.compare(DEMO_CUSTOMER_PASSWORD, user.password_hash);
      hashMatchesSample.set(user.password_hash, matches);
    }
    if (matches) idsToLock.push(user.id);
  }
  if (idsToLock.length > 0) {
    const lockedHash = await randomPasswordHash();
    const placeholders = idsToLock.map(() => '?').join(', ');
    await db.query(
      `UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id IN (${placeholders})`,
      [lockedHash, ...idsToLock]
    );
    applied.push('users.demo_customers(locked)');
  }

  const admin = await findSampleAccount(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD);
  const ownPassword = env.adminInitialPassword;
  const hasOwnPassword = Boolean(ownPassword) && ownPassword.length >= 8 && ownPassword !== DEMO_ADMIN_PASSWORD;
  if (admin && hasOwnPassword) {
    await db.query('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [await bcrypt.hash(ownPassword, 10), admin.id]);
    applied.push('users.admin(password from ADMIN_INITIAL_PASSWORD)');
  }

  return { applied, adminStillUsesSamplePassword: Boolean(admin) && !hasOwnPassword };
}

// Moves the shop's first admin account to the real address in ADMIN_EMAIL; its password and history stay the same.
async function applyAdminEmail() {
  const email = env.adminEmail;
  if (!email) return { changed: false };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { changed: false, problem: 'invalid' };
  const [admins] = await db.query("SELECT id, email FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
  if (!admins.length || String(admins[0].email).toLowerCase() === email) return { changed: false };
  const [taken] = await db.query('SELECT id, role FROM users WHERE email = ?', [email]);
  if (taken.length) return { changed: false, problem: taken[0].role === 'admin' ? undefined : 'taken' };
  await db.query('UPDATE users SET email = ? WHERE id = ?', [email, admins[0].id]);
  return { changed: true };
}

module.exports = { DEMO_CUSTOMER_PASSWORD, randomPasswordHash, lockSampleAccounts, applyAdminEmail };
