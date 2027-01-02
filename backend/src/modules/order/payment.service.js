const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { ORDER_STATUSES, ORDER_STATUS_LABELS, PAYMENT_EXPIRE_MINUTES } = require('../../utils/stateMachine');
const vnpay = require('../../utils/vnpay');
const logger = require('../../utils/logger');
const { sendAdminUrgentAlertEmail } = require('../../utils/mailer');
const { notifyCustomer } = require('../../utils/orderNotifier');
const orderRepo = require('./order.repository');
const paymentRepo = require('./payment.repository');
const {
  parseOrderUtcMs,
  withDeadlines,
  expireUnpaidVnpayOrders,
  COD_NOT_COLLECTED_STATUSES,
  COD_COLLECTED_STATUSES,
  applyVnpayPaymentToCodOrder,
} = require('./order.service');

// FIX-55: VNPay's own server reads only RspCode/Message and keeps calling again until it gets one it knows
const IPN_ERRORS = {
  400: { RspCode: '97', Message: 'Invalid signature' },
  404: { RspCode: '01', Message: 'Order not found' },
  AMOUNT: { RspCode: '04', Message: 'Invalid amount' },
};

// UC13: VNPay Sandbox Return / IPN Callback (AUD-02 + FIX-10: Late callback goes to PENDING_REFUND queue!)
async function processVnpayCallback(query) {
  const isValidSig = vnpay.verifyReturnParams(query);
  if (!isValidSig) {
    throw new AppError(400, 'Chữ ký bảo mật VNPay không hợp lệ.');
  }

  const txnRef = String(query.vnp_TxnRef || '');
  // Money only arrived when the request and the bank transaction both report 00
  const bankStatus = String(query.vnp_TransactionStatus || '00');
  const responseCode = String(query.vnp_ResponseCode || '') === '00' ? bankStatus : String(query.vnp_ResponseCode || '');
  const providerTxnNo = String(query.vnp_TransactionNo || '');
  const vnpAmountRaw = Number(query.vnp_Amount);

  let urgentAlert = null;

  const outcome = await db.withTransaction(async (tx) => {
    const pay = await paymentRepo.findByTxnRefForUpdate(txnRef, tx);
    if (!pay) throw new AppError(404, 'Không tìm thấy giao dịch thanh toán.');

    // AUD-02: Mandatory VNPay amount verification (vnp_Amount is amount * 100)
    const expectedVnpAmount = Math.round(Number(pay.amount) * 100);
    if (!Number.isFinite(vnpAmountRaw) || vnpAmountRaw !== expectedVnpAmount) {
      throw new AppError(400, 'Số tiền thanh toán VNPay (vnp_Amount) không khớp với giá trị đơn hàng.', { code: 'AMOUNT' });
    }

    const order = await orderRepo.lockById(pay.order_id, tx);
    if (!order) throw new AppError(404, 'Không tìm thấy đơn hàng tương ứng.');

    // Idempotency: already succeeded, pending refund, or refunded.
    // FIX-31: after a switch to COD the row tracks the cash, so its status says nothing about this VNPay payment.
    const switchedToCod = order.payment_method === 'COD';
    if (pay.provider !== 'COD' && ['SUCCESS', 'REFUNDED', 'PENDING_REFUND'].includes(pay.status)) {
      return { already_processed: true, payment_status: pay.status, order };
    }

    // AUD-02 & FIX-10: Guard against Zombie Paid Order — move late payment to PENDING_REFUND queue (NEVER fake REFUNDED!)
    if (order.status !== ORDER_STATUSES.PENDING_PAYMENT) {
      if (responseCode === '00') {
        if (switchedToCod && order.payment_status === 'UNPAID' && COD_NOT_COLLECTED_STATUSES.has(order.status)) {
          const applied = await applyVnpayPaymentToCodOrder(tx, { order, pay, providerTxnNo, query });
          urgentAlert = applied.alert;
          return applied.outcome;
        }
        // FIX-33: each retry is its own transaction, so a customer could also finish two of them
        const kept = await paymentRepo.findOtherSuccessByOrderId(order.id, pay.id, tx);
        const codCollected = switchedToCod && COD_COLLECTED_STATUSES.has(order.status);
        const paidTwice = codCollected || kept.length > 0;
        await orderRepo.markOrderPaidPendingRefund(pay.order_id, tx);
        await paymentRepo.markPendingRefundLateById(
          { id: pay.id, providerTxnNo, rawPayload: JSON.stringify(query) },
          tx
        );
        if (codCollected && pay.provider === 'COD') {
          // The VNPay row now holds the payment to give back; keep a separate record of the cash the shop did collect
          await paymentRepo.createPayment(
            {
              orderId: pay.order_id,
              txnRef: `${String(pay.txn_ref).slice(0, 76)}-COD`,
              provider: 'COD',
              amount: Number(pay.amount),
              status: 'SUCCESS',
              responseCode: 'COD_PAID',
            },
            tx
          );
        }
        const notifTitle = paidTwice
          ? `Khách trả hai lần, cần hoàn VNPay ${order.order_code}`
          : `Cần hoàn tiền VNPay (trả muộn) ${order.order_code}`;
        const notifMessage = paidTwice
          ? `Đơn đã được trả tiền trước đó, VNPay lại báo thu thêm ${Number(pay.amount).toLocaleString('vi-VN')}đ (Mã GD: ${providerTxnNo || txnRef}). Vui lòng đối soát và hoàn lại khoản VNPay cho khách.`
          : `VNPay báo thu tiền muộn (Mã GD: ${providerTxnNo || txnRef}, ${Number(pay.amount).toLocaleString('vi-VN')}đ) sau khi đơn đã ở trạng thái "${ORDER_STATUS_LABELS[order.status]}". Vui lòng đối soát và hoàn tiền cho khách.`;
        await orderRepo.insertAdminNotification(
          {
            type: 'PENDING_REFUND',
            orderId: pay.order_id,
            orderCode: order.order_code,
            title: notifTitle,
            message: notifMessage,
            totalAmount: Number(pay.amount),
          },
          tx
        );
        await orderRepo.insertStatusHistory(
          {
            orderId: pay.order_id,
            status: order.status,
            locationNote: paidTwice
              ? `Khách trả thừa một lần qua VNPay (Mã GD: ${providerTxnNo || txnRef}). Đơn vẫn được xử lý bình thường; khoản trả thừa chờ hoàn lại.`
              : `VNPay báo đã nhận tiền (Mã GD: ${providerTxnNo || txnRef}) sau khi đơn đã ở trạng thái "${ORDER_STATUS_LABELS[order.status]}". Đơn không được mở lại; khoản tiền này đang chờ hoàn cho khách.`,
          },
          tx
        );
        urgentAlert = {
          type: 'PENDING_REFUND',
          title: notifTitle,
          message: notifMessage,
          orderCode: order.order_code,
          amount: Number(pay.amount),
        };
        const refreshed = await orderRepo.findById(pay.order_id, tx);
        return {
          already_processed: false,
          late_payment_needs_refund: true,
          paid_twice: paidTwice,
          payment_status: 'PENDING_REFUND',
          refund_status: 'PENDING_REFUND',
          order: refreshed,
        };
      }
      return { already_processed: true, payment_status: pay.status, order };
    }

    if (pay.status === 'FAILED' && responseCode !== '00') {
      return { already_processed: true, payment_status: pay.status, order };
    }

    if (responseCode === '00') {
      await paymentRepo.markSuccessById(
        { id: pay.id, providerTxnNo, responseCode, rawPayload: JSON.stringify(query), setProviderVnpay: false },
        tx
      );
      await paymentRepo.failOtherPendingByOrderId(pay.order_id, pay.id, 'SUPERSEDED', tx);
      await orderRepo.markOrderConfirmedPaid(pay.order_id, ORDER_STATUSES.CONFIRMED, tx);
      await orderRepo.insertStatusHistory(
        {
          orderId: pay.order_id,
          status: ORDER_STATUSES.CONFIRMED,
          locationNote: `Thanh toán VNPay thành công (Mã GD: ${providerTxnNo || txnRef})`,
        },
        tx
      );
    } else {
      await paymentRepo.markFailedById(
        { id: pay.id, providerTxnNo, responseCode, rawPayload: JSON.stringify(query) },
        tx
      );
      // FIX-33: one failed attempt does not end the order. The goods stay reserved until the payment deadline,
      // so the customer can pay again or switch to cash on delivery; the expiry sweep closes it after that.
      await orderRepo.insertStatusHistory(
        {
          orderId: pay.order_id,
          status: ORDER_STATUSES.PENDING_PAYMENT,
          locationNote: `Lần thanh toán VNPay này chưa thành công (mã ${responseCode}). Đơn vẫn được giữ trong ${PAYMENT_EXPIRE_MINUTES} phút kể từ lúc đặt.`,
        },
        tx
      );
    }

    const ord = await orderRepo.findById(pay.order_id, tx);
    return { already_processed: false, payment_status: responseCode === '00' ? 'SUCCESS' : 'FAILED', order: withDeadlines(ord) };
  });

  if (urgentAlert) {
    sendAdminUrgentAlertEmail(urgentAlert).catch(() => {});
  }
  if (!outcome.already_processed && outcome.payment_status === 'SUCCESS') notifyCustomer(outcome.order.id, 'CREATED');

  return outcome;
}

