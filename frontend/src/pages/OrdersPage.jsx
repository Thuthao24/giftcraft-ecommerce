import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, CreditCard, Loader2, RotateCcw, Search, Truck } from 'lucide-react';
import api, { formatVND } from '../api/client';
import ReasonDialog from '../components/ReasonDialog';
import DeliveryInfo from '../components/order/DeliveryInfo';
import OrderContents from '../components/order/OrderContents';
import ReturnSection from '../components/order/ReturnSection';
import ReviewSection from '../components/order/ReviewSection';
import STORE_CONTACT from '../config/storeContact';
import { useReorder } from '../hooks/useReorder';
import { CANCEL_WINDOW_MINUTES, minutesLeft, PAYMENT_WINDOW_MINUTES } from '../utils/delivery';
import { formatDateTimeVN, getOrderStatusMeta, getPaymentStatusMeta } from '../utils/labels';

const FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'pay', label: 'Chờ thanh toán', statuses: ['PENDING_PAYMENT'] },
  { key: 'prepare', label: 'Đang chuẩn bị', statuses: ['PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'] },
  { key: 'shipping', label: 'Đang giao', statuses: ['SHIPPING', 'DELIVERY_FAILED'] },
  { key: 'done', label: 'Hoàn thành', statuses: ['COMPLETED'] },
  { key: 'return', label: 'Đổi trả', statuses: ['RETURN_REQUESTED', 'REFUNDING', 'REFUNDED'] },
  { key: 'cancelled', label: 'Đã hủy', statuses: ['CANCELLED', 'PAYMENT_FAILED'] },
];
const CANCEL_REASONS = ['Đặt nhầm sản phẩm', 'Muốn đổi địa chỉ hoặc ngày giao', 'Muốn đổi cách thanh toán', 'Không còn nhu cầu'];

const messageOf = (err, fallback) => err.response?.data?.message || (err.response ? fallback : err.message) || fallback;

