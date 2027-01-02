import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import api from '../api/client';
import DeliveryInfo from '../components/order/DeliveryInfo';
import OrderContents from '../components/order/OrderContents';
import { CANCEL_WINDOW_MINUTES, minutesLeft } from '../utils/delivery';

export default function OrderSuccessPage() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    setOrder(null);
    setError('');
    api
      .get(`/orders/${id}`)
      .then((r) => current && setOrder(r.data.data))
      .catch((err) => current && setError(err.response?.data?.message || 'Chưa tải được đơn hàng. Vui lòng thử lại.'));
    return () => {
      current = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <p className="text-sm text-slate-700">{error}</p>
        <Link to="/orders" className="mt-5 min-h-[44px] px-5 inline-flex items-center rounded-xl bg-brand-600 text-white text-sm font-semibold">Đơn hàng của tôi</Link>
      </div>
    );
  }
  if (!order) {
    return <div role="status" className="py-24 text-center text-sm text-slate-600"><Loader2 className="w-8 h-8 mx-auto mb-3 text-brand-600 animate-spin" aria-hidden="true" />Đang tải đơn hàng...</div>;
  }

  const awaitingPayment = order.status === 'PENDING_PAYMENT';
  const paid = order.payment_status === 'PAID';
  const minutes = order.can_cancel && !awaitingPayment ? minutesLeft(order.created_at, CANCEL_WINDOW_MINUTES) : 0;
  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-5">
      <div className="text-center">
        <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-slate-900 mt-3">{awaitingPayment ? 'Đơn đang chờ thanh toán' : 'Đặt hàng thành công'}</h1>
        <p className="text-sm text-slate-600 mt-1">Mã đơn <strong className="text-slate-900 select-all">{order.order_code}</strong></p>
        <p className="text-sm text-slate-600 mt-1">
          {awaitingPayment
            ? 'Mở chi tiết đơn để thanh toán tiếp.'
            : paid
              ? 'Shop đã nhận thanh toán và sẽ chuẩn bị hộp quà.'
              : 'Shop sẽ xác nhận đơn. Bạn trả tiền khi nhận hàng.'}
        </p>
      </div>

      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
        <h2 className="font-bold text-slate-900">Giao hàng</h2>
        <DeliveryInfo order={order} />
      </section>
      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
        <h2 className="font-bold text-slate-900 mb-1">Đơn của bạn</h2>
        <OrderContents order={order} />
      </section>

      {minutes > 0 && (
        <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          Muốn đổi ý? Bạn tự hủy được trong {minutes} phút nữa, miễn là shop chưa {paid ? 'đóng gói. Tiền sẽ hoàn vào tài khoản ngân hàng bạn cung cấp' : 'xác nhận đơn'}.
        </p>
      )}
      <div className="flex flex-col sm:flex-row gap-3 text-sm font-semibold text-center">
        <Link to={`/orders?orderId=${order.id}`} className="flex-1 min-h-[48px] inline-flex items-center justify-center rounded-xl bg-brand-600 text-white hover:bg-brand-700">Xem chi tiết đơn</Link>
        <Link to="/products" className="flex-1 min-h-[48px] inline-flex items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50">Tiếp tục mua sắm</Link>
      </div>
    </div>
  );
}
