import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Gift,
  Check,
  AlertCircle,
  Plus,
  Minus,
  ShoppingBag,
  Search,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Mail,
  Pencil,
  ArrowLeft,
  Eye,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';
import GiftBoxVisualPreview from '../components/GiftBoxVisualPreview';
import FreeshipBar from '../components/FreeshipBar';
import Modal from '../components/Modal';
import { freeshipMethod, useShippingMethods } from '../utils/shipping';
import { stockStatus } from '../utils/stock';

const BUILDER_DRAFT_KEY = 'giftcraft_builder_draft_v1';

const CARD_TEMPLATES = [
  'Chúc mừng sinh nhật thật rực rỡ và luôn hạnh phúc nhé!',
  'Cảm ơn vì đã luôn ở bên cạnh. Yêu bạn thật nhiều!',
  'Chúc bạn luôn xinh đẹp, rạng ngời và bình an mỗi ngày!',
  'Mừng tốt nghiệp! Chúc chặng đường mới thật thành công!',
];

const MOBILE_GIFTS_STEP = 8;
const PRESET_ITEM_COUNT = 3;
const PRESETS = [
  { label: 'Dễ thương', hobby: 'Dễ thương' },
  { label: 'Thư giãn', hobby: 'Thư giãn' },
  { label: 'Lãng mạn', hobby: 'Lãng mạn' },
];

// A plain box suits any recipient, so it is the starting point (not the first colourful one)
function pickDefaultBox(boxes) {
  const inStock = boxes.filter((b) => Number(b.stock) > 0);
  return inStock.find((b) => /kraft/i.test(b.name)) || inStock.find((b) => /trắng|kem/i.test(b.name)) || inStock[0] || null;
}

// Keep only gifts that are in stock and fit the box; returns { [productId]: quantity }
function fitGifts(wanted, gifts, box) {
  const picked = {};
  let free = Number(box?.max_capacity || 0);
  for (const { product_id, quantity } of wanted) {
    const gift = gifts.find((g) => Number(g.id) === Number(product_id) && Number(g.stock) > 0);
    if (!gift) continue;
    const unit = Number(gift.capacity_units || 0);
    const room = unit > 0 ? Math.floor(free / unit) : Number(gift.stock);
    const qty = Math.min(Math.max(1, Math.trunc(Number(quantity)) || 1), Number(gift.stock), room);
    if (qty < 1) continue;
    picked[gift.id] = qty;
    free -= unit * qty;
  }
  return picked;
}

function smallestBoxFor(wanted, boxes, gifts) {
  const needed = wanted.reduce((sum, w) => {
    const gift = gifts.find((g) => Number(g.id) === Number(w.product_id));
    return sum + Number(gift?.capacity_units || 0) * Number(w.quantity || 1);
  }, 0);
  const inStock = boxes.filter((b) => Number(b.stock) > 0).sort((a, b) => a.max_capacity - b.max_capacity);
  return inStock.find((b) => Number(b.max_capacity) >= needed) || inStock[inStock.length - 1] || null;
}

// One best-fitting gift per category that carries the preset's style tag
function buildPreset(hobby, boxes, gifts) {
  const usedCategories = new Set();
  const wanted = [];
  for (const g of gifts) {
    const tagged = String(g.hobbies || '').toLowerCase().split(',').some((t) => t.trim() === hobby.toLowerCase());
    if (!tagged || Number(g.stock) < 1 || usedCategories.has(g.category_slug)) continue;
    usedCategories.add(g.category_slug);
    wanted.push({ product_id: g.id, quantity: 1 });
    if (wanted.length === PRESET_ITEM_COUNT) break;
  }
  const box = smallestBoxFor(wanted, boxes, gifts);
  return { box, items: fitGifts(wanted, gifts, box) };
}

