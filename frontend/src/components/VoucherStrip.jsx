import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Ticket } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { formatDateTimeVN } from '../utils/labels';

export function describeVoucher(v) {
  const value =
    v.discount_type === 'percent'
      ? `Giảm ${Number(v.discount_value)}%${Number(v.max_discount) > 0 ? `, tối đa ${formatVND(v.max_discount)}` : ''}`
      : `Giảm ${formatVND(v.discount_value)}`;
  return `${value} cho đơn từ ${formatVND(v.min_order_value)}`;
}

export default function VoucherStrip() {
  const { user } = useAuth();
  const { showToast } = useCart();
  const navigate = useNavigate();
  const location = useLocation();
  const [active, setActive] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [savedIds, setSavedIds] = useState(() => new Set());
  const [busyId, setBusyId] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/vouchers/public')
      .then((r) => {
        setActive(r.data.active || []);
        setUpcoming(r.data.upcoming || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (user?.role !== 'customer') return;
    api.get('/vouchers/my-wallet').then((r) => setSavedIds(new Set((r.data.data || []).map((v) => v.id)))).catch(() => {});
  }, [user?.id, user?.role]);

  const save = async (v) => {
    if (!user) {
      navigate('/auth', { state: { from: location.pathname, reason: 'Đăng nhập để lưu mã giảm giá vào ví của bạn.' } });
      return;
    }
    setBusyId(v.id);
    try {
      await api.post(`/vouchers/${v.id}/claim`);
      setSavedIds((prev) => new Set(prev).add(v.id));
      showToast(`Đã lưu mã ${v.code}. Mã sẽ tự áp dụng khi đơn đủ điều kiện.`);
    } catch (err) {
      showToast(err.response?.data?.message || 'Chưa lưu được mã. Vui lòng thử lại.');
    } finally {
      setBusyId(null);
    }
  };

  const vouchers = [...active, ...upcoming];
  if (!loading && !vouchers.length) return null;

  return (
    <section aria-label="Mã giảm giá" className="max-w-7xl mx-auto px-4 sm:px-6 pb-8 sm:pb-12">
      <h2 className="text-lg sm:text-2xl font-bold text-slate-900 mb-4 flex items-center gap-2">
        <Ticket className="w-5 h-5 text-brand-600" aria-hidden="true" /> Lưu mã, giảm thêm
      </h2>
      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
        {loading &&
          Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="w-[280px] h-[102px] shrink-0 rounded-xl border border-slate-200 bg-white animate-pulse" />
          ))}
        {vouchers.map((v) => {
          const isUpcoming = v.computed_status === 'UPCOMING';
          const saved = savedIds.has(v.id);
          const soldOut = Number(v.remaining_claims) <= 0;
          return (
            <div
              key={v.id}
              className={`w-[280px] shrink-0 p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                isUpcoming ? 'border-slate-200 bg-slate-50' : 'border-rose-200 bg-white'
              }`}
            >
              <div className="min-w-0 text-xs">
                <div className={`font-extrabold text-sm ${isUpcoming ? 'text-slate-600' : 'text-brand-700'}`}>{v.code}</div>
                <div className="text-slate-600 mt-0.5">{describeVoucher(v)}</div>
                <div className="text-slate-500 mt-0.5">
                  {isUpcoming ? `Mở lúc ${formatDateTimeVN(v.start_at)}` : `HSD ${formatDateTimeVN(v.end_at, { dateOnly: true })}`}
                </div>
              </div>
              <button
                type="button"
                disabled={isUpcoming || saved || soldOut || busyId === v.id}
                onClick={() => save(v)}
                className="min-h-[44px] px-3 rounded-lg bg-brand-600 text-white text-xs font-semibold shrink-0 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-600"
              >
                {isUpcoming ? 'Sắp mở' : saved ? 'Đã lưu' : soldOut ? 'Hết suất' : 'Lưu mã'}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
