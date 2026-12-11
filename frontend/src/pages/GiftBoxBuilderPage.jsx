import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Gift,
  Check,
  AlertCircle,
  Plus,
  Minus,
  ShoppingBag,
  Search,
  RotateCcw,
  Sparkles,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';
import GiftBoxVisualPreview from '../components/GiftBoxVisualPreview';

const CARD_TEMPLATES = [
  'Chúc mừng sinh nhật thật rực rỡ và luôn hạnh phúc nhé!',
  'Cảm ơn vì đã luôn ở bên cạnh. Yêu bạn thật nhiều!',
  'Chúc bạn luôn xinh đẹp, rạng ngời và bình an mỗi ngày!',
  'Mừng tốt nghiệp! Chúc chặng đường mới thật thành công!',
];

function useIsDesktopLg() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mql = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    if (mql.addEventListener) {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return isDesktop;
}

export default function GiftBoxBuilderPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectAppliedRef = useRef(false);
  const { addCustomBox } = useCart();
  const isDesktopLg = useIsDesktopLg();

  const [options, setOptions] = useState({ boxes: [], cards: [], wraps: [], gifts: [] });
  const [loading, setLoading] = useState(true);
  const [selectedBox, setSelectedBox] = useState(null);
  const [selectedItems, setSelectedItems] = useState({}); // { productId: qty }
  const [selectedCardId, setSelectedCardId] = useState('');
  const [selectedWrapId, setSelectedWrapId] = useState('');
  const [cardMessage, setCardMessage] = useState('');
  const [giftCategory, setGiftCategory] = useState('');
  const [giftQuery, setGiftQuery] = useState('');
  const [mobilePreviewExpanded, setMobilePreviewExpanded] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .get('/giftbox/options')
      .then((r) => {
        const data = r.data.data || { boxes: [], cards: [], wraps: [], gifts: [] };
        setOptions(data);
        const defaultBox = data.boxes?.[1] || data.boxes?.[0] || null;
        if (defaultBox) setSelectedBox(defaultBox);
        if (data.cards?.length) setSelectedCardId(String(data.cards[0].id));
        if (data.wraps?.length) setSelectedWrapId(String(data.wraps[0].id));

        // Support deep-link /builder?add=<productId>
        const addId = Number(searchParams.get('add'));
        if (addId && !preselectAppliedRef.current) {
          preselectAppliedRef.current = true;
          const matchGift = (data.gifts || []).find((g) => Number(g.id) === addId && Number(g.stock) > 0);
          if (matchGift) {
            setSelectedItems({ [matchGift.id]: 1 });
          }
        }
      })
      .catch(() => setError('Không thể tải dữ liệu sản phẩm từ máy chủ.'))
      .finally(() => setLoading(false));
  }, [searchParams]);

  const giftCategories = useMemo(() => {
    const map = new Map();
    for (const g of options.gifts) {
      if (g.category_slug && !map.has(g.category_slug)) {
        map.set(g.category_slug, { slug: g.category_slug, name: g.category_name });
      }
    }
    return Array.from(map.values());
  }, [options.gifts]);

  const filteredGifts = useMemo(() => {
    const kw = giftQuery.trim().toLowerCase();
    return options.gifts.filter((g) => {
      if (giftCategory && g.category_slug !== giftCategory) return false;
      if (kw && !`${g.name} ${g.sku} ${g.category_name}`.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [options.gifts, giftCategory, giftQuery]);

  const selectedGiftEntries = useMemo(() => {
    return Object.entries(selectedItems)
      .map(([pid, qty]) => {
        const gift = options.gifts.find((x) => x.id === Number(pid));
        return gift ? { gift, qty } : null;
      })
      .filter(Boolean);
  }, [selectedItems, options.gifts]);

  const usedCapacity = selectedGiftEntries.reduce(
    (sum, { gift, qty }) => sum + Number(gift.capacity_units) * qty,
    0
  );
  const maxCapacity = selectedBox ? Number(selectedBox.max_capacity) : 0;
  const remaining = Math.max(0, maxCapacity - usedCapacity);

  const itemsTotal = selectedGiftEntries.reduce(
    (sum, { gift, qty }) => sum + Number(gift.price) * qty,
    0
  );
  const cardObj = options.cards.find((c) => String(c.id) === selectedCardId) || null;
  const wrapObj = options.wraps.find((w) => String(w.id) === selectedWrapId) || null;
  const totalPrice =
    (selectedBox ? Number(selectedBox.price) : 0) +
    itemsTotal +
    (cardObj ? Number(cardObj.price) : 0) +
    (wrapObj ? Number(wrapObj.price) : 0);

  const handleSelectBox = (box) => {
    setError('');
    if (usedCapacity > Number(box.max_capacity)) {
      setError(
        `Các món đã chọn đang chiếm ${usedCapacity} đv, lớn hơn sức chứa của "${box.name}" (${box.max_capacity} đv). Hãy bỏ bớt món hoặc chọn hộp lớn hơn.`
      );
      return;
    }
    setSelectedBox(box);
  };

  const changeGiftQty = (gift, delta) => {
    setError('');
    const cur = selectedItems[gift.id] || 0;
    const next = cur + delta;
    if (next <= 0) {
      const copy = { ...selectedItems };
      delete copy[gift.id];
      setSelectedItems(copy);
      return;
    }
    if (next > Number(gift.stock)) {
      setError(`Sản phẩm "${gift.name}" chỉ còn ${gift.stock} sản phẩm trong kho.`);
      return;
    }
    if (delta > 0 && Number(gift.capacity_units) > remaining) {
      setError(
        `Không đủ chỗ trống! Hộp hiện còn ${remaining} đv, món "${gift.name}" cần ${gift.capacity_units} đv. Hãy chọn mẫu hộp lớn hơn ở Bước 1.`
      );
      return;
    }
    setSelectedItems({ ...selectedItems, [gift.id]: next });
  };

  const removeGiftItem = (giftId) => {
    setError('');
    const copy = { ...selectedItems };
    delete copy[giftId];
    setSelectedItems(copy);
  };

  const handleClearItems = () => {
    setSelectedItems({});
    setError('');
  };

  const handleAddBoxToCart = async () => {
    setError('');
    const itemsArr = selectedGiftEntries.map(({ gift, qty }) => ({
      product_id: gift.id,
      quantity: qty,
    }));
    if (!selectedBox || itemsArr.length === 0) {
      setError('Vui lòng chọn mẫu hộp và ít nhất 1 món quà bên trong.');
      return;
    }
    if (cardMessage.length > 100) {
      setError('Lời chúc trên thiệp tối đa 100 ký tự.');
      return;
    }
    if (cardMessage.trim().length > 0 && !selectedCardId) {
      setError('Vui lòng chọn mẫu thiệp trước khi nhập lời chúc.');
      return;
    }
    setSubmitting(true);
    try {
      // Authoritative backend price, capacity & stock verification
      const res = await api.post('/giftbox/preview', {
        box_product_id: selectedBox.id,
        items: itemsArr,
        card_product_id: selectedCardId ? Number(selectedCardId) : null,
        card_message: cardMessage,
        wrap_product_id: selectedWrapId ? Number(selectedWrapId) : null,
      });
      const added = addCustomBox(res.data.data);
      if (added) {
        navigate('/cart');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Không thể kiểm tra hộp quà.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-8 lg:pb-10">
      {/* Page Header */}
      <div className="mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-brand-700 text-xs font-semibold mb-2">
            <Sparkles className="w-3.5 h-3.5" /> Trải nghiệm tự phối hộp quà trực quan
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 flex items-center gap-2">
            <Gift className="w-6 h-6 sm:w-7 sm:h-7 text-brand-600 shrink-0" />
            <span>Thiết kế Hộp Quà Tự Chọn</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Chọn hộp quà, thêm từng sản phẩm thật từ cửa hàng và xem hình ảnh hộp quà cập nhật trực tiếp trước khi thêm vào giỏ.
          </p>
        </div>
        {selectedGiftEntries.length > 0 && (
          <button
            type="button"
            onClick={handleClearItems}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:text-red-600 hover:border-red-200 self-start sm:self-auto shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Xóa các món đã chọn
          </button>
        )}
      </div>

      {error && (
        <div className="mb-5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Mobile/Tablet Visual Gift Box Preview Card (Mounted ONLY below lg to avoid duplicate DOM & hidden lazy images) */}
      {!isDesktopLg && (
        <div className="mb-5 bg-white rounded-2xl border border-rose-200 shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setMobilePreviewExpanded((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between bg-rose-50/70 border-b border-rose-100 text-left"
          >
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-brand-600 shrink-0" />
                <span className="truncate">Hộp quà của bạn ({selectedGiftEntries.reduce((s, e) => s + e.qty, 0)} món)</span>
              </div>
              <div className="text-xs text-brand-700 font-bold mt-0.5">
                Tổng tạm tính: {formatVND(totalPrice)} · {usedCapacity}/{maxCapacity} đv
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 shrink-0">
              {mobilePreviewExpanded ? (
                <>Thu gọn <ChevronUp className="w-4 h-4" /></>
              ) : (
                <>Xem hộp <ChevronDown className="w-4 h-4" /></>
              )}
            </span>
          </button>

          {mobilePreviewExpanded && (
            <div className="p-4">
              <GiftBoxVisualPreview
                selectedBox={selectedBox}
                selectedGiftEntries={selectedGiftEntries}
                cardObj={cardObj}
                cardMessage={cardMessage}
                wrapObj={wrapObj}
                usedCapacity={usedCapacity}
                maxCapacity={maxCapacity}
                remaining={remaining}
                onChangeQty={changeGiftQty}
                onRemoveItem={removeGiftItem}
                compact
              />
            </div>
          )}
        </div>
      )}

      {/* Main Responsive 2-Column Layout (Desktop: Left steps 7 cols, Right sticky visual preview 5 cols) */}
      <div className="grid lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left: Interactive Configurator Steps */}
        <div className="lg:col-span-7 space-y-6">
          {/* Step 1: Boxes */}
          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-bold text-base sm:text-lg text-slate-900">
                1. Chọn mẫu hộp quà ({options.boxes.length} mẫu)
              </h2>
              <span className="text-xs text-slate-500 shrink-0">Chọn size phù hợp</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {options.boxes.map((b) => {
                const active = selectedBox?.id === b.id;
                const tooSmall = usedCapacity > Number(b.max_capacity);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleSelectBox(b)}
                    className={`p-2.5 sm:p-3 rounded-xl border text-left transition flex items-center gap-2.5 sm:gap-3 ${
                      active
                        ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 shadow-sm'
                        : tooSmall
                          ? 'border-slate-200 opacity-60 hover:border-amber-300'
                          : 'border-slate-200 hover:border-rose-300'
                    }`}
                  >
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden bg-slate-50 border border-slate-100 shrink-0">
                      <ProductImage src={b.image_url} alt={b.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1">
                        <span className="font-semibold text-xs sm:text-sm text-slate-900 line-clamp-2 leading-snug">
                          {b.name}
                        </span>
                        {active && <Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Tối đa <strong>{b.max_capacity} đv</strong>
                        {b.dimensions ? ` · ${b.dimensions}` : ''}
                      </div>
                      <div className="text-xs sm:text-sm font-extrabold text-brand-700 mt-1">
                        {formatVND(b.price)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Step 2: Real Products Selector */}
          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base sm:text-lg text-slate-900">
                  2. Chọn sản phẩm đặt vào hộp ({filteredGifts.length} món)
                </h2>
                <p className="text-xs text-slate-500">
                  Toàn bộ ảnh, tên và giá sản phẩm đồng bộ trực tiếp từ cơ sở dữ liệu.
                </p>
              </div>
              <div className="relative w-full sm:w-56">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={giftQuery}
                  onChange={(e) => setGiftQuery(e.target.value)}
                  placeholder="Tìm món quà..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs focus:outline-none focus:border-brand-500"
                />
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              <button
                type="button"
                onClick={() => setGiftCategory('')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  giftCategory === ''
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
                }`}
              >
                Tất cả ({options.gifts.length})
              </button>
              {giftCategories.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => setGiftCategory(c.slug)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                    giftCategory === c.slug
                      ? 'bg-brand-600 text-white border-brand-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="rounded-xl border border-slate-200 p-2.5 animate-pulse">
                    <div className="aspect-square rounded-lg bg-slate-100" />
                    <div className="h-3 bg-slate-100 rounded mt-2 w-3/4" />
                    <div className="h-6 bg-slate-100 rounded mt-2" />
                  </div>
                ))}
              </div>
            ) : filteredGifts.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500">
                Không có sản phẩm phù hợp với từ khóa "{giftQuery}".
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5 max-h-[560px] overflow-y-auto pr-1">
                {filteredGifts.map((g) => {
                  const qty = selectedItems[g.id] || 0;
                  const outOfStock = Number(g.stock) < 1;
                  const cantFit = Number(g.capacity_units) > remaining;
                  const maxReached = qty >= Number(g.stock);

                  return (
                    <div
                      key={g.id}
                      className={`rounded-xl border overflow-hidden flex flex-col transition ${
                        qty > 0
                          ? 'border-brand-500 bg-rose-50/40 ring-1 ring-brand-500/30 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-rose-300'
                      }`}
                    >
                      <div className="relative aspect-square bg-slate-50 overflow-hidden">
                        <ProductImage src={g.image_url} alt={g.name} className="w-full h-full object-cover" />
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-white/90 text-[10px] font-bold text-slate-700 shadow-sm">
                          {g.capacity_units} đv
                        </span>
                        {qty > 0 && (
                          <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-extrabold shadow">
                            Trong hộp: {qty}
                          </span>
                        )}
                      </div>

                      <div className="p-2.5 flex-1 flex flex-col">
                        <div className="text-[10px] font-semibold text-brand-600 truncate">{g.category_name}</div>
                        <div className="font-semibold text-xs text-slate-900 line-clamp-2 min-h-[2rem] mt-0.5">
                          {g.name}
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                          <span className="font-extrabold text-brand-700 text-xs sm:text-sm">
                            {formatVND(g.price)}
                          </span>
                          <span>Kho: {g.stock}</span>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-100">
                          {qty > 0 ? (
                            <div className="flex items-center justify-between gap-1">
                              <button
                                type="button"
                                aria-label={`Giảm ${g.name}`}
                                onClick={() => changeGiftQty(g, -1)}
                                className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="text-sm font-extrabold text-slate-900">{qty}</span>
                              <button
                                type="button"
                                aria-label={`Tăng ${g.name}`}
                                onClick={() => changeGiftQty(g, 1)}
                                disabled={outOfStock || cantFit || maxReached}
                                className="w-8 h-8 rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-400 flex items-center justify-center"
                                title={outOfStock ? 'Hết hàng' : maxReached ? 'Đạt giới hạn tồn kho' : cantFit ? 'Hộp không đủ chỗ trống' : 'Thêm 1'}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => changeGiftQty(g, 1)}
                              disabled={outOfStock || cantFit}
                              className="w-full py-2 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500 flex items-center justify-center gap-1 transition"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {outOfStock ? 'Hết hàng' : cantFit ? 'Hết chỗ' : 'Thêm vào hộp'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Step 3: Card, Wrap & Message */}
          <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-5">
            <h2 className="font-bold text-base sm:text-lg text-slate-900">
              3. Chọn thiệp, kiểu gói quà & viết lời chúc
            </h2>

            {/* Cards visual selector */}
            <div>
              <label className="block text-xs sm:text-sm font-semibold text-slate-700 mb-2">
                Mẫu thiệp chúc mừng (có tính phí)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCardId('');
                    setCardMessage('');
                  }}
                  className={`p-2.5 rounded-xl border text-left text-xs transition ${
                    selectedCardId === ''
                      ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 font-semibold'
                      : 'border-slate-200 hover:border-rose-300'
                  }`}
                >
                  <div className="text-slate-800">Không dùng thiệp</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">0đ · Không ghi lời chúc</div>
                </button>
                {options.cards.map((c) => {
                  const active = String(c.id) === selectedCardId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCardId(String(c.id))}
                      className={`p-2 rounded-xl border text-left transition flex items-center gap-2 ${
                        active
                          ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600'
                          : 'border-slate-200 hover:border-rose-300'
                      }`}
                    >
                      <ProductImage src={c.image_url} alt={c.name} className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-50" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-tight">{c.name}</div>
                        <div className="text-[11px] font-bold text-brand-700 mt-0.5">+{formatVND(c.price)}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Wraps visual selector */}
            <div>
              <label className="block text-xs sm:text-sm font-semibold text-slate-700 mb-2">
                Kiểu gói quà & Ruy băng
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedWrapId('')}
                  className={`p-2.5 rounded-xl border text-left text-xs transition ${
                    selectedWrapId === ''
                      ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 font-semibold'
                      : 'border-slate-200 hover:border-rose-300'
                  }`}
                >
                  <div className="text-slate-800">Gói cơ bản</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">0đ · Chống sốc tiêu chuẩn</div>
                </button>
                {options.wraps.map((w) => {
                  const active = String(w.id) === selectedWrapId;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setSelectedWrapId(String(w.id))}
                      className={`p-2 rounded-xl border text-left transition flex items-center gap-2 ${
                        active
                          ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600'
                          : 'border-slate-200 hover:border-rose-300'
                      }`}
                    >
                      <ProductImage src={w.image_url} alt={w.name} className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-50" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-tight">{w.name}</div>
                        <div className="text-[11px] font-bold text-brand-700 mt-0.5">+{formatVND(w.price)}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card Message */}
            <div>
              <div className="flex justify-between text-xs sm:text-sm mb-1.5">
                <label className="font-semibold text-slate-700">Lời chúc ghi trên thiệp</label>
                <span className={`text-xs font-semibold ${cardMessage.length > 100 ? 'text-red-600' : 'text-slate-500'}`}>
                  {cardMessage.length}/100 ký tự
                </span>
              </div>
              <textarea
                rows={2}
                maxLength={100}
                disabled={!selectedCardId}
                value={cardMessage}
                onChange={(e) => setCardMessage(e.target.value)}
                placeholder={
                  selectedCardId
                    ? 'Nhập lời chúc ngắn gọn (tối đa 100 ký tự)...'
                    : 'Vui lòng chọn một mẫu thiệp phía trên để viết lời chúc'
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {CARD_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    disabled={!selectedCardId}
                    onClick={() => setCardMessage(tpl)}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-rose-50 text-brand-700 hover:bg-rose-100 border border-rose-200 disabled:opacity-40"
                  >
                    + {tpl.slice(0, 28)}...
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Right: Desktop Sticky Visual Preview + Price Breakdown + CTA */}
        <aside className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
          <div className="bg-white rounded-2xl border border-rose-200 p-4 sm:p-5 shadow-sm space-y-4">
            {/* Desktop visual box preview (mounted ONLY on >= lg to prevent duplicate hidden lazy images) */}
            {isDesktopLg && (
              <div>
                <GiftBoxVisualPreview
                  selectedBox={selectedBox}
                  selectedGiftEntries={selectedGiftEntries}
                  cardObj={cardObj}
                  cardMessage={cardMessage}
                  wrapObj={wrapObj}
                  usedCapacity={usedCapacity}
                  maxCapacity={maxCapacity}
                  remaining={remaining}
                  onChangeQty={changeGiftQty}
                  onRemoveItem={removeGiftItem}
                />
              </div>
            )}

            {/* Detailed Price Breakdown */}
            <div className="space-y-2 text-xs sm:text-sm lg:border-t lg:border-slate-100 lg:pt-3">
              <div className="font-bold text-slate-900">Chi tiết giá hộp quà</div>
              <div className="flex justify-between gap-2 text-slate-600">
                <span className="truncate">Hộp: {selectedBox?.name || 'Chưa chọn'}</span>
                <span className="font-semibold shrink-0">{formatVND(selectedBox?.price || 0)}</span>
              </div>
              {selectedGiftEntries.map(({ gift, qty }) => (
                <div key={gift.id} className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">{gift.name} × {qty}</span>
                  <span className="shrink-0">{formatVND(Number(gift.price) * qty)}</span>
                </div>
              ))}
              {cardObj && (
                <div className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">Thiệp: {cardObj.name}</span>
                  <span className="shrink-0">{formatVND(cardObj.price)}</span>
                </div>
              )}
              {wrapObj && (
                <div className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">Gói quà: {wrapObj.name}</span>
                  <span className="shrink-0">{formatVND(wrapObj.price)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-3 flex justify-between items-center">
              <span className="font-bold text-slate-900">Tổng hộp quà</span>
              <span className="text-xl sm:text-2xl font-extrabold text-brand-700">{formatVND(totalPrice)}</span>
            </div>

            <button
              type="button"
              onClick={handleAddBoxToCart}
              disabled={submitting || !selectedBox || selectedGiftEntries.length === 0}
              className="w-full py-3.5 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 flex items-center justify-center gap-2 transition disabled:opacity-50 shadow-sm"
            >
              <ShoppingBag className="w-4 h-4" />
              {submitting ? 'Đang kiểm tra tồn kho & giá...' : 'Thêm Hộp Quà vào Giỏ Hàng'}
            </button>
            <p className="text-[11px] text-slate-400 text-center">
              * Giá bán & tồn kho từng món sẽ được máy chủ xác thực lại trước khi tạo đơn.
            </p>
          </div>
        </aside>
      </div>

      {/* Mobile & Tablet Fixed Bottom Action Bar (sits above bottom nav on phones, flush bottom on tablets) */}
      <div className="lg:hidden fixed bottom-[58px] md:bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-rose-200 px-4 py-2.5 shadow-[0_-4px_16px_rgba(15,23,42,0.08)]">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-500 truncate">
              {selectedGiftEntries.reduce((s, e) => s + e.qty, 0)} món · {usedCapacity}/{maxCapacity} đv
            </div>
            <div className="text-base font-extrabold text-brand-700">{formatVND(totalPrice)}</div>
          </div>
          <button
            type="button"
            onClick={handleAddBoxToCart}
            disabled={submitting || !selectedBox || selectedGiftEntries.length === 0}
            className="px-4 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-700 disabled:opacity-50 flex items-center gap-1.5 shrink-0 shadow-sm"
          >
            <ShoppingBag className="w-4 h-4" />
            {submitting ? 'Đang xử lý...' : 'Thêm vào giỏ'}
          </button>
        </div>
      </div>
    </div>
  );
}