function readBuilderDraft() {
  try {
    const raw = localStorage.getItem(BUILDER_DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearBuilderDraft() {
  try {
    localStorage.removeItem(BUILDER_DRAFT_KEY);
  } catch (_) {}
}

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
  const initKeyRef = useRef('');
  const { cart, cartReady, hub, addCustomBox, updateCustomBox } = useCart();
  const shippingMethods = useShippingMethods();
  const isDesktopLg = useIsDesktopLg();

  const editCartItemParam = searchParams.get('editCartItem');
  const addParam = searchParams.get('add');
  const comboParam = searchParams.get('comboId');
  const boxParam = searchParams.get('box');
  const itemsParam = searchParams.get('items');

  const [options, setOptions] = useState({ boxes: [], cards: [], wraps: [], gifts: [] });
  const [loading, setLoading] = useState(true);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [editingCartItem, setEditingCartItem] = useState(null); // box line in the cart

  const [selectedBox, setSelectedBox] = useState(null);
  const [selectedItems, setSelectedItems] = useState({}); // { productId: qty }
  const [selectedCardId, setSelectedCardId] = useState('');
  const [selectedWrapId, setSelectedWrapId] = useState('');
  const [cardMessage, setCardMessage] = useState('');
  const [giftCategory, setGiftCategory] = useState('');
  const [giftQuery, setGiftQuery] = useState('');
  const [onlyFitting, setOnlyFitting] = useState(false);
  const [mobileGiftLimit, setMobileGiftLimit] = useState(MOBILE_GIFTS_STEP);
  const [quickViewGift, setQuickViewGift] = useState(null);
  const [notice, setNotice] = useState('');
  const [mobilePreviewExpanded, setMobilePreviewExpanded] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (editCartItemParam && !cartReady) return undefined;
    const initKey = [editCartItemParam, addParam, comboParam, boxParam, itemsParam].join('|');
    if (initKeyRef.current === initKey && options.boxes.length > 0) return undefined;
    initKeyRef.current = initKey;

    let cancelled = false;
    setLoading(true);
    setDraftHydrated(false);
    setError('');
    setNotice('');

    const hydrate = async () => {
      try {
        const res = await api.get('/giftbox/options');
        if (cancelled) return;
        const data = res.data.data || { boxes: [], cards: [], wraps: [], gifts: [] };
        setOptions(data);

        const boxes = data.boxes || [];
        const cards = data.cards || [];
        const wraps = data.wraps || [];
        const gifts = data.gifts || [];
        const firstInStockBox = pickDefaultBox(boxes);

        // Priority 1: Edit Mode (?editCartItem=<cart_item_id>)
        if (editCartItemParam) {
          const targetBox = cart.custom_boxes.find(
            (b) => String(b.id) === editCartItemParam || String(b.cart_item_id) === editCartItemParam
          );

          if (targetBox) {
            setEditingCartItem(targetBox);
            const matchedBox =
              boxes.find((b) => Number(b.id) === Number(targetBox.box_product_id) && Number(b.stock) > 0) ||
              firstInStockBox;
            setSelectedBox(matchedBox);

            const keptItems = fitGifts(targetBox.items || [], gifts, matchedBox);
            setSelectedItems(keptItems);

            const matchedCard = cards.find(
              (c) => Number(c.id) === Number(targetBox.card_product_id) && Number(c.stock) > 0
            );
            setSelectedCardId(matchedCard ? String(matchedCard.id) : '');
            setCardMessage(String(targetBox.card_message || '').slice(0, 100));

            const matchedWrap = wraps.find(
              (w) => Number(w.id) === Number(targetBox.wrap_product_id) && Number(w.stock) > 0
            );
            setSelectedWrapId(matchedWrap ? String(matchedWrap.id) : '');

            // FIX-35: never drop anything from the customer's own box without saying so
            const dropped = [
              Number(matchedBox?.id) !== Number(targetBox.box_product_id) && targetBox.box_name,
              ...(targetBox.items || []).filter((i) => !keptItems[i.product_id]).map((i) => i.name),
              targetBox.card_product_id && !matchedCard && targetBox.card_name,
              targetBox.wrap_product_id && !matchedWrap && targetBox.wrap_name,
            ].filter(Boolean);
            const reduced = (targetBox.items || []).filter((i) => keptItems[i.product_id] < i.quantity).map((i) => i.name);
            setNotice(
              [
                dropped.length && `Đã hết hàng nên được bỏ ra: ${dropped.join(', ')}. Hãy chọn món khác thay thế.`,
                reduced.length && `Giảm số lượng vì không đủ hàng: ${reduced.join(', ')}.`,
                targetBox.card_message && !matchedCard && 'Lời chúc vẫn được giữ, bạn chỉ cần chọn mẫu thiệp khác.',
              ]
                .filter(Boolean)
                .join(' ')
            );
            setDraftHydrated(true);
            return;
          }

          setEditingCartItem(null);
          setError('Không tìm thấy hộp quà cần chỉnh sửa trong giỏ hàng. Bạn có thể thiết kế hộp mới tại đây.');
        } else {
          setEditingCartItem(null);
        }

        const startWith = (box, items, message) => {
          setSelectedBox(box);
          setSelectedItems(items);
          setSelectedCardId('');
          setSelectedWrapId('');
          setCardMessage('');
          setNotice(message);
          setDraftHydrated(true);
        };

        // FIX-18: start from a ready-made combo
        if (Number(comboParam) > 0) {
          try {
            const comboRes = await api.get(`/giftbox/combos/${Number(comboParam)}`);
            if (cancelled) return;
            const combo = comboRes.data.data;
            const wanted = combo.items.filter((i) => i.item_type === 'gift');
            const comboBox = combo.items.find((i) => i.item_type === 'box');
            const box =
              boxes.find((b) => Number(b.id) === Number(comboBox?.product_id) && Number(b.stock) > 0) ||
              smallestBoxFor(wanted, boxes, gifts);
            const items = fitGifts(wanted, gifts, box);
            const left = wanted.filter((i) => !items[i.product_id]).map((i) => i.name);
            const missing = left.length ? ` Đã hết hàng hoặc không vừa hộp nên chưa được thêm: ${left.join(', ')}.` : '';
            startWith(box, items, `Đang tùy chỉnh từ "${combo.name}". Hộp tự thiết kế tính theo giá lẻ từng món.${missing}`);
            const card = cards.find((c) => combo.items.some((i) => i.product_id === c.id) && Number(c.stock) > 0);
            const wrap = wraps.find((w) => combo.items.some((i) => i.product_id === w.id) && Number(w.stock) > 0);
            setSelectedCardId(card ? String(card.id) : '');
            setSelectedWrapId(wrap ? String(wrap.id) : '');
            return;
          } catch (_) {
            if (cancelled) return;
            setError('Không tìm thấy hộp quà mẫu này. Bạn có thể thiết kế hộp mới tại đây.');
          }
        }

        // FIX-20: start from the suggested box (?box=<id>&items=<productId>:<qty>,...)
        if (itemsParam) {
          const wanted = itemsParam.split(',').map((part) => {
            const [product_id, quantity] = part.split(':').map(Number);
            return { product_id, quantity };
          });
          const box =
            boxes.find((b) => Number(b.id) === Number(boxParam) && Number(b.stock) > 0) || smallestBoxFor(wanted, boxes, gifts);
          startWith(box, fitGifts(wanted, gifts, box), 'Đã xếp sẵn hộp quà gợi ý. Bạn có thể đổi món, thêm thiệp và lời chúc.');
          return;
        }

        // Priority 2: Deep-link /builder?add=<productId> (added to the saved draft when it fits)
        const addId = Number(addParam);
        if (addId > 0) {
          const matchGift = gifts.find((g) => Number(g.id) === addId && Number(g.stock) > 0);
          if (matchGift) {
            const draft = readBuilderDraft();
            const draftBox = boxes.find((b) => Number(b.id) === Number(draft?.boxId) && Number(b.stock) > 0);
            const kept = Object.entries(draft?.selectedItems || {})
              .filter(([pid]) => Number(pid) !== addId)
              .map(([product_id, quantity]) => ({ product_id: Number(product_id), quantity }));
            const wanted = [...kept, { product_id: addId, quantity: 1 }];
            const box = draftBox && fitGifts(wanted, gifts, draftBox)[addId] ? draftBox : smallestBoxFor(wanted, boxes, gifts);
            let items = fitGifts(wanted, gifts, box);
            if (!items[addId]) items = fitGifts([wanted[wanted.length - 1], ...kept], gifts, box);
            startWith(box, items, `Đã thêm "${matchGift.name}" vào hộp.`);
            const keptCard = cards.find((c) => Number(c.id) === Number(draft?.cardId) && Number(c.stock) > 0);
            const keptWrap = wraps.find((w) => Number(w.id) === Number(draft?.wrapId) && Number(w.stock) > 0);
            setSelectedCardId(keptCard ? String(keptCard.id) : '');
            setCardMessage(keptCard ? String(draft.cardMessage || '').slice(0, 100) : '');
            setSelectedWrapId(keptWrap ? String(keptWrap.id) : '');
            return;
          }
        }

        // Priority 3: Auto-saved localStorage draft (FIX-13)
        const draft = readBuilderDraft();
        if (draft && typeof draft === 'object') {
          const draftBox =
            boxes.find((b) => Number(b.id) === Number(draft.boxId) && Number(b.stock) > 0) ||
            firstInStockBox;
          const restoredItems = fitGifts(
            Object.entries(draft.selectedItems || {}).map(([product_id, quantity]) => ({ product_id, quantity })),
            gifts,
            draftBox
          );

          const draftCard = draft.cardId
            ? cards.find((c) => Number(c.id) === Number(draft.cardId) && Number(c.stock) > 0)
            : null;
          const draftWrap = draft.wrapId
            ? wraps.find((w) => Number(w.id) === Number(draft.wrapId) && Number(w.stock) > 0)
            : null;

          setSelectedBox(draftBox);
          setSelectedItems(restoredItems);
          setSelectedCardId(draftCard ? String(draftCard.id) : '');
          setSelectedWrapId(draftWrap ? String(draftWrap.id) : '');
          setCardMessage(draftCard ? String(draft.cardMessage || '').slice(0, 100) : '');
          setDraftHydrated(true);
          return;
        }

        // Priority 4: Fresh Default (First IN-STOCK box, NO pre-selected paid card or wrap)
        setSelectedBox(firstInStockBox);
        setSelectedItems({});
        setSelectedCardId('');
        setSelectedWrapId('');
        setCardMessage('');
        setDraftHydrated(true);
      } catch {
        if (!cancelled) setError('Không thể tải dữ liệu sản phẩm từ máy chủ.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    hydrate();
    return () => {
      cancelled = true;
    };
  }, [editCartItemParam, addParam, comboParam, boxParam, itemsParam, cartReady]);

  // Auto-persist builder draft in localStorage (only outside Edit Mode)
  useEffect(() => {
    if (!draftHydrated || editingCartItem) return;
    try {
      localStorage.setItem(
        BUILDER_DRAFT_KEY,
        JSON.stringify({
          boxId: selectedBox ? selectedBox.id : null,
          selectedItems,
          cardId: selectedCardId || '',
          wrapId: selectedWrapId || '',
          cardMessage: selectedCardId ? cardMessage : '',
        })
      );
    } catch (_) {}
  }, [draftHydrated, editingCartItem, selectedBox, selectedItems, selectedCardId, selectedWrapId, cardMessage]);

  const giftCategories = useMemo(() => {
    const map = new Map();
    for (const g of options.gifts) {
      if (g.category_slug && !map.has(g.category_slug)) {
        map.set(g.category_slug, { slug: g.category_slug, name: g.category_name });
      }
    }
    return Array.from(map.values());
  }, [options.gifts]);

  const selectedGiftEntries = useMemo(() => {
    return Object.entries(selectedItems)
      .map(([pid, qty]) => {
        const gift = options.gifts.find((x) => x.id === Number(pid));
        return gift ? { gift, qty } : null;
      })
      .filter(Boolean);
  }, [selectedItems, options.gifts]);

  const selectedItemCount = selectedGiftEntries.reduce((sum, { qty }) => sum + qty, 0);
  const usedCapacity = selectedGiftEntries.reduce(
    (sum, { gift, qty }) => sum + Number(gift.capacity_units) * qty,
    0
  );
  const maxCapacity = selectedBox ? Number(selectedBox.max_capacity) : 0;
  const remaining = Math.max(0, maxCapacity - usedCapacity);
  const isOverCapacity = usedCapacity > maxCapacity;

  const keyword = giftQuery.trim().toLowerCase();
  const filteredGifts = options.gifts.filter(
    (g) =>
      (!giftCategory || g.category_slug === giftCategory) &&
      (!keyword || `${g.name} ${g.category_name}`.toLowerCase().includes(keyword)) &&
      (!onlyFitting || selectedItems[g.id] || (Number(g.stock) > 0 && Number(g.capacity_units) <= remaining))
  );
  const visibleGifts = isDesktopLg ? filteredGifts : filteredGifts.slice(0, mobileGiftLimit);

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

  const cartSubtotal =
    cart.items.reduce((s, i) => s + i.price * i.quantity, 0) +
    cart.combos.reduce((s, c) => s + c.price * c.quantity, 0) +
    cart.custom_boxes
      .filter((b) => b.id !== editingCartItem?.id)
      .reduce((s, b) => s + b.total_box_price * b.quantity, 0);
  const freeshipAmount = cartSubtotal + totalPrice * Number(editingCartItem?.quantity || 1);

  const applyPreset = (preset) => {
    const { box, items } = buildPreset(preset.hobby, options.boxes, options.gifts);
    setError('');
    if (!Object.keys(items).length) {
      setError(`Các món phong cách "${preset.label}" đang tạm hết hàng. Bạn chọn từng món bên dưới nhé.`);
      return;
    }
    setSelectedBox(box);
    setSelectedItems(items);
    setNotice(`Đã xếp sẵn hộp phong cách "${preset.label}". Bạn có thể đổi bất kỳ món nào.`);
  };

  const handleSelectBox = (box) => {
    setError('');
    if (Number(box.stock) < 1) {
      setError(`Mẫu hộp "${box.name}" hiện đã hết hàng.`);
      return;
    }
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
      setError(`Sản phẩm "${gift.name}" chỉ còn ${gift.stock} sản phẩm.`);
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

  const handleResetBuilder = () => {
    setNotice('');
    setSelectedBox(pickDefaultBox(options.boxes));
    setSelectedItems({});
    setSelectedCardId('');
    setSelectedWrapId('');
    setCardMessage('');
    setError('');
    if (!editingCartItem) {
      clearBuilderDraft();
    }
  };

  const handleAddBoxToCart = async () => {
    setError('');
    const itemsArr = selectedGiftEntries.map(({ gift, qty }) => ({
      product_id: gift.id,
      quantity: qty,
    }));
    if (!selectedBox || Number(selectedBox.stock) < 1) {
      setError('Vui lòng chọn một mẫu hộp đang còn hàng.');
      return;
    }
    if (itemsArr.length === 0) {
      setError('Vui lòng chọn ít nhất 1 món quà bên trong hộp.');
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

    const boxPayload = {
      box_product_id: selectedBox.id,
      items: itemsArr,
      card_product_id: selectedCardId ? Number(selectedCardId) : null,
      card_message: cardMessage,
      wrap_product_id: selectedWrapId ? Number(selectedWrapId) : null,
    };

    setSubmitting(true);
    try {
      // Authoritative backend price, capacity & stock verification
      const res = await api.post('/giftbox/preview', boxPayload);

      if (editingCartItem) {
        if (await updateCustomBox(editingCartItem.id, res.data.data)) navigate('/cart');
        return;
      }

      const added = await addCustomBox(res.data.data);
      if (added) {
        clearBuilderDraft();
        navigate('/cart');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Không thể kiểm tra hộp quà.');
    } finally {
      setSubmitting(false);
    }
  };

  const hasCustomSelections =
    selectedGiftEntries.length > 0 || Boolean(selectedCardId) || Boolean(selectedWrapId) || Boolean(cardMessage);

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-8 lg:pb-10">
      {/* Edit Mode Banner */}
      {editingCartItem && (
        <div className="mb-4 p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-start gap-2 min-w-0">
            <Pencil className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="min-w-0">
              <strong>Chế độ chỉnh sửa hộp quà trong giỏ hàng:</strong> Mọi thay đổi về mẫu hộp, sản phẩm, thiệp, gói quà và lời chúc sẽ được lưu trực tiếp vào hộp hiện tại.
            </span>
          </div>
          <Link
            to="/cart"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-indigo-200 text-indigo-700 font-semibold text-xs hover:bg-indigo-100 shrink-0 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Quay lại giỏ hàng
          </Link>
        </div>
      )}

      {/* Page Header */}
      <div className="mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 flex items-center gap-2">
            <Gift className="w-6 h-6 sm:w-7 sm:h-7 text-brand-600 shrink-0" aria-hidden="true" />
            <span>{editingCartItem ? 'Chỉnh sửa Hộp Quà Tự Chọn' : 'Thiết kế Hộp Quà Tự Chọn'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Chọn hộp, thêm món, viết thiệp. Hộp quà của bạn hiện ra ngay khi bạn chọn.
          </p>
        </div>
        {!loading && (hasCustomSelections || !editingCartItem) && (
          <button
            type="button"
            onClick={handleResetBuilder}
            className="min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:text-red-600 hover:border-red-200 self-start sm:self-auto shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Làm mới hộp
          </button>
        )}
      </div>

      {error && (
        <div className="mb-5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && !error && (
        <p role="status" className="mb-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-brand-900 text-xs sm:text-sm">
          {notice}
        </p>
      )}

      {!loading && !editingCartItem && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 w-full sm:w-auto">Xếp sẵn theo phong cách:</span>
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => applyPreset(preset)}
              className="min-h-[44px] px-4 rounded-full border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      {/* Mobile/Tablet Visual Gift Box Preview Card (Mounted ONLY below lg to avoid duplicate DOM & hidden lazy images) */}
      {!isDesktopLg && (
        <div className="mb-5 bg-white rounded-2xl border border-rose-200 shadow-sm overflow-hidden">
          <button
            type="button"
            aria-expanded={mobilePreviewExpanded}
            onClick={() => setMobilePreviewExpanded((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 bg-rose-50/70 border-b border-rose-100 text-left"
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                <span className="truncate">Hộp quà của bạn ({selectedItemCount} món)</span>
              </div>
              <div className="text-xs font-bold mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="text-brand-700 tabular-nums">Tổng tạm tính: {formatVND(totalPrice)}</span>
                <span aria-hidden="true" className="text-rose-300">·</span>
                <span className={`tabular-nums ${isOverCapacity ? 'text-red-600' : 'text-brand-700'}`}>
                  {usedCapacity}/{maxCapacity} đv
                </span>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 shrink-0">
              {mobilePreviewExpanded ? (
                <>Thu gọn <ChevronUp className="w-4 h-4" aria-hidden="true" /></>
              ) : (
                <>Xem hộp <ChevronDown className="w-4 h-4" aria-hidden="true" /></>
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left: Interactive Configurator Steps */}
        <div className="min-w-0 lg:col-span-7 space-y-6">
          {/* Step 1: Boxes */}
          <section className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="font-bold text-base sm:text-lg text-slate-900 min-w-0">
                1. Chọn mẫu hộp quà ({options.boxes.length} mẫu)
              </h2>
              <span className="text-xs text-slate-500 shrink-0">Chọn size phù hợp</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {options.boxes.map((b) => {
                const active = selectedBox?.id === b.id;
                const outOfStock = Number(b.stock) < 1;
                const tooSmall = !outOfStock && usedCapacity > Number(b.max_capacity);
                return (
                  <button
                    key={b.id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => handleSelectBox(b)}
                    className={`min-w-0 w-full p-2.5 sm:p-3 rounded-xl border text-left transition flex items-center gap-2 sm:gap-3 disabled:opacity-50 disabled:cursor-not-allowed ${
                      active
                        ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 shadow-sm'
                        : outOfStock
                          ? 'border-slate-200 bg-slate-50'
                          : tooSmall
                            ? 'border-slate-200 opacity-60 hover:border-amber-300'
                            : 'border-slate-200 hover:border-rose-300'
                    }`}
                  >
                    <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-lg overflow-hidden bg-slate-50 border border-slate-100 shrink-0">
                      <ProductImage src={b.image_url} alt={b.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1">
                        <span className="font-semibold text-xs sm:text-sm text-slate-900 line-clamp-2 leading-snug break-words">
                          {b.name}
                        </span>
                        {active && <Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 break-words">
                        Tối đa <strong>{b.max_capacity} đv</strong>
                        {b.dimensions ? ` · ${b.dimensions}` : ''}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 mt-1">
                        <span className="text-xs sm:text-sm font-extrabold text-brand-700 truncate tabular-nums">
                          {formatVND(b.price)}
                        </span>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            outOfStock
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {outOfStock ? 'Hết hàng' : 'Còn hàng'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Step 2: Real Products Selector */}
          <section className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-bold text-base sm:text-lg text-slate-900">
                  2. Chọn món quà đặt vào hộp
                </h2>
                <p className="text-xs text-slate-500">
                  Hộp còn trống {remaining}/{maxCapacity} đơn vị. Mỗi món chiếm số đơn vị ghi trên ảnh.
                </p>
              </div>
              <div className="relative w-full sm:w-56 shrink-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" aria-hidden="true" />
                <input
                  value={giftQuery}
                  onChange={(e) => setGiftQuery(e.target.value)}
                  placeholder="Tìm món quà..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs focus:outline-none focus:border-brand-500"
                />
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 max-w-full">
              <button
                type="button"
                aria-pressed={onlyFitting}
                onClick={() => setOnlyFitting((v) => !v)}
                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  onlyFitting ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-emerald-700 border-emerald-300'
                }`}
              >
                Món vừa chỗ trống
              </button>
              <button
                type="button"
                onClick={() => setGiftCategory('')}
                className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  giftCategory === ''
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
                }`}
              >
                Tất cả
              </button>
              {giftCategories.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => setGiftCategory(c.slug)}
                  className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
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
                {onlyFitting
                  ? 'Không còn món nào vừa chỗ trống. Bạn có thể chọn hộp lớn hơn ở Bước 1.'
                  : 'Không có món nào khớp với tìm kiếm này.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5 lg:max-h-[640px] lg:overflow-y-auto lg:pr-1">
                {visibleGifts.map((g) => {
                  const qty = selectedItems[g.id] || 0;
                  const outOfStock = Number(g.stock) < 1;
                  const cantFit = Number(g.capacity_units) > remaining;
                  const maxReached = qty >= Number(g.stock);

                  return (
                    <div
                      key={g.id}
                      className={`min-w-0 rounded-xl border overflow-hidden flex flex-col transition ${
                        qty > 0
                          ? 'border-brand-500 bg-rose-50/40 ring-1 ring-brand-500/30 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-rose-300'
                      }`}
                    >
                      <div className="relative aspect-square bg-slate-50 overflow-hidden">
                        <button
                          type="button"
                          aria-label={`Xem nhanh ${g.name}`}
                          onClick={() => setQuickViewGift(g)}
                          className="block w-full h-full"
                        >
                          <ProductImage src={g.image_url} alt={g.name} className="w-full h-full object-cover" />
                          <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-white/95 text-slate-700 inline-flex items-center justify-center shadow-sm">
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        </button>
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-white/90 text-[10px] font-bold text-slate-700 shadow-sm">
                          {g.capacity_units} đv
                        </span>
                        {qty > 0 && (
                          <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-extrabold shadow">
                            Trong hộp: {qty}
                          </span>
                        )}
                      </div>

                      <div className="p-2.5 flex-1 flex flex-col min-w-0">
                        <div className="text-[10px] font-semibold text-brand-600 truncate">{g.category_name}</div>
                        <div className="font-semibold text-xs text-slate-900 line-clamp-2 min-h-[2rem] mt-0.5">
                          {g.name}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 mt-1">
                          <span className="font-extrabold text-brand-700 text-xs sm:text-sm tabular-nums">
                            {formatVND(g.price)}
                          </span>
                          <span className={`shrink-0 ${stockStatus(g.stock).className}`}>{stockStatus(g.stock).label}</span>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-100">
                          {qty > 0 ? (
                            <div className="flex items-center justify-between gap-1">
                              <button
                                type="button"
                                aria-label={`Giảm ${g.name}`}
                                onClick={() => changeGiftQty(g, -1)}
                                className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <span className="text-sm font-extrabold text-slate-900 tabular-nums">{qty}</span>
                              <button
                                type="button"
                                aria-label={`Tăng ${g.name}`}
                                onClick={() => changeGiftQty(g, 1)}
                                disabled={outOfStock || cantFit || maxReached}
                                className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-400 flex items-center justify-center"
                                title={outOfStock ? 'Hết hàng' : maxReached ? 'Đã chọn hết số hàng còn lại' : cantFit ? 'Hộp không đủ chỗ trống' : 'Thêm 1'}
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => changeGiftQty(g, 1)}
                              disabled={outOfStock || cantFit}
                              className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500 flex items-center justify-center gap-1 transition"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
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
            {!loading && visibleGifts.length < filteredGifts.length && (
              <button
                type="button"
                onClick={() => setMobileGiftLimit((n) => n + MOBILE_GIFTS_STEP)}
                className="w-full min-h-[44px] rounded-xl border border-rose-200 text-brand-700 text-sm font-semibold hover:bg-rose-50"
              >
                Xem thêm {Math.min(MOBILE_GIFTS_STEP, filteredGifts.length - visibleGifts.length)} món
              </button>
            )}
          </section>

          {/* Step 3: Card, Message & Wrap */}
          <section className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-5">
            <h2 className="font-bold text-base sm:text-lg text-slate-900">
              3. Chọn thiệp, viết lời chúc & kiểu gói quà
            </h2>

            {/* Cards visual selector */}
            <div className="min-w-0">
              <label className="block text-xs sm:text-sm font-semibold text-slate-700 mb-2">
                Mẫu thiệp chúc mừng (tùy chọn · có tính phí)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  aria-pressed={selectedCardId === ''}
                  onClick={() => {
                    setSelectedCardId('');
                    setCardMessage('');
                  }}
                  className={`min-w-0 w-full p-2.5 rounded-xl border text-left text-xs transition ${
                    selectedCardId === ''
                      ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 font-semibold'
                      : 'border-slate-200 hover:border-rose-300'
                  }`}
                >
                  <div className="text-slate-800 break-words">Không dùng thiệp</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 break-words">0đ · Không ghi lời chúc</div>
                </button>
                {options.cards.map((c) => {
                  const active = String(c.id) === selectedCardId;
                  const outOfStock = Number(c.stock) < 1;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={outOfStock}
                      aria-pressed={active}
                      onClick={() => {
                        if (!outOfStock) setSelectedCardId(String(c.id));
                      }}
                      className={`min-w-0 w-full p-2 rounded-xl border text-left transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                        active
                          ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600'
                          : outOfStock
                            ? 'border-slate-200 bg-slate-50'
                            : 'border-slate-200 hover:border-rose-300'
                      }`}
                    >
                      <ProductImage src={c.image_url} alt={c.name} className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-50" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-tight break-words">{c.name}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="text-[11px] font-bold text-brand-700 truncate tabular-nums">+{formatVND(c.price)}</span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                              outOfStock
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {outOfStock ? 'Hết hàng' : 'Còn hàng'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card Message (placed directly below card selector for clear discoverability) */}
            <div
              className={`min-w-0 rounded-xl border p-3.5 sm:p-4 transition-colors ${
                selectedCardId
                  ? 'border-rose-200 bg-rose-50/40'
                  : 'border-amber-200 bg-amber-50/40'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm mb-2">
                <label
                  htmlFor="card-message-input"
                  className="font-bold text-slate-900 inline-flex items-center gap-1.5 min-w-0"
                >
                  <Mail className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                  <span>Lời chúc ghi trên thiệp</span>
                </label>
                <span
                  className={`text-xs font-semibold tabular-nums shrink-0 ${
                    cardMessage.length > 100 ? 'text-red-600' : 'text-slate-600'
                  }`}
                >
                  {cardMessage.length}/100 ký tự
                </span>
              </div>

              {!selectedCardId && (
                <div
                  id="card-message-helper"
                  role="note"
                  className="mb-2.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
                >
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Chọn một mẫu thiệp để viết lời chúc</span>
                </div>
              )}

              <textarea
                id="card-message-input"
                rows={2}
                maxLength={100}
                disabled={!selectedCardId}
                aria-describedby={!selectedCardId ? 'card-message-helper' : undefined}
                value={cardMessage}
                onChange={(e) => setCardMessage(e.target.value)}
                placeholder={
                  selectedCardId
                    ? 'Nhập lời chúc ngắn gọn (tối đa 100 ký tự)...'
                    : 'Chọn một mẫu thiệp để viết lời chúc'
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-rose-200 bg-white text-base sm:text-sm text-slate-900 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:bg-slate-100 disabled:border-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors"
              />
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {CARD_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    disabled={!selectedCardId}
                    onClick={() => setCardMessage(tpl)}
                    className="min-h-[44px] sm:min-h-0 max-w-full text-left text-[11px] font-medium px-2.5 py-1.5 rounded-full bg-white text-brand-700 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    + {tpl.slice(0, 28)}...
                  </button>
                ))}
              </div>
            </div>

            {/* Wraps visual selector */}
            <div className="min-w-0">
              <label className="block text-xs sm:text-sm font-semibold text-slate-700 mb-2">
                Kiểu gói quà & Ruy băng (tùy chọn)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  aria-pressed={selectedWrapId === ''}
                  onClick={() => setSelectedWrapId('')}
                  className={`min-w-0 w-full p-2.5 rounded-xl border text-left text-xs transition ${
                    selectedWrapId === ''
                      ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600 font-semibold'
                      : 'border-slate-200 hover:border-rose-300'
                  }`}
                >
                  <div className="text-slate-800 break-words">Gói cơ bản</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 break-words">0đ · Chống sốc tiêu chuẩn</div>
                </button>
                {options.wraps.map((w) => {
                  const active = String(w.id) === selectedWrapId;
                  const outOfStock = Number(w.stock) < 1;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      disabled={outOfStock}
                      aria-pressed={active}
                      onClick={() => {
                        if (!outOfStock) setSelectedWrapId(String(w.id));
                      }}
                      className={`min-w-0 w-full p-2 rounded-xl border text-left transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                        active
                          ? 'border-brand-600 bg-rose-50 ring-1 ring-brand-600'
                          : outOfStock
                            ? 'border-slate-200 bg-slate-50'
                            : 'border-slate-200 hover:border-rose-300'
                      }`}
                    >
                      <ProductImage src={w.image_url} alt={w.name} className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-50" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-tight break-words">{w.name}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="text-[11px] font-bold text-brand-700 truncate tabular-nums">+{formatVND(w.price)}</span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                              outOfStock
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {outOfStock ? 'Hết hàng' : 'Còn hàng'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* Right: Desktop Sticky Visual Preview + Price Breakdown + CTA */}
        {/* The height leaves room for the floating support button under the panel */}
        <aside className="min-w-0 lg:col-span-5 lg:sticky lg:top-28 lg:max-h-[calc(100vh-12.5rem)] lg:overflow-y-auto space-y-4">
          <div className="min-w-0 bg-white rounded-2xl border border-rose-200 p-4 sm:p-5 shadow-sm space-y-4">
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
                <span className="font-semibold shrink-0 tabular-nums">{formatVND(selectedBox?.price || 0)}</span>
              </div>
              {selectedGiftEntries.map(({ gift, qty }) => (
                <div key={gift.id} className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">{gift.name} × {qty}</span>
                  <span className="shrink-0 tabular-nums">{formatVND(Number(gift.price) * qty)}</span>
                </div>
              ))}
              {cardObj && (
                <div className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">Thiệp: {cardObj.name}</span>
                  <span className="shrink-0 tabular-nums">{formatVND(cardObj.price)}</span>
                </div>
              )}
              {wrapObj && (
                <div className="flex justify-between gap-2 text-xs text-slate-600">
                  <span className="truncate">Gói quà: {wrapObj.name}</span>
                  <span className="shrink-0 tabular-nums">{formatVND(wrapObj.price)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-3 flex justify-between items-center">
              <span className="font-bold text-slate-900">Tổng hộp quà</span>
              <span className="text-xl sm:text-2xl font-extrabold text-brand-700 tabular-nums">{formatVND(totalPrice)}</span>
            </div>

            <FreeshipBar amount={freeshipAmount} method={freeshipMethod(shippingMethods, hub)} />

            <button
              type="button"
              onClick={handleAddBoxToCart}
              disabled={submitting || !selectedBox || Number(selectedBox.stock) < 1 || selectedGiftEntries.length === 0}
              className="w-full py-3.5 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 flex items-center justify-center gap-2 transition disabled:opacity-50 shadow-sm"
            >
              <ShoppingBag className="w-4 h-4" aria-hidden="true" />
              {submitting
                ? 'Đang kiểm tra...'
                : editingCartItem
                  ? 'Lưu thay đổi hộp quà'
                  : 'Thêm Hộp Quà vào Giỏ Hàng'}
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile & Tablet Fixed Bottom Action Bar (sits above bottom nav on phones, flush bottom on tablets) */}
      <div
        role="region"
        aria-label="Tóm tắt hộp quà và thêm vào giỏ"
        className="lg:hidden fixed bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-rose-200 px-3 sm:px-4 py-2.5 md:pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.08)]"
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0 flex-1" aria-live="polite">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-600 whitespace-nowrap">
                Tổng tạm tính
              </span>
              <span className="text-sm sm:text-base font-extrabold text-brand-700 tabular-nums whitespace-nowrap">
                {formatVND(totalPrice)}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-600">
              <span className="font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                {selectedItemCount} món
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span
                className={`inline-flex items-center gap-1 tabular-nums whitespace-nowrap ${
                  isOverCapacity
                    ? 'text-red-600 font-bold bg-red-50 border border-red-200 px-1.5 py-0.5 rounded-md'
                    : 'font-semibold text-slate-600'
                }`}
              >
                {isOverCapacity && <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />}
                <span>{usedCapacity}/{maxCapacity} đv</span>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAddBoxToCart}
            disabled={submitting || !selectedBox || Number(selectedBox.stock) < 1 || selectedGiftEntries.length === 0}
            className="min-h-[44px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-brand-600 text-white text-xs sm:text-sm font-bold hover:bg-brand-700 active:bg-brand-900 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 shrink-0 shadow-sm transition-colors"
          >
            <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {submitting
                ? 'Đang xử lý...'
                : editingCartItem
                  ? 'Lưu thay đổi'
                  : 'Thêm vào giỏ'}
            </span>
          </button>
        </div>
      </div>

      {quickViewGift && (
        <Modal title={quickViewGift.name} size="sm" onClose={() => setQuickViewGift(null)}>
          <ProductImage src={quickViewGift.image_url} alt={quickViewGift.name} className="w-full aspect-square object-cover rounded-xl bg-slate-50" />
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-lg font-extrabold text-brand-700 tabular-nums">{formatVND(quickViewGift.price)}</span>
            <span className={`text-xs font-semibold ${stockStatus(quickViewGift.stock).className}`}>
              {stockStatus(quickViewGift.stock).label}
            </span>
          </div>
          {quickViewGift.description && <p className="mt-2 break-words">{quickViewGift.description}</p>}
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {[
              ['Chỗ trong hộp', `${quickViewGift.capacity_units} đơn vị`],
              ['Kích thước', quickViewGift.dimensions],
              ['Chất liệu', quickViewGift.material],
              ['Màu sắc', quickViewGift.color],
              ['Trọng lượng', Number(quickViewGift.weight_g) > 0 ? `${Number(quickViewGift.weight_g)}g` : ''],
            ]
              .filter(([, value]) => value)
              .map(([name, value]) => (
                <React.Fragment key={name}>
                  <dt className="font-semibold">{name}</dt>
                  <dd className="text-slate-600">{value}</dd>
                </React.Fragment>
              ))}
          </dl>
          <button
            type="button"
            disabled={Number(quickViewGift.stock) < 1 || Number(quickViewGift.capacity_units) > remaining}
            onClick={() => {
              changeGiftQty(quickViewGift, 1);
              setQuickViewGift(null);
            }}
            className="mt-4 w-full min-h-[48px] rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500"
          >
            {Number(quickViewGift.stock) < 1
              ? 'Hết hàng'
              : Number(quickViewGift.capacity_units) > remaining
                ? 'Hộp không đủ chỗ trống'
                : 'Thêm vào hộp'}
          </button>
        </Modal>
      )}
    </div>
  );
}