function OrderCard({ order, active, onOpen }) {
  const status = getOrderStatusMeta(order.status);
  const payment = getPaymentStatusMeta(order.payment_status);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active || undefined}
      className={`w-full text-left p-4 rounded-2xl border bg-white ${active ? 'border-brand-600 ring-1 ring-brand-600' : 'border-slate-200 hover:border-rose-300'}`}
    >
      <div className="flex justify-between items-center gap-2">
        <span className="font-bold text-sm text-slate-900 truncate">{order.order_code}</span>
        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${status.badge}`}>{status.label}</span>
      </div>
      <div className="mt-1.5 flex justify-between items-end gap-2">
        <div className="text-xs text-slate-600">
          {formatDateTimeVN(order.created_at, { dateOnly: true })} · {order.payment_method} ·{' '}
          <span className={payment.className}>{order.refund_status === 'PENDING_REFUND' ? 'Đang hoàn tiền' : payment.label}</span>
        </div>
        <div className="font-bold text-brand-700 tabular-nums shrink-0">{formatVND(order.total_amount)}</div>
      </div>
    </button>
  );
}

function RefundNotice({ order }) {
  if (order.refund_status === 'PENDING_REFUND') {
    return (
      <div role="status" className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex gap-2">
        <AlertCircle className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
        <span>GiftCraft đang hoàn tiền cho đơn này. Mã giao dịch sẽ hiện ở đây sau khi chuyển khoản xong.</span>
      </div>
    );
  }
  if (order.refund_status === 'REFUNDED') {
    return (
      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex gap-2">
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
        <span>
          Đã hoàn tiền{Number(order.refund_amount_actual) > 0 ? ` ${formatVND(order.refund_amount_actual)}` : ''}
          {order.refund_reference && <>, mã giao dịch <strong className="select-all">{order.refund_reference}</strong></>}
        </span>
      </div>
    );
  }
  return null;
}

function OrderActions({ order, onChanged, onError }) {
  const reorder = useReorder();
  const [busy, setBusy] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const payMinutes = minutesLeft(order.created_at, PAYMENT_WINDOW_MINUTES);
  const cancelMinutes = minutesLeft(order.created_at, CANCEL_WINDOW_MINUTES);
  const awaitingPayment = order.status === 'PENDING_PAYMENT';
  const canPay = awaitingPayment && order.payment_method === 'VNPAY' && payMinutes > 0;
  const canCancel = awaitingPayment || (order.status === 'PENDING_CONFIRMATION' && cancelMinutes > 0);
  const canReorder = ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED', 'COMPLETED'].includes(order.status);

  const run = (name, action) => async () => {
    setBusy(name);
    onError('');
    try {
      await action();
    } catch (err) {
      onError(messageOf(err, 'Thao tác chưa thành công. Vui lòng thử lại.'));
      if (err.response) await onChanged('');
    } finally {
      setBusy('');
    }
  };

  const buttons = [
    canPay && {
      name: 'pay', label: 'Thanh toán lại', Icon: CreditCard, className: 'bg-brand-600 text-white hover:bg-brand-700',
      action: async () => {
        const res = await api.post(`/orders/${order.id}/retry-payment`);
        window.location.href = res.data.data.payment_url;
      },
    },
    canPay && !Number(order.hide_price) && {
      name: 'cod', label: 'Đổi sang trả tiền khi nhận', Icon: Truck, className: 'border border-slate-300 text-slate-700 hover:bg-slate-50',
      action: async () => {
        await api.post(`/orders/${order.id}/switch-to-cod`);
        await onChanged('Đã đổi sang trả tiền khi nhận hàng.');
      },
    },
    canReorder && {
      name: 'reorder', label: order.status === 'COMPLETED' ? 'Mua lại' : 'Đưa lại vào giỏ', Icon: RotateCcw,
      className: 'border border-brand-600 text-brand-700 hover:bg-rose-50', action: () => reorder(order.id),
    },
  ].filter(Boolean);

  const hint = awaitingPayment
    ? payMinutes > 0
      ? `Còn khoảng ${payMinutes} phút để thanh toán, sau đó đơn tự hủy.`
      : 'Đã hết 15 phút thanh toán. Đưa lại vào giỏ để đặt đơn mới.'
    : canCancel
      ? `Bạn tự hủy được trong khoảng ${cancelMinutes} phút nữa, trước khi shop xác nhận.`
      : ['PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(order.status)
        ? `Đơn đang được chuẩn bị nên không tự hủy được. Cần thay đổi, gọi ${STORE_CONTACT.hotlineDisplay}.`
        : '';

  if (!buttons.length && !canCancel && !hint) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-xs font-semibold">
        {buttons.map(({ name, label, Icon, className, action }) => (
          <button key={name} type="button" disabled={Boolean(busy)} onClick={run(name, action)} className={`min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl disabled:opacity-60 ${className}`}>
            {busy === name ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Icon className="w-4 h-4" aria-hidden="true" />} {label}
          </button>
        ))}
        {canCancel && (
          <button type="button" disabled={Boolean(busy)} onClick={() => setCancelling(true)} className="min-h-[44px] px-4 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-60">
            Hủy đơn
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-slate-600">{hint}</p>}
      {cancelling && (
        <ReasonDialog
          title={`Hủy đơn ${order.order_code}?`}
          description={order.payment_status === 'PAID' ? 'Đơn đã thanh toán sẽ được chuyển sang chờ hoàn tiền.' : 'Đơn đã hủy không mở lại được, nhưng bạn có thể đưa các món vào giỏ lần nữa.'}
          reasons={CANCEL_REASONS}
          confirmLabel="Hủy đơn"
          onClose={() => setCancelling(false)}
          onConfirm={async (reason) => {
            await api.post(`/orders/${order.id}/cancel`, { reason });
            setCancelling(false);
            await onChanged('Đã hủy đơn hàng.');
          }}
        />
      )}
    </div>
  );
}

export default function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const orderId = params.get('orderId');
  const [orders, setOrders] = useState(null);
  const [order, setOrder] = useState(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  const loadOrders = () =>
    api
      .get('/orders/my')
      .then((r) => setOrders(r.data.data || []))
      .catch((err) => {
        setOrders((prev) => prev || []);
        setError(messageOf(err, 'Chưa tải được danh sách đơn. Vui lòng tải lại trang.'));
      });

  const loadOrder = async (id) => {
    const seq = ++requestRef.current;
    try {
      const res = await api.get(`/orders/${id}`);
      if (seq === requestRef.current) setOrder(res.data.data);
    } catch (err) {
      if (seq !== requestRef.current) return;
      setOrder(null);
      setError(messageOf(err, 'Chưa mở được đơn hàng này.'));
    }
  };

  useEffect(() => {
    loadOrders();
  }, []);

  useEffect(() => {
    setMessage('');
    setError('');
    if (orderId) {
      loadOrder(orderId);
      if (window.innerWidth < 1024) window.scrollTo({ top: 0 });
    } else {
      requestRef.current += 1;
      setOrder(null);
    }
  }, [orderId]);

  const refresh = async (text) => {
    await Promise.all([loadOrders(), loadOrder(orderId)]);
    if (text) setMessage(text);
  };

  const statuses = FILTERS.find((f) => f.key === filter).statuses;
  const needle = query.trim().toLowerCase();
  const shown = (orders || []).filter(
    (o) => (!statuses || statuses.includes(o.status)) && (!needle || o.order_code.toLowerCase().includes(needle))
  );
  const status = order && getOrderStatusMeta(order.status);

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className={`text-2xl font-bold text-slate-900 mb-4 ${orderId ? 'hidden lg:block' : ''}`}>Đơn hàng của tôi</h1>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        <div className={`min-w-0 lg:col-span-2 space-y-3 ${orderId ? 'hidden lg:block' : ''}`}>
          <label className="relative block">
            <span className="sr-only">Tìm theo mã đơn</span>
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm theo mã đơn"
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 bg-white text-base sm:text-sm"
            />
          </label>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`min-h-[40px] px-3 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 ${
                  filter === f.key ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:border-brand-500'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {!orders ? (
            <div role="status" className="py-10 text-center text-sm text-slate-600">Đang tải đơn hàng...</div>
          ) : !orders.length ? (
            <div className="p-6 rounded-2xl border border-slate-200 bg-white text-center text-sm text-slate-600">
              Bạn chưa có đơn hàng nào.
              <Link to="/combos" className="mt-3 mx-auto w-fit min-h-[44px] px-5 flex items-center rounded-xl bg-brand-600 text-white font-semibold">Chọn hộp quà</Link>
            </div>
          ) : !shown.length ? (
            <p className="py-6 text-center text-sm text-slate-600">Không có đơn nào khớp.</p>
          ) : (
            shown.map((o) => (
              <OrderCard key={o.id} order={o} active={String(o.id) === orderId} onOpen={() => setParams({ orderId: String(o.id) })} />
            ))
          )}
        </div>

        <div className={`min-w-0 lg:col-span-3 space-y-3 ${orderId ? '' : 'hidden lg:block'}`}>
          {orderId && (
            <button type="button" onClick={() => setParams({})} className="lg:hidden min-h-[44px] inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Tất cả đơn hàng
            </button>
          )}
          {message && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{message}</div>}
          {error && <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">{error}</div>}
          {!order ? (
            !error && (
              <div className="p-8 rounded-2xl border border-slate-200 bg-white text-center text-sm text-slate-600">
                {orderId ? 'Đang tải chi tiết đơn...' : 'Chọn một đơn để xem chi tiết.'}
              </div>
            )
          ) : (
            <div key={order.id} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-5">
              <div className="flex flex-wrap justify-between items-start gap-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Đơn {order.order_code}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">Đặt lúc {formatDateTimeVN(order.created_at)} · {order.payment_method} · {getPaymentStatusMeta(order.payment_status).label}</p>
                </div>
                <span className={`px-3 py-1 rounded-full border text-xs font-bold ${status.badge}`}>{status.label}</span>
              </div>
              <RefundNotice order={order} />
              <OrderActions order={order} onChanged={refresh} onError={setError} />
              <DeliveryInfo order={order} />
              <OrderContents order={order} />
              {order.status === 'COMPLETED' && <ReviewSection order={order} onChanged={refresh} />}
              <ReturnSection order={order} onChanged={refresh} />
              <section>
                <h3 className="font-bold text-sm text-slate-900 mb-2">Hành trình đơn hàng</h3>
                <ol className="border-l-2 border-rose-200 ml-2 pl-4 space-y-3">
                  {(order.timeline || []).map((t) => (
                    <li key={t.id} className="text-xs">
                      <div className="font-semibold text-slate-900">{getOrderStatusMeta(t.status).label}</div>
                      <div className="text-slate-600 break-words">{t.location_note}</div>
                      <div className="text-slate-500">{formatDateTimeVN(t.created_at)}</div>
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
