const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, validateSafeUrl, dbTimeToMs } = require('../../utils/sanitize');
const { createAdminNotification } = require('../../utils/orderNotifier');
const { sendAdminUrgentAlertEmail } = require('../../utils/mailer');

const router = express.Router();

const EDIT_WINDOW_DAYS = 7;

const isStar = (n) => Number.isInteger(n) && n >= 1 && n <= 5;

function parseReviewBody(body, cur = {}) {
  const rating = Number(body.rating ?? cur.rating);
  const rawPackaging = body.packaging_rating === undefined ? cur.packaging_rating : body.packaging_rating;
  const packaging = rawPackaging === null || rawPackaging === undefined || rawPackaging === '' ? null : Number(rawPackaging);
  if (!isStar(rating) || (packaging !== null && !isStar(packaging))) {
    throw new AppError(400, 'Thông tin đánh giá không hợp lệ (số sao từ 1 đến 5).');
  }
  const imageUrl = validateSafeUrl(body.image_url ?? cur.image_url ?? '', 'Ảnh đánh giá');
  if (imageUrl.length > 500) throw new AppError(400, 'Link ảnh đánh giá quá dài.');
  return {
    rating,
    packaging_rating: packaging,
    comment: sanitizePlainText(body.comment ?? cur.comment ?? '', { maxLength: 1000 }),
    image_url: imageUrl,
  };
}

// FIX-25: ratings of 3 stars or less need a follow-up
async function alertLowRating(orderId, productId, rating, comment) {
  if (rating > 3) return;
  const [rows] = await db.query(
    'SELECT o.order_code, p.name FROM orders o JOIN products p ON p.id = ? WHERE o.id = ?',
    [productId, orderId]
  );
  const title = `Đánh giá ${rating} sao: ${rows[0].name}`;
  const message = comment || 'Khách không để lại nhận xét.';
  await createAdminNotification(db, { type: 'LOW_RATING', orderId, orderCode: rows[0].order_code, title, message });
  sendAdminUrgentAlertEmail({ type: 'LOW_RATING', title, message, orderCode: rows[0].order_code }).catch(() => {});
}

// UC06: Customer submit review (ONLY for COMPLETED order containing that product via single, custom box, or combo snapshot!)
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.body.order_id);
    const productId = Number(req.body.product_id);
    if (!orderId || !productId) throw new AppError(400, 'Thông tin đánh giá không hợp lệ.');
    const input = parseReviewBody(req.body);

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
      `SELECT oci.id, oc.combo_id FROM order_combo_items oci
       JOIN order_combos oc ON oci.order_combo_id = oc.id
       WHERE oc.order_id = ? AND oci.product_id = ?`,
      [orderId, productId]
    );
    const [inComboLegacy] = await db.query(
      `SELECT ci.id, oc.combo_id FROM order_combos oc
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
      `INSERT INTO reviews (user_id, order_id, product_id, combo_id, rating, packaging_rating, comment, image_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'VISIBLE')`,
      [
        req.user.id,
        orderId,
        productId,
        inComboSnapshot[0]?.combo_id ?? inComboLegacy[0]?.combo_id ?? null,
        input.rating,
        input.packaging_rating,
        input.comment,
        input.image_url,
      ]
    );
    await alertLowRating(orderId, productId, input.rating, input.comment);
    res.status(201).json({ success: true, message: 'Gửi đánh giá thành công.', data: { id: resDb.insertId } });
  } catch (err) {
    next(err);
  }
});

// FIX-24: Customer edits own review once within 7 days
router.put('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID đánh giá');
    const [rows] = await db.query('SELECT * FROM reviews WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy đánh giá của bạn.');
    const cur = rows[0];
    if (Number(cur.edit_count) >= 1) throw new AppError(400, 'Mỗi đánh giá chỉ được sửa 1 lần.');
    if (Date.now() - dbTimeToMs(cur.created_at) > EDIT_WINDOW_DAYS * 86400000) {
      throw new AppError(400, `Chỉ có thể sửa đánh giá trong ${EDIT_WINDOW_DAYS} ngày kể từ lúc gửi.`);
    }
    const input = parseReviewBody(req.body, cur);
    const [upd] = await db.query(
      `UPDATE reviews SET rating = ?, packaging_rating = ?, comment = ?, image_url = ?, edit_count = edit_count + 1, updated_at = NOW()
       WHERE id = ? AND edit_count = 0`,
      [input.rating, input.packaging_rating, input.comment, input.image_url, id]
    );
    if (!upd.affectedRows) throw new AppError(409, 'Đánh giá này vừa được sửa ở nơi khác.');
    if (input.rating < Number(cur.rating)) await alertLowRating(cur.order_id, cur.product_id, input.rating, input.comment);
    res.json({ success: true, message: 'Đã cập nhật đánh giá.' });
  } catch (err) {
    next(err);
  }
});

// UC06 + FIX-24: Admin/staff list reviews with star / unreplied filters (simulated orders hidden by default)
router.get('/admin', requireAuth, requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const conds = [];
    const params = [];
    if (String(req.query.include_simulated || '0') !== '1') conds.push('o.is_simulated = 0');
    if (req.query.rating) {
      const rating = Number(req.query.rating);
      if (!isStar(rating)) throw new AppError(400, 'Bộ lọc số sao không hợp lệ.');
      conds.push('r.rating = ?');
      params.push(rating);
    }
    if (req.query.max_rating) {
      const maxRating = Number(req.query.max_rating);
      if (!isStar(maxRating)) throw new AppError(400, 'Bộ lọc số sao không hợp lệ.');
      conds.push('r.rating <= ?');
      params.push(maxRating);
    }
    if (String(req.query.unreplied || '') === '1') conds.push("(r.admin_reply IS NULL OR r.admin_reply = '')");
    const fromSql = `FROM reviews r
       JOIN users u ON r.user_id = u.id
       JOIN products p ON r.product_id = p.id
       JOIN orders o ON r.order_id = o.id
       ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}`;
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit) || 20), 1), 200);
    const page = Math.max(Math.trunc(Number(req.query.page) || 1), 1);
    const [countRows] = await db.query(`SELECT COUNT(*) AS total ${fromSql}`, params);
    const [rows] = await db.query(
      `SELECT r.*, u.full_name, p.name AS product_name, o.order_code, o.is_simulated
       ${fromSql} ORDER BY r.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params
    );
    const total = Number(countRows[0].total);
    res.json({ success: true, data: rows, pagination: { total, page, limit, total_pages: Math.ceil(total / limit) } });
  } catch (err) {
    next(err);
  }
});

// UC06: Admin hide/show or reply to review (AUD-12: strict enum validation)
router.patch('/admin/:id', requireAuth, requireRole('admin', 'staff'), async (req, res, next) => {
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
