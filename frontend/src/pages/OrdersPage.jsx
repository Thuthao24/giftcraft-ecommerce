import React, { useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { getOrderStatusMeta, getPaymentStatusMeta, formatHubLabel, formatDateTimeVN } from '../utils/labels';

export default function OrdersPage() {
  const detailRef = useRef(null);
  const [orders, setOrders] = useState([]);
  const [selected, setSelected] = useState(null);
  const [returnReason, setReturnReason] = useState('');
  const [reviewProdId, setReviewProdId] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadOrders = () => api.get('/orders/my').then((r) => setOrders(r.data.data || []));
  useEffect(() => { loadOrders(); }, []);

  const buildReviewableList = (ord) => {
    if (!ord) return [];
    const seen = new Set();
    const list = [];
    const pushUnique = (id, name) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      list.push({ id, name });
    };
    (ord.items || []).forEach((i) => pushUnique(i.product_id, i.product_name));
    (ord.gift_boxes || []).forEach((b) => (b.items || []).forEach((x) => pushUnique(x.product_id, x.product_name)));
    // AUD-07: Include combo component products so combo buyers can submit verified reviews via UI!
    (ord.combos || []).forEach((c) => (c.items || []).forEach((x) => pushUnique(x.product_id, x.product_name)));
    return list;
  };

  const openDetail = async (id) => {
    const res = await api.get(`/orders/${id}`);
    const data = res.data.data;
    setSelected(data);
    setMsg('');
    setErr('');
    const revList = buildReviewableList(data);
    setReviewProdId(revList.length ? String(revList[0].id) : '');
    if (window.innerWidth < 1024) {
      setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  };

  const handleCancel = async (id) => {
    try {
      await api.post(`/orders/${id}/cancel`, { reason: 'Khách hàng hủy đơn trực tiếp' });
      setMsg('Đã hủy đơn và hoàn kho thành công.');
      await loadOrders();
      await openDetail(id);
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể hủy đơn.');
    }
  };

  const handleRetryVnpay = async (id) => {
    setErr('');
    try {
      const res = await api.post(`/orders/${id}/retry-payment`);
      const url = res.data?.data?.payment_url;
      if (url) {
        window.location.href = url;
      }
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tiếp tục thanh toán VNPay cho đơn này.');
      await loadOrders();
      await openDetail(id);
    }
  };

  const handleReturn = async (id) => {
    if (returnReason.trim().length < 5) {
      setErr('Vui lòng nhập mô tả lý do đổi trả ít nhất 5 ký tự.');
      return;
    }
    try {
      await api.post('/returns', { order_id: id, request_type: 'RETURN', reason: returnReason });
      setReturnReason('');
      setMsg('Đã gửi yêu cầu đổi trả/khiếu nại thành công.');
      await loadOrders();
      await openDetail(id);
    } catch (e) {
      setErr(e.response?.data?.message || 'Gửi yêu cầu thất bại.');
    }
  };

  const handleReview = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await api.post('/reviews', {
        order_id: selected.id,
        product_id: Number(reviewProdId),
        rating: Number(reviewRating),
        comment: reviewComment,
      });
      setReviewComment('');
      setMsg('Cảm ơn bạn đã gửi đánh giá sản phẩm!');
    } catch (e2) {
      setErr(e2.response?.data?.message || 'Không thể gửi đánh giá.');
    }
  };

  const reviewableProducts = buildReviewableList(selected);

  const calcRemainingCancelMins = (ord) => {
    if (!ord) return 0;
    const raw = String(ord.created_at || '').trim();
    const createdMs = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
      ? Date.parse(raw.replace(' ', 'T') + 'Z')
      : Date.parse(raw);
    if (Number.isNaN(createdMs)) return 30;
    return Math.max(0, Math.ceil(30 - (Date.now() - createdMs) / 60000));
  };

  const remainingCancelMins = selected ? calcRemainingCancelMins(selected) : 0;
  const canSelfCancel =
    selected &&
    (selected.status === 'PENDING_PAYMENT' ||
      (selected.status === 'PENDING_CONFIRMATION' && remainingCancelMins > 0));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 grid lg:grid-cols-5 gap-6">
      <div className="lg:col-span-2 space-y-3">
        <h1 className="text-2xl font-bold text-slate-900 mb-3">Đơn hàng của tôi</h1>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">Bạn chưa có đơn hàng nào.</p>
        ) : (
          orders.map((o) => {
            const st = getOrderStatusMeta(o.status);
            const pay = getPaymentStatusMeta(o.payment_status);
            return (
              <button
                key={o.id}
                onClick={() => openDetail(o.id)}
                className={`w-full text-left p-4 rounded-2xl border bg-white transition ${selected?.id === o.id ? 'border-brand-600 ring-1 ring-brand-600' : 'border-slate-200 hover:border-rose-300'}`}
              >
                <div className="flex justify-between items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{o.order_code}</span>
                  <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${st.badge}`}>{st.label}</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {o.payment_method} · <span className={`font-medium ${pay.className}`}>{pay.label}</span>
                </div>
                <div className="font-bold text-brand-700 mt-1">{formatVND(o.total_amount)}</div>
              </button>
            );
          })
        )}
      </div>

      <div ref={detailRef} className="lg:col-span-3">
        {!selected ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
            Chọn một đơn hàng bên trái để xem chi tiết sản phẩm, hành trình giao hàng & đánh giá.
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
            <div className="flex justify-between items-start gap-2">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Đơn {selected.order_code}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Người nhận: {selected.recipient_name} ({selected.recipient_phone}) – {selected.shipping_address}
                </p>
                <p className="text-xs text-slate-500">
                  Khu vực: {formatHubLabel(selected.delivery_hub)}
                  {selected.delivery_date && ` · Giao ngày ${formatDateTimeVN(selected.delivery_date, { dateOnly: true })}`}
                  {selected.delivery_time_slot && ` (${selected.delivery_time_slot})`}
                  {selected.hide_price ? ' · Ẩn giá trên phiếu quà' : ''}
                </p>
                {selected.tracking_code && (
                  <p className="text-xs text-indigo-600 font-semibold mt-1">
                    Vận đơn: {selected.carrier_name || 'GHN'} · {selected.tracking_code}
                  </p>
                )}
              </div>
              <span className={`px-3 py-1 rounded-full border text-xs font-bold shrink-0 ${getOrderStatusMeta(selected.status).badge}`}>
                {getOrderStatusMeta(selected.status).label}
              </span>
            </div>

            {msg && <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">{msg}</div>}
            {err && <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-semibold">{err}</div>}

            {/* Full Item / Box / Combo Breakdown */}
            <div className="bg-slate-50 rounded-xl p-4 space-y-2 text-xs">
              <div className="font-bold text-slate-900">Chi tiết đơn hàng</div>
              {(selected.items || []).map((it) => (
                <div key={it.id} className="flex justify-between">
                  <span>{it.product_name} × {it.quantity}</span>
                  <span className="font-semibold">{formatVND(it.line_total)}</span>
                </div>
              ))}
              {(selected.combos || []).map((c) => (
                <div key={c.id} className="p-2.5 rounded-lg bg-white border border-amber-100 space-y-1">
                  <div className="flex justify-between text-amber-900 font-bold">
                    <span>Combo: {c.combo_name} × {c.quantity}</span>
                    <span>{formatVND(c.line_total)}</span>
                  </div>
                  {c.items?.length > 0 && (
                    <div className="text-slate-600">Thành phần: {c.items.map((x) => `${x.product_name} (×${x.quantity})`).join(', ')}</div>
                  )}
                  {c.card_message && <div className="italic text-brand-600">Lời chúc: "{c.card_message}"</div>}
                </div>
              ))}
              {(selected.gift_boxes || []).map((b) => (
                <div key={b.id} className="p-2.5 rounded-lg bg-white border border-rose-100 space-y-1">
                  <div className="flex justify-between font-bold text-brand-700">
                    <span>Hộp tự thiết kế: {b.box_name} × {b.quantity}</span>
                    <span>{formatVND(b.total_box_price * b.quantity)}</span>
                  </div>
                  <div className="text-slate-600">Món bên trong: {(b.items || []).map((x) => `${x.product_name} (×${x.quantity})`).join(', ')}</div>
                  {b.card_message && <div className="italic text-brand-600">Thiệp: "{b.card_message}"</div>}
                </div>
              ))}
              <div className="border-t border-slate-200 pt-2 flex justify-between font-bold text-sm text-slate-900">
                <span>Tổng thanh toán (gồm ship {formatVND(selected.shipping_fee)}, giảm {formatVND(selected.discount_amount)})</span>
                <span className="text-brand-700">{formatVND(selected.total_amount)}</span>
              </div>
            </div>

            {/* Timeline */}
            <div>
              <h3 className="font-bold text-sm text-slate-900 mb-2">Hành trình vận chuyển</h3>
              <ol className="border-l-2 border-rose-200 ml-2 pl-4 space-y-3">
                {(selected.timeline || []).map((t) => (
                  <li key={t.id} className="text-xs">
                    <div className="font-bold text-slate-900">{getOrderStatusMeta(t.status).label}</div>
                    <div className="text-slate-600">{t.location_note}</div>
                    <div className="text-slate-400">{formatDateTimeVN(t.created_at)}</div>
                  </li>
                ))}
              </ol>
            </div>

            {/* Actions */}
            <div className="pt-3 border-t border-slate-100 space-y-4">
              {canSelfCancel ? (
                <div className="flex flex-wrap items-center gap-3">
                  {selected.status === 'PENDING_PAYMENT' && selected.payment_method === 'VNPAY' && (
                    <button
                      type="button"
                      onClick={() => handleRetryVnpay(selected.id)}
                      className="px-4 py-2 rounded-xl bg-[#005BAA] text-white text-xs font-semibold hover:bg-[#004684]"
                    >
                      Thanh toán ngay qua VNPay
                    </button>
                  )}
                  <button onClick={() => handleCancel(selected.id)} className="px-4 py-2 rounded-xl bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100">
                    Hủy đơn hàng & Hoàn kho
                  </button>
                  <span className="text-xs text-slate-500">
                    {selected.status === 'PENDING_PAYMENT'
                      ? 'Đơn chưa thanh toán VNPay – tự động hủy sau 15 phút nếu không thanh toán.'
                      : `Có thể tự hủy trước khi shop xác nhận (còn khoảng ${remainingCancelMins} phút).`}
                  </span>
                </div>
              ) : ['PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(selected.status) ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  {selected.status === 'PENDING_CONFIRMATION'
                    ? 'Đã quá thời hạn tự hủy 30 phút kể từ lúc đặt. Vui lòng liên hệ CSKH để được hỗ trợ.'
                    : 'Đơn hàng đã được cửa hàng xác nhận/đang gói quà nên không thể tự hủy. Vui lòng liên hệ CSKH nếu cần hỗ trợ.'}
                </div>
              ) : null}

              {selected.status === 'COMPLETED' && reviewableProducts.length > 0 && (
                <form onSubmit={handleReview} className="p-4 rounded-xl bg-amber-50/60 border border-amber-200 space-y-2.5 text-xs">
                  <div className="font-bold text-slate-900 flex items-center gap-1"><Star className="w-3.5 h-3.5 text-amber-500 fill-current" /> Đánh giá sản phẩm đã mua</div>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <select value={reviewProdId} onChange={(e) => setReviewProdId(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
                      {reviewableProducts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <select value={reviewRating} onChange={(e) => setReviewRating(Number(e.target.value))} className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
                      {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} sao</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} placeholder="Chia sẻ cảm nhận về hộp quà..." className="flex-1 px-3 py-2 sm:py-1.5 rounded-lg border border-slate-300 bg-white text-base sm:text-xs" />
                    <button type="submit" className="px-4 py-2 sm:py-1.5 rounded-lg bg-brand-600 text-white font-semibold shrink-0">Gửi đánh giá</button>
                  </div>
                </form>
              )}

              {selected.status === 'COMPLETED' && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Gửi yêu cầu đổi trả / khiếu nại trong 48 giờ kể từ khi nhận hàng</div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Mô tả lỗi (hộp móp, sai thiệp, thiếu món)..."
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                    />
                    <button onClick={() => handleReturn(selected.id)} className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold shrink-0">
                      Gửi yêu cầu
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
