const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');

const router = express.Router();

// UC20: CRM Customer classification (VIP / Thân thiết / Mới)
router.get('/customers', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_locked, u.created_at,
        COUNT(CASE WHEN o.status = 'COMPLETED' THEN 1 END) AS completed_orders,
        COALESCE(SUM(CASE WHEN o.status = 'COMPLETED' THEN o.total_amount ELSE 0 END), 0) AS total_spent
       FROM users u
       LEFT JOIN orders o ON o.user_id = u.id
       WHERE u.role = 'customer'
       GROUP BY u.id
       ORDER BY total_spent DESC, completed_orders DESC
       LIMIT 200`
    );
    const classified = rows.map((r) => {
      const spent = Number(r.total_spent);
      const count = Number(r.completed_orders);
      let tier = 'Khách mới';
      if (spent >= 1000000 || count >= 5) tier = 'VIP';
      else if (spent >= 300000 || count >= 2) tier = 'Thân thiết';
      return { ...r, total_spent: spent, completed_orders: count, tier };
    });
    res.json({ success: true, data: classified });
  } catch (err) {
    next(err);
  }
});

// Admin lock / unlock customer account (revokes JWT immediately when locked + 404 check)
router.patch('/customers/:id/lock', requireAuth, requireRole('admin'), async (req, res, next) => {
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

module.exports = router;
