const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt } = require('../../utils/sanitize');
const { logAdminAudit } = require('../../utils/auditLog');
const {
  restoreOrderStock,
  restoreOrderVoucher,
  getOrderProductQuantities,
  deductStock,
  newOrderCode,
} = require('../order/order.service');
const { notifyCustomer, createAdminNotification } = require('../../utils/orderNotifier');
const { sendAdminUrgentAlertEmail } = require('../../utils/mailer');
const { parseBankDetails } = require('../../utils/bank');
const { parsePhotoUrls } = require('../../utils/photos');
const returnRepo = require('./return.repository');

const RETURN_WINDOW_HOURS = 48;
const MAX_REQUESTS_PER_ORDER = 2;
const TYPE_LABELS = { RETURN: 'đổi trả', REFUND: 'hoàn tiền', COMPLAINT: 'khiếu nại' };
const ALLOWED_RETURN_TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['REFUNDED', 'REJECTED'],
  REJECTED: [],
  REFUNDED: [],
  REPLACED: [],
};
// FIX-37: what the customer asks for, and what the shop decides
const RESOLUTIONS = {
  REFUND: 'Hoàn tiền',
  RESEND: 'Gửi bù món lỗi',
  EXCHANGE: 'Đổi món khác',
};
const APPROVED_TEXT = {
  REFUND: 'GiftCraft sẽ hoàn tiền cho bạn sau khi kiểm tra.',
  RESEND: 'GiftCraft sẽ gửi bù món lỗi, bạn không phải trả thêm tiền.',
  EXCHANGE: 'GiftCraft sẽ đổi món khác cho bạn và liên hệ về cách gửi lại món cũ.',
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

// FIX-63: the replacement never reached the customer and the goods are back (or never left), so the request is open again
const replacementFailed = (request, replacement) =>
  request.status === 'REPLACED' &&
  (replacement?.status === 'CANCELLED' ||
    (replacement?.status === 'DELIVERY_FAILED' && Number(replacement.return_stock_pending) === 0));

/** FIX-36: what the customer really paid for the faulty items, after the combo price and the voucher. */
async function estimateFaultyValue(exec, order, faultyItems) {
  const total = Number(order.total_amount);
  if (!faultyItems.length) return total;
  const value = new Map();
  const quantity = new Map();
  const add = (productId, unitPrice, qty) => {
    if (!productId) return;
    const id = Number(productId);
    value.set(id, (value.get(id) || 0) + Number(unitPrice || 0) * qty);
    quantity.set(id, (quantity.get(id) || 0) + qty);
  };

  const singles = await returnRepo.findOrderItemsPricing(order.id, exec);
  for (const it of singles) add(it.product_id, it.unit_price, Number(it.quantity));
  const boxes = await returnRepo.findOrderGiftBoxes(order.id, exec);
  for (const b of boxes) {
    const n = Number(b.quantity);
    add(b.box_product_id, b.box_price, n);
    add(b.card_product_id, b.card_fee, n);
    add(b.wrap_product_id, b.wrap_fee, n);
    const inner = await returnRepo.findOrderGiftBoxItemsPricing(b.id, exec);
    for (const it of inner) add(it.product_id, it.unit_price, Number(it.quantity) * n);
  }
  const combos = await returnRepo.findOrderCombosPricing(order.id, exec);
  for (const c of combos) {
    const inner = await returnRepo.findOrderComboItemsPricing(c.id, exec);
    const retail = inner.reduce((sum, it) => sum + Number(it.unit_price) * Number(it.quantity), 0);
    const share = retail > 0 ? Number(c.unit_price) / retail : 0;
    for (const it of inner) add(it.product_id, Number(it.unit_price) * share, Number(it.quantity) * Number(c.quantity));
  }

  const faultyQty = new Map(faultyItems.map((f) => [Number(f.product_id), Number(f.quantity)]));
  if ([...quantity].every(([id, qty]) => (faultyQty.get(id) || 0) >= qty)) return total;
  const goods = [...faultyQty].reduce((sum, [id, qty]) => sum + (quantity.get(id) ? (value.get(id) / quantity.get(id)) * qty : 0), 0);
  const paidShare = Number(order.subtotal) > 0 ? 1 - Number(order.discount_amount) / Number(order.subtotal) : 0;
  return Math.min(total, Math.max(0, Math.round(goods * paidShare)));
}

// Put back only the items the shop has checked and can sell again (true = the whole order, [] = nothing)
async function restockReturnedItems(tx, { request, restockItems, actorId }) {
  const unchanged = { restocked: Number(request.restocked), json: request.restocked_items_json ?? null, list: [] };
  if (restockItems !== true && !Array.isArray(restockItems)) return unchanged;
  const ordered = await getOrderProductQuantities(tx, request.order_id);
  if (restockItems === true) {
    if (unchanged.restocked) return unchanged;
    await restoreOrderStock(tx, request.order_id, `Nhập lại kho sau khi kiểm tra hàng hoàn #${request.id}`, actorId, {
      restoreVoucher: false,
    });
    const list = Array.from(ordered, ([product_id, quantity]) => ({ product_id, quantity }));
    return { restocked: 1, json: JSON.stringify(list), list };
  }

  const merged = new Map();
  for (const entry of restockItems) {
    const pid = parsePositiveInt(entry?.product_id, 'ID sản phẩm nhập kho');
    const qty = Number(entry.quantity ?? 0);
    if (!Number.isInteger(qty) || qty < 0) throw new AppError(400, 'Số lượng nhập kho từng món phải là số nguyên >= 0.');
    if (qty > 0) merged.set(pid, (merged.get(pid) || 0) + qty);
  }
  for (const [pid, qty] of merged) {
    const orderedQty = ordered.get(pid) || 0;
    if (!orderedQty) throw new AppError(400, `Sản phẩm ID ${pid} không thuộc đơn hàng này nên không thể nhập lại kho.`);
    if (qty > orderedQty) {
      throw new AppError(400, `Số lượng nhập kho sản phẩm ID ${pid} (${qty}) vượt quá số lượng trong đơn (${orderedQty}).`);
    }
  }
  const list = Array.from(merged, ([product_id, quantity]) => ({ product_id, quantity }));
  if (unchanged.restocked || !list.length) return { restocked: unchanged.restocked, json: JSON.stringify(list), list };
  for (const item of list) {
    await returnRepo.addProductStock(item.product_id, item.quantity, tx);
    await returnRepo.insertInventoryLog(
      {
        productId: item.product_id,
        changeQty: item.quantity,
        reason: `Nhập lại kho từng món sau khi kiểm tra hàng hoàn #${request.id}`,
        refOrderId: request.order_id,
        actorId,
      },
      tx
    );
  }
  await returnRepo.markOrderStockRestored(request.order_id, tx);
  return { restocked: 1, json: JSON.stringify(list), list };
}

// UC14: Customer submit return / complaint request (AUD-06 Fixed: Transactional + 48h window + No duplicate active requests + No premature restock!)
async function createReturnRequest({ body, user }) {
  const orderId = parsePositiveInt(body.order_id, 'Mã đơn hàng');
  const requestType = ['RETURN', 'REFUND', 'COMPLAINT'].includes(body.request_type) ? body.request_type : 'RETURN';
  const reason = sanitizePlainText(body.reason || '', { maxLength: 1000 });
  const photos = parsePhotoUrls(body.evidence_urls ?? body.evidence_url, 'Ảnh bằng chứng');
  const desired = body.desired_resolution ? String(body.desired_resolution) : '';
  if (desired && !RESOLUTIONS[desired]) throw new AppError(400, 'Cách xử lý mong muốn không hợp lệ.');

  if (reason.length < 5) {
    throw new AppError(400, 'Vui lòng chọn đơn hàng và mô tả lý do (ít nhất 5 ký tự).');
  }
  const bank = parseBankDetails(body, { required: desired === 'REFUND' });
  const faultyInput = body.faulty_items ?? [];
  if (!Array.isArray(faultyInput)) throw new AppError(400, 'Danh sách món bị lỗi không hợp lệ.');

  const created = await db.withTransaction(async (tx) => {
    const order = await returnRepo.lockUserOrderForReturn(orderId, user.id, tx);
    if (!order || order.status !== 'COMPLETED') {
      throw new AppError(400, 'Chỉ có thể gửi yêu cầu đổi trả/khiếu nại cho đơn hàng đã Hoàn thành của bạn.');
    }
    if (order.replacement_for_order_id && desired === 'REFUND') {
      throw new AppError(400, 'Đơn gửi bù không có tiền để hoàn. Vui lòng chọn Gửi bù hoặc Đổi món khác.');
    }

    // Enforce 48-hour return policy window from completion time
    const completedRef = order.completed_at || order.updated_at || order.created_at;
    const elapsedHours = (Date.now() - parseUtcMs(completedRef)) / 3600000;
    if (elapsedHours > RETURN_WINDOW_HOURS) {
      throw new AppError(
        400,
        `Đơn hàng đã vượt quá thời hạn đổi trả ${RETURN_WINDOW_HOURS} giờ kể từ lúc nhận hàng theo chính sách GiftCraft.`
      );
    }

    const existing = await returnRepo.findActiveByOrderId(orderId, tx);
    if (existing.length) {
      throw new AppError(409, 'Đơn hàng này đã có yêu cầu đổi trả/hoàn tiền đang xử lý hoặc đã hoàn tất.');
    }

    // FIX-24: at most 2 submissions per order, so a rejected request can be corrected once but not spammed
    const submittedCount = await returnRepo.countByOrderId(orderId, tx);
    if (submittedCount >= MAX_REQUESTS_PER_ORDER) {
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
      const ordered = await getOrderProductQuantities(tx, orderId);
      for (const [pid, qty] of faultyByProduct) {
        if (qty > (ordered.get(pid) || 0)) throw new AppError(400, 'Món bị lỗi không thuộc đơn hàng hoặc vượt số lượng đã mua.');
        const p = await returnRepo.findProductNameById(pid, tx);
        faultyItems.push({ product_id: pid, name: p?.name || `#${pid}`, quantity: qty });
      }
    }

    const insertId = await returnRepo.createReturnRequest(
      {
        orderId,
        userId: user.id,
        requestType,
        reason,
        faultyItemsJson: faultyItems.length ? JSON.stringify(faultyItems) : null,
        evidenceUrl: photos[0] || '',
        evidenceUrlsJson: photos.length ? JSON.stringify(photos) : null,
        desiredResolution: desired,
        bankName: bank.bank_name,
        bankAccount: bank.bank_account,
        bankHolder: bank.bank_holder,
        refundAmount: Number(order.total_amount),
      },
      tx
    );
    const alert = {
      type: 'NEW_RETURN',
      title: `Yêu cầu ${TYPE_LABELS[requestType]} mới: ${order.order_code}`,
      message: reason.slice(0, 300),
      orderCode: order.order_code,
      amount: Number(order.total_amount),
    };
    await createAdminNotification(tx, { ...alert, orderId });

    await returnRepo.updateOrderStatus(orderId, 'RETURN_REQUESTED', tx);
    await returnRepo.insertOrderStatusHistory(
      {
        orderId,
        status: 'RETURN_REQUESTED',
        locationNote: `Khách gửi yêu cầu ${TYPE_LABELS[requestType]}${desired ? ` (mong muốn: ${RESOLUTIONS[desired]})` : ''}: ${reason}`.slice(0, 800),
        changedBy: user.id,
      },
      tx
    );

    return { id: insertId, alert };
  });
  sendAdminUrgentAlertEmail(created.alert).catch(() => {});

  return { id: created.id };
}

async function listMyReturnRequests(userId) {
  return returnRepo.findByUserId(userId, db);
}

// FIX-54: the customer can add or correct the account until the money is sent
async function updateReturnBank({ rawId, body, user }) {
  const id = parsePositiveInt(rawId, 'ID yêu cầu đổi trả');
  const bank = parseBankDetails(body, { required: true });
  const affected = await returnRepo.updateBankDetails(
    {
      id,
      userId: user.id,
      bankName: bank.bank_name,
      bankAccount: bank.bank_account,
      bankHolder: bank.bank_holder,
    },
    db
  );
  if (!affected) throw new AppError(400, 'Yêu cầu này đã xử lý xong nên không sửa tài khoản được.');
}

// UC25: Admin list all return/complaint requests
async function listAdminReturnRequests({ includeSimulated }) {
  const rows = await returnRepo.listAdminReturnRequests(String(includeSimulated || '0') === '1', db);
  for (const row of rows) {
    row.replacement_failed = replacementFailed(row, {
      status: row.replacement_order_status,
      return_stock_pending: row.replacement_return_pending,
    });
    if (['PENDING', 'APPROVED'].includes(row.status) || row.replacement_failed) {
      row.suggested_refund = await estimateFaultyValue(db, { ...row, id: row.order_id }, JSON.parse(row.faulty_items_json || '[]'));
    }
  }
  return rows;
}

// FIX-37: a 0đ order linked to the original one, so the replacement is packed, shipped and tracked like any other parcel
async function createReplacementOrder({ rawId, body, user }) {
  const id = parsePositiveInt(rawId, 'ID yêu cầu đổi trả');
  const note = sanitizePlainText(body?.admin_note || '', { maxLength: 500 });
  const wanted = new Map();
  for (const entry of Array.isArray(body?.items) ? body.items.slice(0, 30) : []) {
    const pid = parsePositiveInt(entry?.product_id, 'Món gửi bù');
    const qty = Number(entry.quantity ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new AppError(400, 'Số lượng món gửi bù không hợp lệ.');
    wanted.set(pid, (wanted.get(pid) || 0) + qty);
  }
  if (!wanted.size) throw new AppError(400, 'Vui lòng chọn ít nhất một món để gửi cho khách.');
  const day = String(body?.delivery_date || '');
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new AppError(400, 'Ngày giao không hợp lệ.');

  const created = await db.withTransaction(async (tx) => {
    const request = await returnRepo.lockById(id, tx);
    if (!request) throw new AppError(404, 'Không tìm thấy yêu cầu đổi trả.');
    const previous = await returnRepo.findReplacementOrderStatus(request.replacement_order_id, tx);
    if (request.status !== 'APPROVED' && !replacementFailed(request, previous)) {
      throw new AppError(
        400,
        previous?.status === 'DELIVERY_FAILED'
          ? 'Đơn gửi bù trước đang chờ nhận hàng về kho. Hãy hẹn giao lại, hoặc xác nhận đã nhận hàng về rồi mới tạo đơn mới.'
          : 'Chỉ tạo đơn gửi bù cho yêu cầu đã duyệt và chưa xử lý xong.'
      );
    }
    const order = await returnRepo.lockOrderById(request.order_id, tx);
    const code = newOrderCode();
    const replacementOrderId = await returnRepo.createReplacementOrder(
      {
        orderCode: code,
        userId: order.user_id,
        paymentMethod: order.payment_method,
        shippingMethodId: order.shipping_method_id,
        shippingMethodName: order.shipping_method_name,
        recipientName: order.recipient_name,
        recipientPhone: order.recipient_phone,
        shippingAddress: order.shipping_address,
        hidePrice: order.hide_price,
        deliveryHub: order.delivery_hub,
        deliveryDate: day || null,
        deliveryTimeSlot: sanitizePlainText(body?.delivery_time_slot || '', { maxLength: 40 }) || null,
        isGiftForOther: order.is_gift_for_other,
        senderName: order.sender_name,
        senderPhone: order.sender_phone,
        deliveryNote: `Đơn gửi bù cho ${order.order_code}`,
        isSimulated: order.is_simulated,
        replacementForOrderId: order.id,
      },
      tx
    );
    for (const [pid, qty] of wanted) {
      const product = await returnRepo.findProductNameAndCostById(pid, tx);
      if (!product) throw new AppError(404, 'Món gửi bù không tồn tại.');
      await deductStock(tx, pid, qty, `Gửi bù ${code} cho đơn ${order.order_code}`, replacementOrderId, user.id);
      await returnRepo.insertReplacementOrderItem(
        {
          orderId: replacementOrderId,
          productId: pid,
          productName: product.name,
          unitCostPrice: Number(product.cost_price || 0),
          quantity: qty,
        },
        tx
      );
    }
    await returnRepo.insertOrderStatusHistory(
      {
        orderId: replacementOrderId,
        status: 'CONFIRMED',
        locationNote: `Đơn gửi bù 0đ cho đơn ${order.order_code}.`,
        changedBy: user.id,
      },
      tx
    );

    const stock = await restockReturnedItems(tx, { request, restockItems: body?.restock_items, actorId: user.id });
    await returnRepo.markReplaced(
      {
        id,
        replacementOrderId,
        adminNote: note || request.admin_note,
        restocked: stock.restocked,
        restockedItemsJson: stock.json,
      },
      tx
    );
    if (order.status === 'REFUNDING') {
      await returnRepo.updateOrderStatus(order.id, 'COMPLETED', tx);
      await returnRepo.insertOrderStatusHistory(
        {
          orderId: order.id,
          status: 'COMPLETED',
          locationNote: `Đã tạo đơn gửi bù ${code}, khách không phải trả thêm tiền.`,
          changedBy: user.id,
        },
        tx
      );
    }
    return { order_id: order.id, replacement_order_id: replacementOrderId, replacement_order_code: code };
  });

  notifyCustomer(created.order_id, 'REPLACEMENT', { replacementCode: created.replacement_order_code });
  await logAdminAudit({
    actor: user,
    action: 'RETURN_REPLACED',
    entityType: 'return',
    entityId: id,
    summary: `Tạo đơn gửi bù 0đ ${created.replacement_order_code}`,
  });
  return created;
}

// UC25: Admin 2-step strict return workflow (PENDING -> APPROVED/REJECTED; APPROVED -> REFUNDED/REJECTED; FIX-05 item-level restock & refund sync)
async function processAdminReturnRequest({ rawId, body, user }) {
  const id = parsePositiveInt(rawId, 'ID yêu cầu đổi trả');
  const { status, restock_items = false, refund_amount } = body;
  const admin_note = sanitizePlainText(body.admin_note || '', { maxLength: 500 });
  const refundRefInput =
    body.refund_reference !== undefined
      ? sanitizePlainText(body.refund_reference || '', { maxLength: 120 })
      : undefined;
  if (body.resolution !== undefined && !RESOLUTIONS[body.resolution]) {
    throw new AppError(400, 'Cách xử lý không hợp lệ.');
  }
  if (!['APPROVED', 'REJECTED', 'REFUNDED'].includes(status)) {
    throw new AppError(400, 'Trạng thái xử lý không hợp lệ (APPROVED, REJECTED, REFUNDED).');
  }

  const resultData = await db.withTransaction(async (tx) => {
    const reqRow = await returnRepo.lockById(id, tx);
    if (!reqRow) throw new AppError(404, 'Không tìm thấy yêu cầu đổi trả.');

    if (reqRow.status === 'REFUNDED') {
      throw new AppError(409, 'Yêu cầu này đã được hoàn tiền trước đó (chống hoàn tiền lặp).');
    }
    const previous = await returnRepo.findReplacementOrderStatus(reqRow.replacement_order_id, tx);
    const refundInstead = status === 'REFUNDED' && replacementFailed(reqRow, previous);
    const allowedNext = ALLOWED_RETURN_TRANSITIONS[reqRow.status] || [];
    if (!allowedNext.includes(status) && !refundInstead) {
      throw new AppError(
        400,
        'Yêu cầu này không còn ở bước phù hợp để xử lý như vậy. Cần duyệt yêu cầu trước, rồi mới hoàn tiền hoặc gửi bù.'
      );
    }

    const order = await returnRepo.lockOrderById(reqRow.order_id, tx);
    if (!order) throw new AppError(404, 'Không tìm thấy đơn hàng liên quan.');

    const resolution = status === 'REFUNDED' ? 'REFUND' : body.resolution || reqRow.resolution || reqRow.desired_resolution || 'REFUND';
    let nextRefundAmount = Number(reqRow.refund_amount || order.total_amount);
    if (refund_amount !== undefined && refund_amount !== null && String(refund_amount).trim() !== '') {
      const parsed = Number(refund_amount);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > Number(order.total_amount)) {
        throw new AppError(400, `Số tiền hoàn phải nằm trong khoảng 1đ đến ${Number(order.total_amount).toLocaleString('vi-VN')}đ.`);
      }
      nextRefundAmount = parsed;
    }

    const nextRefundReference = refundRefInput !== undefined ? refundRefInput : String(reqRow.refund_reference || '');
    let stock = { restocked: Number(reqRow.restocked), json: reqRow.restocked_items_json ?? null, list: [] };

    if (status === 'REFUNDED') {
      if (order.replacement_for_order_id) {
        throw new AppError(400, 'Đơn gửi bù 0đ không có tiền để hoàn. Vui lòng chọn Gửi bù hoặc Đổi món.');
      }
      if (order.payment_status !== 'PAID') {
        throw new AppError(400, 'Chỉ có thể xác nhận hoàn tiền cho đơn hàng đã thanh toán.');
      }

      stock = await restockReturnedItems(tx, { request: reqRow, restockItems: restock_items, actorId: user.id });

      // FIX-36: giving back part of the money keeps the sale; only a full refund cancels it and returns the voucher
      // FIX-73: paying back all the goods cancels the sale too, even when the shop keeps the delivery fee
      const total = Number(order.total_amount);
      const goodsPaid = Math.max(0, Number(order.subtotal) - Number(order.discount_amount));
      const isFullRefund = nextRefundAmount >= total || (goodsPaid > 0 && nextRefundAmount >= goodsPaid);
      const keptShipping = isFullRefund ? total - nextRefundAmount : 0;
      if (isFullRefund) {
        // FIX-61: this pays back the sale. A second payment made by mistake is a separate debt and stays in the refund queue.
        const payments = await returnRepo.findPaymentStatusesByOrderId(reqRow.order_id, tx);
        const paidTwice = payments.some((p) => p.status === 'SUCCESS') && payments.some((p) => p.status === 'PENDING_REFUND');
        await restoreOrderVoucher(tx, order);
        await returnRepo.markOrderFullRefunded(
          {
            orderId: reqRow.order_id,
            refundStatus: paidTwice ? 'PENDING_REFUND' : 'REFUNDED',
            refundAmount: nextRefundAmount,
            refundReference: nextRefundReference,
          },
          tx
        );
        await returnRepo.markPaymentsReturnRefunded(reqRow.order_id, paidTwice, tx);
      } else {
        await returnRepo.markOrderPartialRefunded(
          { orderId: reqRow.order_id, refundAmount: nextRefundAmount, refundReference: nextRefundReference },
          tx
        );
      }
      await returnRepo.insertOrderStatusHistory(
        {
          orderId: reqRow.order_id,
          status: isFullRefund ? 'REFUNDED' : 'COMPLETED',
          locationNote: `${isFullRefund ? 'Hoàn tiền' : 'Hoàn một phần'} ${nextRefundAmount.toLocaleString('vi-VN')}đ${nextRefundReference ? ` (Mã GD: ${nextRefundReference})` : ''}${keptShipping > 0 ? `, giữ lại phí giao ${keptShipping.toLocaleString('vi-VN')}đ` : ''}: ${admin_note || 'Đã kiểm hàng hoàn & xử lý khiếu nại'}`,
          changedBy: user.id,
        },
        tx
      );
    } else if (status === 'APPROVED') {
      await returnRepo.updateOrderStatus(reqRow.order_id, 'REFUNDING', tx);
      await returnRepo.insertOrderStatusHistory(
        {
          orderId: reqRow.order_id,
          status: 'REFUNDING',
          locationNote: `Đã duyệt yêu cầu, cách xử lý: ${RESOLUTIONS[resolution]}.${admin_note ? ` ${admin_note}` : ''}`,
          changedBy: user.id,
        },
        tx
      );
    } else if (status === 'REJECTED') {
      await returnRepo.updateOrderStatus(reqRow.order_id, 'COMPLETED', tx);
      await returnRepo.insertOrderStatusHistory(
        {
          orderId: reqRow.order_id,
          status: 'COMPLETED',
          locationNote: `Từ chối yêu cầu đổi trả #${id}: ${admin_note || 'Không đủ điều kiện'}`,
          changedBy: user.id,
        },
        tx
      );
    }

    await returnRepo.updateReturnRequestDecision(
      {
        id,
        status,
        resolution: status === 'REJECTED' ? '' : resolution,
        refundAmount: nextRefundAmount,
        adminNote: admin_note,
        restocked: stock.restocked,
        refundReference: nextRefundReference,
        restockedItemsJson: stock.json,
      },
      tx
    );

    return {
      id,
      order_id: reqRow.order_id,
      order_code: order.order_code,
      status,
      resolution,
      refund_amount: nextRefundAmount,
      refund_reference: nextRefundReference,
      restocked: Boolean(stock.restocked),
      restocked_items: stock.list,
    };
  });

  if (status === 'REFUNDED') notifyCustomer(resultData.order_id, 'REFUNDED', { amount: resultData.refund_amount });
  if (status === 'APPROVED') {
    notifyCustomer(resultData.order_id, 'RETURN_APPROVED', {
      reason: [APPROVED_TEXT[resultData.resolution], admin_note].filter(Boolean).join(' '),
    });
  }
  if (status === 'REJECTED') notifyCustomer(resultData.order_id, 'RETURN_REJECTED', { reason: admin_note });
  const outcome = {
    APPROVED: `Duyệt yêu cầu đổi trả (${RESOLUTIONS[resultData.resolution]})`,
    REJECTED: 'Từ chối yêu cầu đổi trả',
    REFUNDED: `Hoàn ${resultData.refund_amount.toLocaleString('vi-VN')}đ theo yêu cầu đổi trả`,
  }[status];
  await logAdminAudit({
    actor: user,
    action: `RETURN_${status}`,
    entityType: 'return',
    entityId: id,
    summary: `${outcome}, đơn ${resultData.order_code}`,
    after: {
      ...(status === 'REFUNDED' ? { refund_amount: resultData.refund_amount, refund_reference: resultData.refund_reference } : {}),
      ...(admin_note ? { admin_note } : {}),
    },
  });
  return resultData;
}

module.exports = {
  estimateFaultyValue,
  restockReturnedItems,
  createReturnRequest,
  listMyReturnRequests,
  updateReturnBank,
  listAdminReturnRequests,
  createReplacementOrder,
  processAdminReturnRequest,
};
