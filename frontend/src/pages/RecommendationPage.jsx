import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Gift, Info, ShoppingBag, Sparkles } from 'lucide-react';
import api, { formatVND } from '../api/client';
import ChipRow from '../components/ChipRow';
import ProductImage from '../components/ProductImage';
import { useCart } from '../context/CartContext';
import { HOBBIES, OCCASIONS, RECIPIENTS } from '../utils/giftOptions';

const BUDGETS = [
  { value: '0-150000', label: 'Dưới 150k' },
  { value: '100000-300000', label: '100k – 300k' },
  { value: '300000-500000', label: '300k – 500k' },
  { value: '500000-1000000', label: '500k – 1 triệu' },
];
const SCENARIOS = [
  { label: 'Sinh nhật người yêu', recipient: 'Người yêu', occasion: 'Sinh nhật', hobby: 'Lãng mạn', budget: '300000-500000' },
  { label: 'Quà cho bạn thân', recipient: 'Bạn bè', occasion: 'Sinh nhật', hobby: 'Dễ thương', budget: '100000-300000' },
  { label: 'Cảm ơn đồng nghiệp', recipient: 'Đồng nghiệp', occasion: 'Cảm ơn', hobby: 'Tối giản', budget: '100000-300000' },
];
const CUSTOM_BUDGET = 'custom';

function matchBadge(percent) {
  if (percent >= 70) return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  if (percent >= 35) return 'text-amber-800 bg-amber-50 border-amber-200';
  return 'text-slate-600 bg-slate-100 border-slate-200';
}

function CriteriaSelect({ label, value, options, onChange }) {
  return (
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-base sm:text-sm font-normal text-slate-900 bg-white"
      >
        <option value="">Bất kỳ</option>
        {options.map((x) => <option key={x}>{x}</option>)}
      </select>
    </label>
  );
}

