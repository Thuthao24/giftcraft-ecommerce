const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');
const { VIP, LOYAL, resolveTier } = require('../../utils/loyalty');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const IS_VIP = `(total_spent >= ${VIP.spent} OR completed_orders >= ${VIP.orders})`;
const IS_LOYAL = `(total_spent >= ${LOYAL.spent} OR completed_orders >= ${LOYAL.orders})`;
const TIER_CONDITIONS = {
  VIP: IS_VIP,
  'Thân thiết': `(${IS_LOYAL} AND NOT ${IS_VIP})`,
  'Khách mới': `NOT ${IS_LOYAL}`,
};

// UC20 + FIX-25: CRM list with search, tier filter and pagination (FIX-01 hides simulated users/orders by default)
router.get('/customers', async (req, res, next) => {
  try {
    const includeSimulated = String(req.query.include_simulated || '0') === '1';
    const q = String(req.query.q || '').trim().toLowerCase();
    const tier = String(req.query.tier || '').trim();
    if (tier && !TIER_CONDITIONS[tier]) throw new AppError(400, 'Hạng khách hàng không hợp lệ.');

    const conds = ["u.role = 'customer'"];
    const params = [];
    if (!includeSimulated) conds.push("LOWER(u.email) NOT LIKE 'sim_user_%@giftcraft.demo'");
    if (q) {
      conds.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR u.phone LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const baseSql = `FROM (
        SELECT u.id, u.full_name, u.email, u.phone, u.is_locked, u.created_at,
          COUNT(CASE WHEN o.status = 'COMPLETED' THEN 1 END) AS completed_orders,
          COALESCE(SUM(CASE WHEN o.status = 'COMPLETED' THEN o.total_amount ELSE 0 END), 0) AS total_spent,
          MAX(o.created_at) AS last_order_at
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.id ${includeSimulated ? '' : 'AND o.is_simulated = 0'}
        WHERE ${conds.join(' AND ')}
        GROUP BY u.id, u.full_name, u.email, u.phone, u.is_locked, u.created_at
      ) c ${tier ? `WHERE ${TIER_CONDITIONS[tier]}` : ''}`;

    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 20), 1), 200);
    const page = Math.max(Math.trunc(Number(req.query.page) || 1), 1);
    const [countRows] = await db.query(`SELECT COUNT(*) AS total ${baseSql}`, params);
    const [rows] = await db.query(
      `SELECT * ${baseSql} ORDER BY total_spent DESC, completed_orders DESC, id ASC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params
    );
    const total = Number(countRows[0].total);
    res.json({
      success: true,
      data: rows.map((r) => {
        const spent = Number(r.total_spent);
        const count = Number(r.completed_orders);
        return { ...r, total_spent: spent, completed_orders: count, tier: resolveTier(spent, count) };
      }),
      pagination: { total, page, limit, total_pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// FIX-25: order history of one customer
router.get('/customers/:id/orders', async (req, res, next) => {
  try {
    const customerId = parsePositiveInt(req.params.id, 'ID khách hàng');
    const [rows] = await db.query(
      `SELECT id, order_code, status, payment_method, payment_status, refund_status, total_amount, recipient_name, is_simulated, created_at
       FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
      [customerId]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// Admin lock / unlock customer account (revokes JWT immediately when locked + 404 check)
router.patch('/customers/:id/lock', async (req, res, next) => {
  try {
    const customerId = parsePositiveInt(req.params.id, 'ID khách hàng');
    const isLocked = req.body.is_locked ? 1 : 0;
    const [resDb] = await db.query(
      "UPDATE users SET is_locked = ?, token_version = token_version + 1 WHERE id = ? AND role = 'customer'",
      [isLocked, customerId]
    );
    if (!resDb.affectedRows) throw new AppError(404, 'Không tìm thấy tài khoản khách hàng.');
    res.json({ success: true, message: isLocked ? 'Đã khóa tài khoản khách hàng.' : 'Đã mở khóa tài khoản.' });
  } catch (err) {
    next(err);
  }
});

// FIX-29: packing staff accounts. Only customer <-> staff; admin accounts can never be changed here.
router.get('/staff', async (req, res, next) => {
  try {
    const [rows] = await db.query("SELECT id, full_name, email, phone, created_at FROM users WHERE role = 'staff' ORDER BY id ASC");
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

router.patch('/staff', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const role = req.body.role;
    if (!email || !['customer', 'staff'].includes(role)) {
      throw new AppError(400, 'Vui lòng nhập email tài khoản và vai trò hợp lệ (customer hoặc staff).');
    }
    // token_version++ forces a fresh login so the new role applies everywhere at once
    const [upd] = await db.query(
      "UPDATE users SET role = ?, token_version = token_version + 1 WHERE email = ? AND role IN ('customer', 'staff')",
      [role, email]
    );
    if (!upd.affectedRows) throw new AppError(404, 'Không tìm thấy tài khoản khách/nhân viên với email này.');
    res.json({ success: true, message: role === 'staff' ? 'Đã cấp quyền Nhân viên đóng gói.' : 'Đã gỡ quyền nhân viên.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
