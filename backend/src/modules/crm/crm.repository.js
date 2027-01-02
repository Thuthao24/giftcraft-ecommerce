const db = require('../../config/db');
const { VIP, LOYAL } = require('../../utils/loyalty');

const IS_VIP = `(total_spent >= ${VIP.spent} OR completed_orders >= ${VIP.orders})`;
const IS_LOYAL = `(total_spent >= ${LOYAL.spent} OR completed_orders >= ${LOYAL.orders})`;
const TIER_CONDITIONS = {
  VIP: IS_VIP,
  'Thân thiết': `(${IS_LOYAL} AND NOT ${IS_VIP})`,
  'Khách mới': `NOT ${IS_LOYAL}`,
};

async function findCustomers({ includeSimulated, q, tier, limit, offset }, exec = db) {
  const conds = ["u.role = 'customer'"];
  const params = [];
  if (!includeSimulated) conds.push("LOWER(u.email) NOT LIKE 'sim_user_%@giftcraft.demo'");
  if (q) {
    conds.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR u.phone LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const baseSql = `FROM (
      SELECT u.id, u.full_name, u.email, u.phone, u.is_locked, u.created_at,
        COUNT(CASE WHEN o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL THEN 1 END) AS completed_orders,
        COALESCE(SUM(CASE WHEN o.status = 'COMPLETED' THEN o.total_amount - o.partial_refund_amount ELSE 0 END), 0) AS total_spent,
        MAX(o.created_at) AS last_order_at
      FROM users u
      LEFT JOIN orders o ON o.user_id = u.id ${includeSimulated ? '' : 'AND o.is_simulated = 0'}
      WHERE ${conds.join(' AND ')}
      GROUP BY u.id, u.full_name, u.email, u.phone, u.is_locked, u.created_at
    ) c ${tier ? `WHERE ${TIER_CONDITIONS[tier]}` : ''}`;

  const [countRows] = await exec.query(`SELECT COUNT(*) AS total ${baseSql}`, params);
  const [rows] = await exec.query(
    `SELECT * ${baseSql} ORDER BY total_spent DESC, completed_orders DESC, id ASC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  return {
    rows,
    total: Number(countRows[0].total),
  };
}

async function findCustomerOrders(customerId, exec = db) {
  const [rows] = await exec.query(
    `SELECT id, order_code, status, payment_method, payment_status, refund_status, total_amount, recipient_name, is_simulated, created_at
     FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
    [customerId]
  );
  return rows;
}

async function findCustomerById(customerId, exec = db) {
  const [rows] = await exec.query(
    "SELECT id, full_name, email, is_locked FROM users WHERE id = ? AND role = 'customer'",
    [customerId]
  );
  return rows[0] || null;
}

async function updateCustomerLock(customerId, isLocked, exec = db) {
  await exec.query(
    "UPDATE users SET is_locked = ?, token_version = token_version + 1 WHERE id = ? AND role = 'customer'",
    [isLocked, customerId]
  );
}

async function findStaffList(exec = db) {
  const [rows] = await exec.query(
    "SELECT id, full_name, email, phone, created_at FROM users WHERE role = 'staff' ORDER BY id ASC"
  );
  return rows;
}

async function findCustomerOrStaffByEmail(email, exec = db) {
  const [rows] = await exec.query(
    "SELECT id, full_name, email, role FROM users WHERE email = ? AND role IN ('customer', 'staff')",
    [email]
  );
  return rows[0] || null;
}

async function updateUserRole(userId, role, exec = db) {
  await exec.query(
    'UPDATE users SET role = ?, token_version = token_version + 1 WHERE id = ?',
    [role, userId]
  );
}

module.exports = {
  TIER_CONDITIONS,
  findCustomers,
  findCustomerOrders,
  findCustomerById,
  updateCustomerLock,
  findStaffList,
  findCustomerOrStaffByEmail,
  updateUserRole,
};