async function handleVnpayIpn(query) {
  try {
    const data = await processVnpayCallback(query);
    return data.already_processed
      ? { RspCode: '02', Message: 'Order already confirmed' }
      : { RspCode: '00', Message: 'Confirm Success' };
  } catch (err) {
    const known = IPN_ERRORS[err.details?.code] || IPN_ERRORS[err.statusCode];
    if (!known) logger.error('VNPay IPN failed', { error: err.message });
    return known || { RspCode: '99', Message: 'Unknown error' };
  }
}

// Public VNPay gateway mode status (zero secrets exposed)
function getVnpayMode() {
  const demoMode = vnpay.isDemoSandboxMode();
  return {
    mode: demoMode ? 'demo_sandbox' : 'vnpay_sandbox_live',
    is_demo_sandbox: demoMode,
  };
}

// FIX-03: Authoritative server-side VNPay payment session & countdown computed from orders.created_at + 15 min
async function getVnpaySession(rawTxnRef, user) {
  await expireUnpaidVnpayOrders();
  const txnRef = String(rawTxnRef || '').trim();
  if (!txnRef) {
    throw new AppError(400, 'Thiếu mã giao dịch VNPay (txnRef).');
  }
  const row = await paymentRepo.findVnpaySessionByTxnRef(txnRef, db);
  if (!row) {
    throw new AppError(404, 'Không tìm thấy phiên thanh toán VNPay tương ứng.');
  }
  if (Number(row.user_id) !== Number(user.id) && user.role !== 'admin') {
    throw new AppError(403, 'Bạn không có quyền xem phiên thanh toán của đơn hàng này.');
  }

  const createdMs = parseOrderUtcMs(row.created_at);
  const expiresMs = createdMs + PAYMENT_EXPIRE_MINUTES * 60 * 1000;
  const rawRemaining = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
  const isPendingUnpaid =
    row.order_status === ORDER_STATUSES.PENDING_PAYMENT && row.payment_status === 'UNPAID' && row.payment_record_status === 'PENDING';
  const remainingSeconds = isPendingUnpaid ? rawRemaining : 0;
  const isExpired = !isPendingUnpaid || rawRemaining <= 0;

  return {
    txn_ref: row.txn_ref,
    order_id: row.order_id,
    order_code: row.order_code,
    amount: Number(row.amount),
    order_status: row.order_status,
    payment_status: row.payment_status,
    created_at: new Date(createdMs).toISOString(),
    expires_at: new Date(expiresMs).toISOString(),
    remaining_seconds: remainingSeconds,
    is_expired: isExpired,
  };
}

