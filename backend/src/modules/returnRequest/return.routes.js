const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, validateSafeUrl } = require('../../utils/sanitize');
const { restoreOrderStock } = require('../order/order.routes');

const router = express.Router();

const RETURN_WINDOW_HOURS = 48;
const ALLOWED_RETURN_TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['REFUNDED', 'REJECTED'],
  REJECTED: [],
  REFUNDED: [],
};

function parseUtcMs(ts) {
  if (!ts) return Date.now();
  if (ts instanceof Date) return ts.getTime();
  const str = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    return Date.parse(str.replace(' ', 'T') + 'Z');
  }
  return Date.parse(str);
}

// UC14: Customer submit return / complaint request (AUD-06 Fixed: Transactional + 48h window + No duplicate active requests + No premature restock!)
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.body.order_id, 'Mã đơn hàng');
    const requestType = ['RETURN', 'REFUND', 'COMPLAINT'].includes(req.body.request_type)
      ? req.body.request_type
      : 'RETURN';
    const reason = sanitizePlainText(req.body.reason || '', { maxLength: 1000 });
    const evidenceUrl = validateSafeUrl(req.body.evidence_url, 'Link bằng chứng');

    if (reason.length < 5) {
      throw new AppError(400, 'Vui lòng chọn đơn hàng và mô tả lý do (ít nhất 5 ký tự).');
    }

    const created = await db.withTransaction(async (tx) => {
      const [orders] = await tx.query(
        'SELECT * FROM orders WHERE id = ? AND user_id = ? FOR UPDATE',
        [orderId, req.user.id]
      );
      if (!orders.length || orders[0].status !== 'COMPLETED') {
        throw new AppError(400, 'Chỉ có thể gửi yêu cầu đổi trả/khiếu nại cho đơn hàng đã Hoàn thành của bạn.');
      }
      const order = orders[0];

      // Enforce 48-hour return policy window from completion time
      const completedRef = order.completed_at || order.updated_at || order.created_at;
      const elapsedHours = (Date.now() - parseUtcMs(completedRef)) / 3600000;
      if (elapsedHours > RETURN_WINDOW_HOURS) {
        throw new AppError(
          400,
          `Đơn hàng đã vượt quá thời hạn đổi trả ${RETURN_WINDOW_HOURS} giờ kể từ lúc nhận hàng theo chính sách GiftCraft.`
        );
      }

      const [existing] = await tx.query(
        "SELECT id FROM return_requests WHERE order_id = ? AND status IN ('PENDING', 'APPROVED', 'REFUNDED')",
        [orderId]
      );
      if (existing.length) {
        throw new AppError(409, 'Đơn hàng này đã có yêu cầu đổi trả/hoàn tiền đang xử lý hoặc đã hoàn tất.');
      }

      const [resDb] = await tx.query(
        `INSERT INTO return_requests (order_id, user_id, request_type, reason, evidence_url, status, refund_amount)
         VALUES (?, ?, ?, ?, ?, 'PENDING', ?)`,
        [orderId, req.user.id, requestType, reason, evidenceUrl, Number(order.total_amount)]
      );

      await tx.query("UPDATE orders SET status = 'RETURN_REQUESTED' WHERE id = ?", [orderId]);
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, 'RETURN_REQUESTED', `Khách gửi yêu cầu ${requestType}: ${reason}`, req.user.id]
      );

      return { id: resDb.insertId };
    });

    res.status(201).json({
      success: true,
      message: 'Đã tiếp nhận yêu cầu đổi trả/khiếu nại. Quản trị viên sẽ kiểm tra và phản hồi.',
      data: created,
    });
  } catch (err) {
    next(err);
  }
});

