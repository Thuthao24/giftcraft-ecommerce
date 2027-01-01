const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, validateSafeUrl } = require('../../utils/sanitize');
const { restoreOrderStock, restoreOrderVoucher } = require('../order/order.routes');
const { notifyCustomer, createAdminNotification } = require('../../utils/orderNotifier');
const { sendAdminUrgentAlertEmail } = require('../../utils/mailer');

const router = express.Router();

const RETURN_WINDOW_HOURS = 48;
const MAX_REQUESTS_PER_ORDER = 2;
const TYPE_LABELS = { RETURN: 'đổi trả', REFUND: 'hoàn tiền', COMPLAINT: 'khiếu nại' };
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
    const bankName = sanitizePlainText(req.body.bank_name || '', { maxLength: 120 });
    const bankHolder = sanitizePlainText(req.body.bank_holder || '', { maxLength: 120 });
    const bankAccount = String(req.body.bank_account || '').replace(/[\s.-]/g, '');
    if (bankAccount && !/^\d{6,20}$/.test(bankAccount)) {
      throw new AppError(400, 'Số tài khoản ngân hàng phải gồm 6–20 chữ số.');
    }
    if ((bankAccount || bankName || bankHolder) && !(bankAccount && bankName && bankHolder)) {
      throw new AppError(400, 'Vui lòng nhập đủ tên ngân hàng, số tài khoản và chủ tài khoản.');
    }
    const faultyInput = req.body.faulty_items ?? [];
    if (!Array.isArray(faultyInput)) throw new AppError(400, 'Danh sách món bị lỗi không hợp lệ.');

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

      // FIX-24: at most 2 submissions per order, so a rejected request can be corrected once but not spammed
      const [submitted] = await tx.query('SELECT COUNT(*) AS n FROM return_requests WHERE order_id = ?', [orderId]);
      if (Number(submitted[0].n) >= MAX_REQUESTS_PER_ORDER) {
        throw new AppError(400, `Mỗi đơn chỉ được gửi tối đa ${MAX_REQUESTS_PER_ORDER} yêu cầu. Vui lòng liên hệ hotline để được hỗ trợ.`);
      }

      const faultyByProduct = new Map();
      for (const entry of faultyInput) {
        const pid = parsePositiveInt(entry?.product_id, 'ID món bị lỗi');
        const qty = Number(entry?.quantity ?? 1);
        if (!Number.isInteger(qty) || qty < 1) throw new AppError(400, 'Số lượng món bị lỗi không hợp lệ.');
        faultyByProduct.set(pid, (faultyByProduct.get(pid) || 0) + qty);
      }
      const faultyItems = [];
      if (faultyByProduct.size) {
        const ordered = await getOrderProductQuantityMap(tx, orderId);
        for (const [pid, qty] of faultyByProduct) {
          if (qty > (ordered.get(pid) || 0)) throw new AppError(400, 'Món bị lỗi không thuộc đơn hàng hoặc vượt số lượng đã mua.');
          const [p] = await tx.query('SELECT name FROM products WHERE id = ?', [pid]);
          faultyItems.push({ product_id: pid, name: p[0]?.name || `#${pid}`, quantity: qty });
        }
      }

      const [resDb] = await tx.query(
        `INSERT INTO return_requests (order_id, user_id, request_type, reason, faulty_items_json, evidence_url, bank_name, bank_account, bank_holder, status, refund_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        [
          orderId, req.user.id, requestType, reason, faultyItems.length ? JSON.stringify(faultyItems) : null, evidenceUrl,
          bankName, bankAccount, bankHolder, Number(order.total_amount),
        ]
      );
      const alert = {
        type: 'NEW_RETURN',
        title: `Yêu cầu ${TYPE_LABELS[requestType]} mới: ${order.order_code}`,
        message: reason.slice(0, 300),
        orderCode: order.order_code,
        amount: Number(order.total_amount),
      };
      await createAdminNotification(tx, { ...alert, orderId });

      await tx.query("UPDATE orders SET status = 'RETURN_REQUESTED' WHERE id = ?", [orderId]);
      await tx.query(
        'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
        [orderId, 'RETURN_REQUESTED', `Khách gửi yêu cầu ${requestType}: ${reason}`, req.user.id]
      );

      return { id: resDb.insertId, alert };
    });
    sendAdminUrgentAlertEmail(created.alert).catch(() => {});

    res.status(201).json({
      success: true,
      message: 'Đã tiếp nhận yêu cầu đổi trả/khiếu nại. Quản trị viên sẽ kiểm tra và phản hồi.',
      data: { id: created.id },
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

async function getOrderProductQuantityMap(tx, orderId) {
  const qtyMap = new Map();
  const addQty = (pid, qty) => {
    const id = Number(pid);
    const q = Number(qty || 0);
    if (id > 0 && q > 0) {
      qtyMap.set(id, (qtyMap.get(id) || 0) + q);
    }
  };

  const [singleItems] = await tx.query('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const it of singleItems) {
    addQty(it.product_id, it.quantity);
  }

  const [boxes] = await tx.query('SELECT * FROM order_gift_boxes WHERE order_id = ?', [orderId]);
  for (const b of boxes) {
    const boxQty = Number(b.quantity || 1);
    for (const pid of [b.box_product_id, b.card_product_id, b.wrap_product_id].filter(Boolean)) {
      addQty(pid, boxQty);
    }
    const [boxItems] = await tx.query(
      'SELECT product_id, quantity FROM order_gift_box_items WHERE order_gift_box_id = ?',
      [b.id]
    );
    for (const bi of boxItems) {
      addQty(bi.product_id, Number(bi.quantity) * boxQty);
    }
  }

  const [orderCombos] = await tx.query('SELECT id, combo_id, quantity FROM order_combos WHERE order_id = ?', [orderId]);
  for (const oc of orderCombos) {
    let [cItems] = await tx.query('SELECT product_id, quantity FROM order_combo_items WHERE order_combo_id = ?', [oc.id]);
    if (!cItems.length) {
      [cItems] = await tx.query('SELECT product_id, quantity FROM combo_items WHERE combo_id = ?', [oc.combo_id]);
    }
    for (const ci of cItems) {
      addQty(ci.product_id, Number(ci.quantity) * Number(oc.quantity));
    }
  }

  return qtyMap;
}

// UC25: Admin list all return/complaint requests
router.get('/admin', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const whereSql = String(req.query.include_simulated || '0') === '1' ? '' : 'WHERE o.is_simulated = 0';
    const [rows] = await db.query(
      `SELECT rr.*, o.order_code, o.total_amount, o.payment_method, o.payment_status, o.refund_status, o.is_simulated, u.full_name, u.email, u.phone
       FROM return_requests rr
       JOIN orders o ON rr.order_id = o.id
       JOIN users u ON rr.user_id = u.id
       ${whereSql}
       ORDER BY rr.id DESC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC25: Admin 2-step strict return workflow (PENDING -> APPROVED/REJECTED; APPROVED -> REFUNDED/REJECTED; FIX-05 item-level restock & refund sync)
router.patch('/admin/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID yêu cầu đổi trả');
    const { status, restock_items = false, refund_amount } = req.body;
    const admin_note = sanitizePlainText(req.body.admin_note || '', { maxLength: 500 });
    const refundRefInput =
      req.body.refund_reference !== undefined
        ? sanitizePlainText(req.body.refund_reference || '', { maxLength: 120 })
        : undefined;
    if (!['APPROVED', 'REJECTED', 'REFUNDED'].includes(status)) {
      throw new AppError(400, 'Trạng thái xử lý không hợp lệ (APPROVED, REJECTED, REFUNDED).');
    }

    const resultData = await db.withTransaction(async (tx) => {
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
      if (refund_amount !== undefined && refund_amount !== null && String(refund_amount).trim() !== '') {
        const parsed = Number(refund_amount);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > Number(order.total_amount)) {
          throw new AppError(400, `Số tiền hoàn phải nằm trong khoảng 1đ đến ${Number(order.total_amount).toLocaleString('vi-VN')}đ.`);
        }
        nextRefundAmount = parsed;
      }

      const nextRefundReference = refundRefInput !== undefined ? refundRefInput : String(reqRow.refund_reference || '');
      let restocked = Number(reqRow.restocked);
      let nextRestockedItemsJson = reqRow.restocked_items_json ?? null;
      let restockedItemsList = [];

      if (status === 'REFUNDED') {
        if (order.payment_status !== 'PAID') {
          throw new AppError(400, 'Chỉ có thể xác nhận hoàn tiền cho đơn hàng đã thanh toán (PAID).');
        }

        // Validate & process item-level restock array OR legacy boolean restock_items
        if (Array.isArray(restock_items)) {
          const orderQtyMap = await getOrderProductQuantityMap(tx, reqRow.order_id);
          const mergedRestock = new Map();
          for (const entry of restock_items) {
            if (!entry || typeof entry !== 'object') {
              throw new AppError(400, 'Danh sách sản phẩm nhập kho (restock_items) không hợp lệ.');
            }
            const pid = parsePositiveInt(entry.product_id, 'ID sản phẩm nhập kho');
            const qty = Number(entry.quantity ?? 0);
            if (!Number.isInteger(qty) || qty < 0) {
              throw new AppError(400, 'Số lượng nhập kho từng món phải là số nguyên >= 0.');
            }
            if (qty === 0) continue;
            mergedRestock.set(pid, (mergedRestock.get(pid) || 0) + qty);
          }

          for (const [pid, qty] of mergedRestock.entries()) {
            const orderedQty = orderQtyMap.get(pid) || 0;
            if (orderedQty <= 0) {
              throw new AppError(400, `Sản phẩm ID ${pid} không thuộc đơn hàng này nên không thể nhập lại kho.`);
            }
            if (qty > orderedQty) {
              throw new AppError(400, `Số lượng nhập kho sản phẩm ID ${pid} (${qty}) vượt quá số lượng trong đơn (${orderedQty}).`);
            }
          }

          restockedItemsList = Array.from(mergedRestock.entries()).map(([product_id, quantity]) => ({
            product_id,
            quantity,
          }));

          if (!restocked && restockedItemsList.length > 0) {
            for (const item of restockedItemsList) {
              await tx.query('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.product_id]);
              await tx.query(
                'INSERT INTO inventory_logs (product_id, change_qty, reason, ref_order_id, actor_id) VALUES (?, ?, ?, ?, ?)',
                [item.product_id, item.quantity, `Nhập lại kho từng món sau khi kiểm tra hàng hoàn #${id}`, reqRow.order_id, req.user.id]
              );
            }
            await tx.query('UPDATE orders SET stock_restored = 1 WHERE id = ?', [reqRow.order_id]);
            restocked = 1;
          }
          nextRestockedItemsJson = JSON.stringify(restockedItemsList);
        } else if (restock_items === true && !restocked) {
          const orderQtyMap = await getOrderProductQuantityMap(tx, reqRow.order_id);
          await restoreOrderStock(tx, reqRow.order_id, `Nhập lại kho sau khi kiểm tra hàng hoàn #${id}`, req.user.id, { restoreVoucher: false });
          restocked = 1;
          restockedItemsList = Array.from(orderQtyMap.entries()).map(([product_id, quantity]) => ({
            product_id,
            quantity,
          }));
          nextRestockedItemsJson = JSON.stringify(restockedItemsList);
        }

        // FIX-22: refunded orders no longer count against the customer's voucher limit
        await restoreOrderVoucher(tx, order);
        await tx.query(
          `UPDATE orders
           SET status = 'REFUNDED',
               payment_status = 'REFUNDED',
               refund_status = 'REFUNDED',
               refund_amount_actual = ?,
               refund_reference = ?
           WHERE id = ?`,
          [nextRefundAmount, nextRefundReference, reqRow.order_id]
        );
        await tx.query(
          "UPDATE payments SET status = 'REFUNDED', response_code = 'RETURN_REFUND' WHERE order_id = ? AND status IN ('SUCCESS', 'PENDING_REFUND')",
          [reqRow.order_id]
        );
        await tx.query(
          'INSERT INTO order_status_history (order_id, status, location_note, changed_by) VALUES (?, ?, ?, ?)',
          [
            reqRow.order_id,
            'REFUNDED',
            `Hoàn tiền ${nextRefundAmount.toLocaleString('vi-VN')}đ${nextRefundReference ? ` (Mã GD: ${nextRefundReference})` : ''}: ${admin_note || 'Đã kiểm hàng hoàn & xử lý khiếu nại'}`,
            req.user.id,
          ]
        );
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
        'UPDATE return_requests SET status = ?, refund_amount = ?, admin_note = ?, restocked = ?, refund_reference = ?, restocked_items_json = ? WHERE id = ?',
        [status, nextRefundAmount, admin_note, restocked, nextRefundReference, nextRestockedItemsJson, id]
      );

      return {
        id,
        order_id: reqRow.order_id,
        status,
        refund_amount: nextRefundAmount,
        refund_reference: nextRefundReference,
        restocked: Boolean(restocked),
        restocked_items: restockedItemsList,
      };
    });

    if (resultData.status === 'REFUNDED') notifyCustomer(resultData.order_id, 'REFUNDED');
    res.json({ success: true, message: 'Đã cập nhật xử lý khiếu nại/đổi trả.', data: resultData });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