// Demo VNPay Sandbox server-side callback signer (FIX-03: expires overdue orders first & blocks expired/non-PENDING_PAYMENT)
async function sandboxCompleteVnpay(body, user) {
  if (!vnpay.isDemoSandboxMode()) {
    throw new AppError(
      403,
      'Cổng mô phỏng VNPay nội bộ đã tắt vì hệ thống đang kết nối cổng VNPay Sandbox chính thức.'
    );
  }

  await expireUnpaidVnpayOrders();

  const txnRef = String(body?.vnp_TxnRef || '').trim();
  const bankCode = String(body?.vnp_BankCode || 'NCB').trim().toUpperCase();
  const responseCode = String(body?.vnp_ResponseCode || '24').trim();

  if (!txnRef) {
    throw new AppError(400, 'Thiếu mã giao dịch VNPay (vnp_TxnRef).');
  }
  if (!['00', '24', '51'].includes(responseCode)) {
    throw new AppError(400, 'Mã kết quả mô phỏng VNPay không hợp lệ.');
  }

  const pay = await paymentRepo.findVnpayPaymentWithOrder(txnRef, db);
  if (!pay) {
    throw new AppError(404, 'Không tìm thấy giao dịch VNPay tương ứng.');
  }
  if (Number(pay.user_id) !== Number(user.id) && user.role !== 'admin') {
    throw new AppError(403, 'Chỉ người đặt đơn mới thanh toán thử được đơn này.');
  }

  const createdMs = parseOrderUtcMs(pay.order_created_at);
  const isExpired = Date.now() >= createdMs + PAYMENT_EXPIRE_MINUTES * 60 * 1000;
  if (isExpired || pay.order_status !== ORDER_STATUSES.PENDING_PAYMENT || pay.status !== 'PENDING') {
    throw new AppError(
      400,
      'Lần thanh toán này đã kết thúc hoặc đã quá 15 phút. Mở Đơn hàng của tôi để thanh toán lại nếu đơn còn hạn.'
    );
  }

  const signedQuery = vnpay.buildSignedReturnQuery({
    txnRef: pay.txn_ref,
    amount: Number(pay.amount),
    orderInfo: `Thanh toan don hang ${pay.order_code}`,
    bankCode,
    responseCode,
  });

  return {
    return_url: `/payment-result?${signedQuery}`,
    response_code: responseCode,
  };
}

module.exports = {
  processVnpayCallback,
  handleVnpayIpn,
  getVnpayMode,
  getVnpaySession,
  sandboxCompleteVnpay,
};