// Customer view own return requests
router.get('/my', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT rr.*, o.order_code FROM return_requests rr
       JOIN orders o ON rr.order_id = o.id
       WHERE rr.user_id = ? ORDER BY rr.id DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC25: Admin list all return/complaint requests
router.get('/admin', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT rr.*, o.order_code, o.total_amount, o.payment_status, u.full_name, u.email
       FROM return_requests rr
       JOIN orders o ON rr.order_id = o.id
       JOIN users u ON rr.user_id = u.id
       ORDER BY rr.id DESC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC25: Admin 2-step strict return workflow (PENDING -> APPROVED/REJECTED; APPROVED -> REFUNDED/REJECTED)
router.patch('/admin/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID yêu cầu đổi trả');
    const { status, restock_items = false, refund_amount } = req.body;
    const admin_note = sanitizePlainText(req.body.admin_note || '', { maxLength: 500 });
    if (!['APPROVED', 'REJECTED', 'REFUNDED'].includes(status)) {
      throw new AppError(400, 'Trạng thái xử lý không hợp lệ (APPROVED, REJECTED, REFUNDED).');
    }

    await db.withTransaction(async (tx) => {
      const [rows] = await tx.query('SELECT * FROM return_requests WHERE id = ? FOR UPDATE', [id]);
      if (!rows.length) throw new AppError(404, 'Không tìm thấy yêu cầu đổi trả.');
      const reqRow = rows[0];

      if (reqRow.status === 'REFUNDED') {
        throw new AppError(409, 'Yêu cầu này đã được hoàn tiền trước đó (chống hoàn tiền lặp).');
      }
      const allowedNext = ALLOWED_RETURN_TRANSITIONS[reqRow.status] || [];
      if (!allowedNext.includes(status)) {
        throw new AppError(
          400,
          `Không được phép chuyển yêu cầu đổi trả từ ${reqRow.status} sang ${status}. (Quy trình chuẩn: PENDING → APPROVED → REFUNDED)`
        );
      }

      const [ordRows] = await tx.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [reqRow.order_id]);
      if (!ordRows.length) throw new AppError(404, 'Không tìm thấy đơn hàng liên quan.');
      const order = ordRows[0];

      let nextRefundAmount = Number(reqRow.refund_amount || order.total_amount);
      if (refund_amount !== undefined && refund_amount !== null) {
        const parsed = Number(refund_amount);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > Number(order.total_amount)) {
          throw new AppError(400, `Số tiền hoàn phải nằm trong khoảng 1đ đến ${Number(order.total_amount).toLocaleString('vi-VN')}đ.`);
        }
        nextRefundAmount = parsed;
      }

      let restocked = Number(reqRow.restocked);
      if (status === 'REFUNDED') {
        if (order.payment_status !== 'PAID') {
          throw new AppError(400, 'Chỉ có thể xác nhận hoàn tiền cho đơn hàng đã thanh toán (PAID).');
        }
        await tx.query("UPDATE orders SET status = 'REFUNDED', payment_status = 'REFUNDED' WHERE id = ?", [reqRow.order_id]);
        await tx.query("UPDATE payments SET status = 'REFUNDED', response_code = 'RETURN_REFUND' WHERE order_id = ? AND status = 'SUCCESS'", [
          reqRow.order_id,
        ]);
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
          [
            reqRow.order_id,
            'REFUNDED',
            `Hoàn tiền ${nextRefundAmount.toLocaleString('vi-VN')}đ: ${admin_note || 'Đã kiểm hàng hoàn & xử lý khiếu nại'}`,
            req.user.id,
          ]
        );
        if (restock_items && !restocked) {
          await restoreOrderStock(tx, reqRow.order_id, `Nhập lại kho sau khi kiểm tra hàng hoàn #${id}`, req.user.id, { restoreVoucher: false });
          restocked = 1;
        }
      } else if (status === 'APPROVED') {
        await tx.query("UPDATE orders SET status = 'REFUNDING' WHERE id = ?", [reqRow.order_id]);
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
          [reqRow.order_id, 'REFUNDING', `Admin duyệt yêu cầu đổi trả, chờ kiểm hàng hoàn: ${admin_note || 'Đã duyệt'}`, req.user.id]
        );
      } else if (status === 'REJECTED') {
        await tx.query("UPDATE orders SET status = 'COMPLETED' WHERE id = ?", [reqRow.order_id]);
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
          [reqRow.order_id, 'COMPLETED', `Từ chối yêu cầu đổi trả #${id}: ${admin_note || 'Không đủ điều kiện'}`, req.user.id]
        );
      }

      await tx.query(
        'UPDATE return_requests SET status = ?, refund_amount = ?, admin_note = ?, restocked = ? WHERE id = ?',
        [status, nextRefundAmount, admin_note, restocked, id]
      );
    });

    res.json({ success: true, message: 'Đã cập nhật xử lý khiếu nại/đổi trả.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
