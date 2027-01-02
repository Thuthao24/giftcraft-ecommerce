import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  XCircle,
  AlertTriangle,
  Loader2,
  CreditCard,
  Truck,
  RotateCcw,
} from 'lucide-react';
import api from '../api/client';
import { useReorder } from '../hooks/useReorder';
import { minutesLeft, PAYMENT_WINDOW_MINUTES } from '../utils/delivery';

export default function PaymentResultPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const reorder = useReorder();

  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState('');
  const [actionErr, setActionErr] = useState('');

  useEffect(() => {
    if (!location.search) {
      setError('Không có tham số giao dịch VNPay.');
      return;
    }
    let cancelled = false;
    api
      .get(`/payments/vnpay/return${location.search}`)
      .then((r) => {
        if (!cancelled) setResult(r.data.data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.response?.data?.message || 'Xác thực giao dịch thất bại.');
      });
    return () => {
      cancelled = true;
    };
  }, [location.search]);

  const order = result?.order || null;
  const isFailureState = Boolean(
    result && (result.late_payment_needs_refund || result.payment_status !== 'SUCCESS')
  );
  // Backing out of the VNPay page after switching to COD leaves a valid COD order, not a failed one
  const isActiveCodOrder = Boolean(
    order &&
      order.payment_method === 'COD' &&
      !result.late_payment_needs_refund &&
      !['PAYMENT_FAILED', 'CANCELLED', 'DELIVERY_FAILED', 'REFUNDED'].includes(order.status)
  );
  const paidTwice = Boolean(result?.paid_twice);
  const remainingPayMins = order ? minutesLeft(order.created_at, PAYMENT_WINDOW_MINUTES) : 0;
  const canRetryPending = Boolean(
    order && order.can_pay !== false && order.status === 'PENDING_PAYMENT' && remainingPayMins > 0
  );
  const canSwitchToCod = Boolean(canRetryPending && !Number(order?.hide_price));
  const canReorder = Boolean(
    order &&
      (isFailureState ||
        ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED'].includes(order.status))
  );

  const handleRetryVnpay = async () => {
    if (!order || actionLoading) return;
    setActionErr('');
    setActionLoading('retry');
    try {
      const res = await api.post(`/orders/${order.id}/retry-payment`);
      const url = res.data?.data?.payment_url;
      if (url) {
        window.location.href = url;
        return;
      }
      setActionErr('Không nhận được đường dẫn thanh toán VNPay.');
    } catch (e) {
      setActionErr(e.response?.data?.message || 'Không thể thanh toán lại VNPay cho đơn này.');
    } finally {
      setActionLoading('');
    }
  };

  const handleSwitchToCod = async () => {
    if (!order || actionLoading) return;
    setActionErr('');
    setActionLoading('cod');
    try {
      await api.post(`/orders/${order.id}/switch-to-cod`);
      navigate(`/order-success/${order.id}`, { replace: true });
    } catch (e) {
      setActionErr(e.response?.data?.message || 'Không thể chuyển đơn sang thanh toán COD.');
      setActionLoading('');
    }
  };

  const handleReorder = async () => {
    if (!order || actionLoading) return;
    setActionErr('');
    setActionLoading('reorder');
    try {
      await reorder(order.id);
    } catch (e) {
      setActionErr(e.message);
      setActionLoading('');
    }
  };

  if (result && order && (!isFailureState || isActiveCodOrder)) return <Navigate to={`/order-success/${order.id}`} replace />;

  return (
    <div className="w-full max-w-xl mx-auto px-4 py-12 sm:py-16">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center shadow-sm">
        {error ? (
          <>
            <XCircle className="w-14 h-14 text-red-500 mx-auto" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">Lỗi xác thực thanh toán</h1>
            <p className="text-sm text-slate-600 mt-2">{error}</p>
          </>
        ) : !result ? (
          <div className="py-4 space-y-3">
            <Loader2 className="w-10 h-10 text-brand-600 animate-spin mx-auto" aria-hidden="true" />
            <p className="text-slate-600 text-sm font-medium">Đang xác thực kết quả thanh toán VNPay...</p>
          </div>
        ) : result.late_payment_needs_refund ? (
          <>
            <AlertTriangle className="w-14 h-14 text-amber-500 mx-auto" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">{paidTwice ? 'Đơn này đã được thanh toán trước đó' : 'Đơn hàng đã hủy trước khi hoàn tất thanh toán'}</h1>
            <p className="text-sm text-slate-600 mt-2">
              Đơn hàng <strong>{order.order_code}</strong> {paidTwice ? 'đã được trả tiền rồi, nên khoản VNPay vừa rồi là khoản trả thừa.' : 'đã đóng trước khi nhận phản hồi VNPay.'} GiftCraft đã ghi nhận trạng thái <strong>Chờ hoàn tiền</strong>. Mở chi tiết đơn để nhập tài khoản ngân hàng nhận tiền.
            </p>
          </>
        ) : (
          <>
            <XCircle className="w-14 h-14 text-red-500 mx-auto" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">{canRetryPending ? 'Chưa thanh toán xong' : 'Thanh toán thất bại hoặc bị hủy'}</h1>
            <p className="text-sm text-slate-600 mt-2">
              {canRetryPending ? (
                <>
                  Đơn <strong>{order.order_code}</strong> vẫn được giữ trong khoảng <strong>{remainingPayMins} phút</strong> nữa. Hãy thanh toán lại hoặc đổi sang trả tiền khi nhận.
                </>
              ) : (
                <>
                  Đơn <strong>{order.order_code}</strong> chưa được thanh toán và đã hết thời gian giữ hàng. Mã giảm giá được trả lại cho bạn. Bạn có thể đưa các món (gồm thiệp, kiểu gói và lời chúc) vào giỏ để đặt lại.
                </>
              )}
            </p>
          </>
        )}

        {actionErr && (
          <div className="mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
            {actionErr}
          </div>
        )}

        {/* Order Rescue Actions for Failed / Cancelled / Expired VNPay Payments (FIX-12) */}
        {isFailureState && order && !paidTwice && (
          <div className="mt-6 p-4 rounded-xl bg-rose-50/60 border border-rose-200 space-y-2.5">
            <div className="text-xs font-bold text-slate-800">{canRetryPending ? 'Bạn muốn làm gì tiếp?' : 'Đặt tiếp mà không cần chọn lại từ đầu'}</div>
            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-2.5">
              {canRetryPending && (
                <button
                  type="button"
                  disabled={Boolean(actionLoading)}
                  onClick={handleRetryVnpay}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#005BAA] hover:bg-[#004684] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  {actionLoading === 'retry' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CreditCard className="w-4 h-4" aria-hidden="true" />
                  )}
                  Thanh toán lại VNPay
                </button>
              )}

              {canSwitchToCod && (
                <button
                  type="button"
                  disabled={Boolean(actionLoading)}
                  onClick={handleSwitchToCod}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  {actionLoading === 'cod' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Truck className="w-4 h-4" aria-hidden="true" />
                  )}
                  Đổi sang trả tiền khi nhận
                </button>
              )}

              {canReorder && (
                <button
                  type="button"
                  disabled={Boolean(actionLoading)}
                  onClick={handleReorder}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  {actionLoading === 'reorder' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  )}
                  Đưa lại vào giỏ
                </button>
              )}
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-center gap-3 flex-wrap">
          <Link
            to={order ? `/orders?orderId=${order.id}` : '/orders'}
            className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 rounded-xl bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 transition-colors"
          >
            Xem đơn hàng của tôi
          </Link>
          <Link
            to="/"
            className="min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors"
          >
            Về trang chủ
          </Link>
        </div>
      </div>
    </div>
  );
}
