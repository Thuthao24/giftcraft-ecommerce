import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Mail, Pencil, ShoppingBag } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { ComboPhotos, ComboPrice, canDeliverToday } from '../components/ComboCard';
import Commitments from '../components/Commitments';
import ProductImage from '../components/ProductImage';
import QuantityStepper from '../components/QuantityStepper';
import ReviewList from '../components/ReviewList';
import { StarRating } from '../components/StarRating';
import { useCart } from '../context/CartContext';
import { stockStatus } from '../utils/stock';

export default function ComboDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addCombo, addProduct, hub, showToast } = useCart();
  const [combo, setCombo] = useState(null);
  const [upgrades, setUpgrades] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [loading, setLoading] = useState(true);
  const [qty, setQty] = useState(1);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setCombo(null);
    setChosen([]);
    setQty(1);
    setMessage('');
    api
      .get(`/giftbox/combos/${id}`)
      .then((r) => current && setCombo(r.data.data))
      .catch(() => {})
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [id]);

  useEffect(() => {
    api
      .get('/giftbox/options')
      .then((r) => {
        const { cards = [], wraps = [] } = r.data.data || {};
        const led = wraps.filter((w) => /led/i.test(w.name));
        setUpgrades([...led, ...cards.filter((c) => /pop-up|3d|vintage|ép kim/i.test(c.name))].filter((p) => Number(p.stock) > 0));
      })
      .catch(() => {});
  }, []);

  if (loading) return <div className="max-w-5xl mx-auto p-8 text-center text-slate-500">Đang mở hộp quà...</div>;
  if (!combo) {
    return (
      <div className="max-w-xl mx-auto p-10 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-bold text-slate-900">Không tìm thấy hộp quà này</h1>
        <p className="text-sm text-slate-500">Hộp quà không tồn tại hoặc GiftCraft đã ngừng bán.</p>
        <Link to="/combos" className="inline-flex items-center min-h-[44px] px-5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
          Xem hộp quà khác
        </Link>
      </div>
    );
  }

  const stock = stockStatus(combo.max_available_qty, 'bộ');
  const maxQty = Number(combo.max_available_qty);
  const ownIds = new Set(combo.items.map((i) => i.product_id));
  const offered = upgrades.filter((u) => !ownIds.has(u.id) && Number(u.stock) >= qty);
  const chosenUpgrades = offered.filter((u) => chosen.includes(u.id));
  const total = (Number(combo.price) + chosenUpgrades.reduce((s, u) => s + Number(u.price), 0)) * qty;

  const submit = async ({ checkout }) => {
    setBusy(true);
    const ok = await addCombo(combo, message, { quantity: qty, silent: true });
    let added = 0;
    if (ok) {
      for (const u of chosenUpgrades) {
        if (await addProduct(u, qty, { silent: true })) added += 1;
      }
    }
    setBusy(false);
    if (!ok) return;
    if (checkout) navigate('/cart');
    else if (added === chosenUpgrades.length) showToast(`Đã thêm "${combo.name}" vào giỏ hàng!`);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <Link to="/combos" className="inline-flex items-center gap-1 min-h-[44px] text-sm text-slate-500 hover:text-brand-600 mb-2">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Tất cả hộp quà
      </Link>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 grid md:grid-cols-2 gap-6 sm:gap-8 items-start">
        <div className="min-w-0 space-y-4">
          <div className="rounded-xl overflow-hidden border border-slate-100">
            <ComboPhotos combo={combo} className="aspect-square" />
          </div>
          <section>
            <h2 className="font-bold text-slate-900 mb-2">Bên trong hộp có gì?</h2>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {combo.items.map((it) => (
                <li key={it.product_id}>
                  <Link to={`/products/${it.product_id}`} className="flex items-center gap-3 p-2.5 hover:bg-rose-50">
                    <ProductImage src={it.image_url} alt="" className="w-14 h-14 rounded-lg object-cover bg-slate-50 shrink-0" />
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="block font-semibold text-slate-900 line-clamp-2">{it.name}</span>
                      {(it.dimensions || it.material) && (
                        <span className="block text-xs text-slate-500 truncate">{[it.dimensions, it.material].filter(Boolean).join(' · ')}</span>
                      )}
                    </span>
                    <span className="text-right text-xs shrink-0">
                      <span className="block font-bold text-slate-700">×{it.quantity}</span>
                      <span className="block text-slate-500 tabular-nums">{formatVND(Number(it.price) * Number(it.quantity))}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 break-words">{combo.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {combo.review_count > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <StarRating value={combo.avg_rating} count={combo.review_count} size="w-4 h-4" /> ({combo.review_count})
              </span>
            )}
            <span className={`font-semibold ${stock.className}`}>{stock.label}</span>
            {stock.available && canDeliverToday(hub) && (
              <span className="font-semibold text-emerald-700">Giao được trong ngày tại TP.HCM</span>
            )}
          </div>
          <div className="mt-3 flex items-end gap-3">
            <ComboPrice combo={combo} large />
            {Number(combo.savings_percent) > 0 && (
              <span className="mb-1 px-2 py-1 rounded-lg bg-rose-100 text-brand-700 text-xs font-bold">
                Rẻ hơn mua lẻ {formatVND(combo.savings_amount)}
              </span>
            )}
          </div>
          {combo.description && <p className="text-sm text-slate-600 mt-3 leading-relaxed break-words">{combo.description}</p>}

          {stock.available && (
            <div className="mt-5 space-y-5">
              {offered.length > 0 && (
                <fieldset>
                  <legend className="text-sm font-semibold text-slate-900 mb-2">Nâng cấp hộp quà (không bắt buộc)</legend>
                  <div className="space-y-2">
                    {offered.map((u) => (
                      <label
                        key={u.id}
                        className={`flex items-center gap-3 min-h-[52px] p-2 rounded-xl border cursor-pointer ${
                          chosen.includes(u.id) ? 'border-brand-600 bg-rose-50' : 'border-slate-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={chosen.includes(u.id)}
                          onChange={(e) => setChosen((prev) => (e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id)))}
                          className="w-5 h-5 accent-brand-600 shrink-0"
                        />
                        <ProductImage src={u.image_url} alt="" className="w-10 h-10 rounded-lg object-cover bg-slate-50 shrink-0" />
                        <span className="min-w-0 flex-1 text-xs font-medium text-slate-800">{u.name}</span>
                        <span className="text-xs font-bold text-brand-700 shrink-0 tabular-nums">+{formatVND(u.price)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <label htmlFor="combo-message" className="font-semibold text-emerald-700 inline-flex items-center gap-1.5">
                    <Mail className="w-4 h-4 shrink-0" aria-hidden="true" /> Lời chúc trên thiệp tặng kèm miễn phí
                  </label>
                  <span className="text-slate-500 tabular-nums shrink-0">{message.length}/100</span>
                </div>
                <textarea
                  id="combo-message"
                  rows={2}
                  maxLength={100}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Ví dụ: Chúc mừng sinh nhật, luôn vui nhé!"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-brand-500"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <QuantityStepper value={qty} max={maxQty} onChange={setQty} label={combo.name} maxHint={`Chỉ còn ${maxQty} bộ`} />
                <div className="text-right">
                  <div className="text-xs text-slate-500">Tạm tính</div>
                  <div className="text-xl font-extrabold text-brand-700 tabular-nums">{formatVND(total)}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:gap-3 text-sm font-semibold">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submit({ checkout: false })}
                  className="min-h-[48px] px-3 inline-flex items-center justify-center gap-2 rounded-xl border border-brand-600 text-brand-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" /> Thêm vào giỏ
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submit({ checkout: true })}
                  className="min-h-[48px] px-3 rounded-xl bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  Mua ngay
                </button>
              </div>
            </div>
          )}
          <Link
            to={`/builder?comboId=${combo.id}`}
            className="mt-3 w-full min-h-[48px] px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-rose-50 border border-rose-200 text-brand-700 font-semibold text-sm hover:bg-rose-100"
          >
            <Pencil className="w-4 h-4" aria-hidden="true" /> Tùy chỉnh hộp này
          </Link>
          <p className="mt-1.5 text-xs text-slate-500 text-center">Hộp tùy chỉnh tính theo giá lẻ từng món.</p>
        </div>
      </div>

      <div className="mt-4"><Commitments /></div>

      <section className="mt-8 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">Khách đã mua hộp này ({combo.review_count})</h2>
        <ReviewList reviews={combo.reviews} emptyText="Hộp này chưa có đánh giá nào." />
      </section>
    </div>
  );
}
