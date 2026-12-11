const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');

const router = express.Router();

// UC06: Customer submit review (ONLY for COMPLETED order containing that product via single, custom box, or combo snapshot!)
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.body.order_id);
    const productId = Number(req.body.product_id);
    const rating = Number(req.body.rating);
    const comment = sanitizePlainText(req.body.comment || '', { maxLength: 1000 });

    if (!orderId || !productId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new AppError(400, 'Thông tin đánh giá không hợp lệ (số sao từ 1 đến 5).');
    }

    const [orders] = await db.query(
      "SELECT id FROM orders WHERE id = ? AND user_id = ? AND status = 'COMPLETED'",
      [orderId, req.user.id]
    );
    if (!orders.length) {
      throw new AppError(403, 'Chỉ được đánh giá sản phẩm thuộc đơn hàng đã Hoàn thành của bạn.');
    }

    const [inSingle] = await db.query(
      'SELECT id FROM order_items WHERE order_id = ? AND product_id = ?',
      [orderId, productId]
    );
    const [inBox] = await db.query(
      `SELECT ogbi.id FROM order_gift_box_items ogbi
       JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
       WHERE ogb.order_id = ? AND ogbi.product_id = ?`,
      [orderId, productId]
    );
    const [inComboSnapshot] = await db.query(
      `SELECT oci.id FROM order_combo_items oci
       JOIN order_combos oc ON oci.order_combo_id = oc.id
       WHERE oc.order_id = ? AND oci.product_id = ?`,
      [orderId, productId]
    );
    const [inComboLegacy] = await db.query(
      `SELECT ci.id FROM order_combos oc
       JOIN combo_items ci ON oc.combo_id = ci.combo_id
       WHERE oc.order_id = ? AND ci.product_id = ?`,
      [orderId, productId]
    );
    if (!inSingle.length && !inBox.length && !inComboSnapshot.length && !inComboLegacy.length) {
      throw new AppError(403, 'Sản phẩm này không nằm trong đơn hàng đã hoàn thành của bạn.');
    }

    const [existing] = await db.query(
      'SELECT id FROM reviews WHERE user_id = ? AND order_id = ? AND product_id = ?',
      [req.user.id, orderId, productId]
    );
    if (existing.length) {
      throw new AppError(409, 'Bạn đã đánh giá sản phẩm này cho đơn hàng trên rồi.');
    }

    const [resDb] = await db.query(
      "INSERT INTO reviews (user_id, order_id, product_id, rating, comment, status) VALUES (?, ?, ?, ?, ?, 'VISIBLE')",
      [req.user.id, orderId, productId, rating, comment]
    );
    res.status(201).json({ success: true, message: 'Gửi đánh giá thành công.', data: { id: resDb.insertId } });
  } catch (err) {
    next(err);
  }
});

// UC06: Admin list all reviews
router.get('/admin', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT r.*, u.full_name, p.name AS product_name
       FROM reviews r
       JOIN users u ON r.user_id = u.id
       JOIN products p ON r.product_id = p.id
       ORDER BY r.id DESC LIMIT 200`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC06: Admin hide/show or reply to review (AUD-12: strict enum validation)
router.patch('/admin/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID đánh giá');
    const [rows] = await db.query('SELECT * FROM reviews WHERE id = ?', [id]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy đánh giá.');
    const nextStatus = req.body.status !== undefined ? String(req.body.status) : rows[0].status;
    if (!['VISIBLE', 'HIDDEN'].includes(nextStatus)) {
      throw new AppError(400, 'Trạng thái đánh giá chỉ nhận VISIBLE hoặc HIDDEN.');
    }
    const nextReply =
      req.body.admin_reply !== undefined
        ? sanitizePlainText(req.body.admin_reply, { maxLength: 1000 })
        : rows[0].admin_reply;
    await db.query('UPDATE reviews SET status = ?, admin_reply = ? WHERE id = ?', [nextStatus, nextReply, id]);
    res.json({ success: true, message: 'Cập nhật đánh giá thành công.' });
  } catch (err) {
    next(err);
  }
});

// UC06: Admin delete review (with 404 check)
router.delete('/admin/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID đánh giá');
    const [resDb] = await db.query('DELETE FROM reviews WHERE id = ?', [id]);
    if (!resDb.affectedRows) throw new AppError(404, 'Không tìm thấy đánh giá.');
    res.json({ success: true, message: 'Đã xóa đánh giá.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
