import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import api from '../api/client';
import ChipRow from '../components/ChipRow';
import ComboCard from '../components/ComboCard';
import ShopTabs from '../components/ShopTabs';
import { OCCASIONS, RECIPIENTS } from '../utils/giftOptions';

const BUDGETS = [
  { value: '', label: 'Mọi ngân sách' },
  { value: '0-300000', label: 'Dưới 300k' },
  { value: '300000-500000', label: '300k – 500k' },
  { value: '500000-', label: 'Trên 500k' },
];
const SORTS = [
  { value: '', label: 'Mặc định' },
  { value: 'price_asc', label: 'Giá thấp đến cao' },
  { value: 'price_desc', label: 'Giá cao đến thấp' },
  { value: 'savings', label: 'Tiết kiệm nhiều nhất' },
];
const hasTag = (csv, tag) => !tag || String(csv || '').toLowerCase().split(',').some((s) => s.trim() === tag.toLowerCase());

export default function CombosPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [combos, setCombos] = useState(null);
  const [failed, setFailed] = useState(false);
  const occasion = searchParams.get('occasion') || '';
  const recipient = searchParams.get('recipient') || '';
  const budget = searchParams.get('budget') || '';
  const sort = searchParams.get('sort') || '';

  const update = (key, value) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });

  useEffect(() => {
    api.get('/giftbox/combos').then((r) => setCombos(r.data.data || [])).catch(() => setFailed(true));
  }, []);

  const [minBudget, maxBudget] = budget.split('-').map(Number);
  const filtered = (combos || [])
    .filter((c) => hasTag(c.occasions, occasion) && hasTag(c.recipients, recipient))
    .filter((c) => !budget || (Number(c.price) >= minBudget && (!maxBudget || Number(c.price) <= maxBudget)))
    .sort((a, b) => {
      if (sort === 'price_asc') return a.price - b.price;
      if (sort === 'price_desc') return b.price - a.price;
      if (sort === 'savings') return b.savings_percent - a.savings_percent;
      return 0;
    });
  const selectClass = 'w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-base sm:text-sm';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <ShopTabs />
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-5">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Hộp quà có sẵn</h1>
          <p className="text-sm text-slate-500 mt-1">
            Phối sẵn, rẻ hơn mua lẻ từng món, tặng kèm thiệp tiêu chuẩn viết tay miễn phí.
          </p>
        </div>
        <Link
          to="/builder"
          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-rose-50 text-brand-700 font-semibold text-sm hover:bg-rose-100 shrink-0"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" /> Tự phối hộp riêng
        </Link>
      </div>

      <div className="space-y-3 mb-6">
        <ChipRow
          label="Dịp tặng"
          value={occasion}
          onChange={(v) => update('occasion', v)}
          options={[{ value: '', label: 'Mọi dịp' }, ...OCCASIONS]}
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <select aria-label="Người nhận" value={recipient} onChange={(e) => update('recipient', e.target.value)} className={selectClass}>
            <option value="">Mọi người nhận</option>
            {RECIPIENTS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <select aria-label="Ngân sách" value={budget} onChange={(e) => update('budget', e.target.value)} className={selectClass}>
            {BUDGETS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </select>
          <select aria-label="Sắp xếp" value={sort} onChange={(e) => update('sort', e.target.value)} className={selectClass}>
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
      </div>

      {failed ? (
        <p role="alert" className="py-14 text-center text-sm text-slate-600">
          Chưa tải được hộp quà. Kiểm tra kết nối mạng rồi tải lại trang nhé.
        </p>
      ) : combos === null ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-80 rounded-2xl bg-slate-100 animate-pulse" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-14 px-4 text-center bg-white rounded-2xl border border-slate-200 space-y-3">
          <p className="text-sm text-slate-600">Chưa có hộp nào khớp với lựa chọn này.</p>
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white text-sm font-semibold"
          >
            Xem tất cả hộp quà
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {filtered.map((c) => <ComboCard key={c.id} combo={c} />)}
        </div>
      )}
    </div>
  );
}