function SuggestedBox({ data }) {
  const query = data.items.map((i) => `${i.product_id}:${i.quantity}`).join(',');
  return (
    <section className="p-4 sm:p-5 rounded-2xl bg-white border border-rose-200">
      <div className="flex flex-col lg:flex-row lg:items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-slate-900 flex items-center gap-2">
            <Gift className="w-5 h-5 text-brand-600" aria-hidden="true" /> Hộp quà phối riêng cho bạn
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {data.box.name} · đã dùng {data.used_capacity}/{data.box.max_capacity} đơn vị sức chứa
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {data.items.map((it) => (
              <div key={it.product_id} className="flex items-center gap-2 pr-3 rounded-xl border border-slate-200 bg-slate-50 max-w-full">
                <ProductImage src={it.image_url} alt="" className="w-12 h-12 rounded-l-xl object-cover shrink-0" />
                <span className="text-xs min-w-0">
                  <span className="block font-semibold text-slate-800 truncate max-w-[180px]">{it.name}</span>
                  <span className="block text-brand-700 font-bold tabular-nums">{formatVND(it.price)}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center lg:flex-col lg:items-end justify-between gap-3 shrink-0">
          <div className="text-xl font-extrabold text-brand-700 tabular-nums">{formatVND(data.total_price)}</div>
          <Link
            to={`/builder?box=${data.box.id}&items=${query}`}
            className="min-h-[44px] px-4 inline-flex items-center justify-center rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700"
          >
            Mở trong trình thiết kế
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function RecommendationPage() {
  const [searchParams] = useSearchParams();
  const fromUrl = (key, allowed, fallback) => (allowed.includes(searchParams.get(key)) ? searchParams.get(key) : fallback);
  const [criteria, setCriteria] = useState(() => ({
    recipient: fromUrl('recipient', RECIPIENTS, ''),
    occasion: fromUrl('occasion', OCCASIONS, 'Sinh nhật'),
    hobby: fromUrl('hobby', HOBBIES, ''),
    budget: '100000-300000',
  }));
  const [customMax, setCustomMax] = useState('400000');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState({});
  const requestSeq = useRef(0);
  const { addProduct, addCombo } = useCart();

  const suggest = async (next, max = customMax) => {
    const [min, rangeMax] = next.budget === CUSTOM_BUDGET ? [0, Number(max)] : next.budget.split('-').map(Number);
    if (!(rangeMax >= 10000)) {
      setError('Nhập ngân sách từ 10.000đ trở lên nhé.');
      return;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/recommendations/suggest', {
        recipient: next.recipient,
        occasion: next.occasion,
        hobby: next.hobby,
        budget_min: min,
        budget_max: rangeMax,
      });
      if (seq === requestSeq.current) setResult(res.data.data);
    } catch (err) {
      if (seq === requestSeq.current) setError(err?.response?.data?.message || 'Chưa tải được gợi ý. Vui lòng thử lại.');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const change = (patch) => {
    const next = { ...criteria, ...patch };
    setCriteria(next);
    if (next.budget !== CUSTOM_BUDGET) suggest(next);
  };

  useEffect(() => {
    suggest(criteria);
  }, []);

  const suggestions = result?.suggestions || [];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 flex items-center gap-2">
        <Sparkles className="w-6 h-6 text-amber-500 shrink-0" aria-hidden="true" /> Gợi ý quà tặng
      </h1>
      <p className="text-sm text-slate-500 mt-1 mb-4">Chọn nhanh một tình huống, hoặc tự chỉnh tiêu chí bên dưới.</p>

      <div className="flex flex-wrap gap-2 mb-5">
        {SCENARIOS.map(({ label, ...preset }) => (
          <button
            key={label}
            type="button"
            onClick={() => change(preset)}
            className="min-h-[44px] px-4 rounded-full border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 space-y-4 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <CriteriaSelect label="Người nhận" value={criteria.recipient} options={RECIPIENTS} onChange={(v) => change({ recipient: v })} />
          <CriteriaSelect label="Dịp tặng" value={criteria.occasion} options={OCCASIONS} onChange={(v) => change({ occasion: v })} />
          <CriteriaSelect label="Phong cách" value={criteria.hobby} options={HOBBIES} onChange={(v) => change({ hobby: v })} />
        </div>
        <div>
          <div className="text-xs font-semibold text-slate-600 mb-1.5">Ngân sách</div>
          <ChipRow
            label="Ngân sách"
            value={criteria.budget}
            onChange={(v) => change({ budget: v })}
            options={[...BUDGETS, { value: CUSTOM_BUDGET, label: 'Số khác' }]}
          />
          {criteria.budget === CUSTOM_BUDGET && (
            <form
              className="mt-3 flex gap-2 max-w-sm"
              onSubmit={(e) => {
                e.preventDefault();
                suggest(criteria);
              }}
            >
              <input
                type="number"
                min={10000}
                step={10000}
                inputMode="numeric"
                aria-label="Ngân sách tối đa (đồng)"
                value={customMax}
                onChange={(e) => setCustomMax(e.target.value)}
                className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-300 text-base sm:text-sm"
              />
              <button type="submit" className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white text-sm font-semibold">
                Tìm quà
              </button>
            </form>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-6 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">{error}</div>
      )}

      {result && (
        <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {result.suggested_box && <SuggestedBox data={result.suggested_box} />}

          {suggestions.length === 0 ? (
            <div className="p-6 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm space-y-3">
              <p>{result.hint}</p>
              <Link to="/builder" className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-brand-600 text-white font-semibold">
                <Gift className="w-4 h-4" aria-hidden="true" /> Tự thiết kế hộp quà
              </Link>
            </div>
          ) : (
            <>
              {!result.has_exact_match && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5 text-xs sm:text-sm">
                  <Info className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" aria-hidden="true" />
                  Chưa có món nào khớp đủ mọi tiêu chí. Dưới đây là những món gần nhất, kèm mức độ khớp thực tế.
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
                {suggestions.map((s) => {
                  const key = `${s.kind}-${s.id}`;
                  const isCombo = s.kind === 'combo';
                  const detailUrl = isCombo ? `/combos/${s.id}` : `/products/${s.id}`;
                  return (
                    <article key={key} className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md transition">
                      <Link to={detailUrl} className="block aspect-square bg-slate-50 overflow-hidden">
                        <ProductImage src={s.image_url} alt={s.name} className="w-full h-full object-cover" />
                      </Link>
                      <div className="p-3 sm:p-4 flex-1 flex flex-col">
                        <span className={`self-start text-[11px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${matchBadge(s.match_percent)}`}>
                          Khớp {s.match_percent}%
                        </span>
                        <Link to={detailUrl} className="font-semibold text-xs sm:text-sm text-slate-900 mt-1.5 line-clamp-2 hover:text-brand-600">
                          {s.name}
                        </Link>
                        <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                          {s.match_reasons.slice(0, 3).map((r) => <li key={r}>{r}</li>)}
                        </ul>
                        {isCombo && (
                          <input
                            maxLength={100}
                            aria-label={`Lời chúc kèm ${s.name}`}
                            value={messages[s.id] || ''}
                            onChange={(e) => setMessages((prev) => ({ ...prev, [s.id]: e.target.value }))}
                            placeholder="Lời chúc trên thiệp..."
                            className="mt-2 w-full min-h-[44px] px-2.5 rounded-lg border border-slate-200 text-base sm:text-xs"
                          />
                        )}
                        <div className="mt-auto pt-3">
                          <div className="font-extrabold text-sm sm:text-base text-brand-700 tabular-nums">{formatVND(s.price)}</div>
                          <button
                            type="button"
                            onClick={() => (isCombo ? addCombo({ ...s, max_qty: s.stock }, messages[s.id]) : addProduct(s, 1))}
                            className="mt-2 w-full min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" /> Thêm giỏ
                          </button>
                          <Link
                            to={isCombo ? `/builder?comboId=${s.id}` : `/builder?add=${s.id}`}
                            className="mt-2 w-full min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 text-brand-700 text-xs font-semibold text-center hover:bg-rose-50"
                          >
                            <Gift className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {isCombo ? 'Tùy chỉnh hộp' : 'Phối vào hộp quà'}
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
