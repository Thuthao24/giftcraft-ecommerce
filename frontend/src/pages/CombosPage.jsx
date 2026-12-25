import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, ShoppingBag, Sparkles, Clock, CheckCircle2 } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';
import { formatHubLabel } from '../utils/labels';

const OCCASIONS = ['Tất cả', 'Sinh nhật', 'Valentine', '8/3', 'Kỷ niệm', 'Giáng sinh', 'Tốt nghiệp'];

export default function CombosPage() {
  const [combos, setCombos] = useState([]);
  const [occasion, setOccasion] = useState('Tất cả');
  const [addedId, setAddedId] = useState(null);
  const [messages, setMessages] = useState({});
  const { addCombo, hub } = useCart();

  useEffect(() => {
    api.get('/giftbox/combos').then((r) => setCombos(r.data.data || [])).catch(() => {});
  }, []);

  const filtered = combos.filter((c) => {
    if (occasion === 'Tất cả') return true;
    return String(c.occasions || '').toLowerCase().includes(occasion.toLowerCase());
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 bg-rose-50 px-3 py-1 rounded-full">
            <Clock className="w-3.5 h-3.5" /> {hub === 'Ho Chi Minh' ? 'Giao nhanh 2–4h tại TP.HCM' : `Khu vực: ${formatHubLabel(hub)}`}
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mt-2 flex items-center gap-2">
            <Package className="w-6 h-6 sm:w-7 sm:h-7 text-brand-600 shrink-0" />
            <span>Bộ sưu tập Hộp Quà Có Sẵn ({combos.length} Combo)</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Phối sẵn tinh tế từ các sản phẩm thật, tiết kiệm 10% so với mua lẻ — minh bạch từng món bên trong hộp & trừ tồn kho từng thành phần.
          </p>
        </div>
        <Link
          to="/builder"
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 text-brand-700 font-semibold text-sm hover:bg-rose-100 shrink-0"
        >
          <Sparkles className="w-4 h-4" /> Hoặc tự phối hộp riêng →
        </Link>
      </div>

      {/* Quick Occasion Chips with right-edge horizontal scroll fade cue on mobile */}
      <div className="relative mb-6">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 pr-8">
          {OCCASIONS.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => setOccasion(o)}
              className={`px-4 py-2 sm:py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                occasion === o
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
              }`}
            >
              {o}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none sm:hidden absolute right-0 top-0 bottom-2 w-9 bg-gradient-to-l from-rose-50/95 via-rose-50/60 to-transparent"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
        {filtered.map((c) => {
          const isOutOfStock = (c.items || []).some(
            (it) => !Number(it.is_active ?? 1) || Number(it.stock) < Number(it.quantity || 1)
          );
          const cardMsg = messages[c.id] || '';
          const giftThumbs = (c.items || []).filter((it) => it.item_type === 'gift' && it.image_url).slice(0, 3);

          return (
            <div
              key={c.id}
              className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md transition"
            >
              {/* Visual Combo Photo Collage using real synced product images */}
              <div className="relative bg-slate-50">
                {giftThumbs.length >= 3 ? (
                  <div className="grid grid-cols-3 gap-0.5 aspect-[16/10] bg-rose-100/50">
                    {giftThumbs.map((it) => (
                      <ProductImage
                        key={it.product_id}
                        src={it.image_url}
                        alt={it.name}
                        className="w-full h-full object-cover"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="aspect-[16/10]">
                    <ProductImage src={c.image_url} alt={c.name} className="w-full h-full object-cover" />
                  </div>
                )}
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-brand-600 text-white text-xs font-bold shadow">
                  Tiết kiệm 10%
                </span>
                {hub === 'Ho Chi Minh' && (
                  <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow">
                    Giao trong ngày
                  </span>
                )}
              </div>

              <div className="p-4 sm:p-5 flex-1 flex flex-col">
                <div className="text-xs text-slate-400 font-mono">{c.code} · {c.occasions}</div>
                <h2 className="font-bold text-base sm:text-lg text-slate-900 mt-1">{c.name}</h2>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{c.description}</p>

                {/* What's inside the box */}
                <div className="mt-3 p-3 rounded-xl bg-rose-50/50 border border-rose-100 text-xs">
                  <div className="font-bold text-slate-800 mb-1.5">Bên trong hộp gồm ({c.items?.length || 0} thành phần):</div>
                  <ul className="space-y-1 text-slate-600">
                    {(c.items || []).map((it) => (
                      <li key={it.product_id} className="flex justify-between gap-2">
                        <span className="truncate">• {it.name} (×{it.quantity})</span>
                        <span className="text-slate-400 shrink-0">Kho: {it.stock}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Optional combo greeting message (<= 100 chars) */}
                <div className="mt-3">
                  <input
                    maxLength={100}
                    value={cardMsg}
                    onChange={(e) => setMessages({ ...messages, [c.id]: e.target.value })}
                    placeholder="Lời chúc kèm combo (tùy chọn, ≤ 100 ký tự)..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-base sm:text-xs focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div className="mt-auto pt-4 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-400 line-through">
                      {formatVND(
                        (() => {
                          const componentSum = (c.items || []).reduce(
                            (sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1),
                            0
                          );
                          return componentSum > Number(c.price)
                            ? componentSum
                            : Math.round(Number(c.price) / 0.9 / 1000) * 1000;
                        })()
                      )}
                    </div>
                    <div className="text-lg sm:text-xl font-extrabold text-brand-700">{formatVND(c.price)}</div>
                  </div>
                  <button
                    type="button"
                    disabled={isOutOfStock}
                    onClick={() => {
                      const ok = addCombo(c, cardMsg);
                      if (ok) {
                        setAddedId(c.id);
                        setTimeout(() => setAddedId(null), 1500);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition disabled:bg-slate-300 shrink-0"
                  >
                    {isOutOfStock ? (
                      'Hết hàng'
                    ) : addedId === c.id ? (
                      <><CheckCircle2 className="w-4 h-4" /> Đã thêm!</>
                    ) : (
                      <><ShoppingBag className="w-4 h-4" /> Chọn hộp này</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
