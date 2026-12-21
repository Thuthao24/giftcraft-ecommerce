import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Trash2,
  Tag,
  CreditCard,
  Truck,
  ShieldCheck,
  Plus,
  Minus,
  Clock,
  AlertTriangle,
  Gift,
  Sparkles,
  CheckCircle2,
  MapPin,
  X,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import ProductImage from '../components/ProductImage';
import {
  VN_PROVINCES,
  VN_DISTRICTS_BY_PROVINCE,
  provinceToHub,
  hubToDefaultProvince,
  parseStructuredAddress,
} from '../utils/vnLocations';

const TIME_SLOTS = ['08:00–12:00 (Sáng)', '13:00–17:00 (Chiều)', '17:00–21:00 (Tối)'];

function calcSavedVoucherDiscount(v, orderSubtotal) {
  const sub = Number(orderSubtotal || 0);
  if (sub <= 0 || sub < Number(v.min_order_value || 0)) return 0;
  let discount = 0;
  if (v.discount_type === 'percent') {
    discount = Math.round((sub * Number(v.discount_value)) / 100);
    if (v.max_discount !== null && v.max_discount !== undefined && discount > Number(v.max_discount)) {
      discount = Number(v.max_discount);
    }
  } else {
    discount = Number(v.discount_value);
  }
  return Math.max(0, Math.min(discount, sub));
}

export default function CartCheckoutPage() {
  const {
    cart,
    cartWarnings,
    hub,
    setHub,
    subtotal,
    addProduct,
    updateProductQty,
    updateComboQty,
    updateCustomBoxQty,
    removeProduct,
    removeCombo,
    removeCustomBox,
    clearCart,
    refreshCart,
  } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [shippingMethods, setShippingMethods] = useState([]);
  const [shippingMethodId, setShippingMethodId] = useState('');
  const [addons, setAddons] = useState([]);
  const [publicVouchers, setPublicVouchers] = useState([]);
  const [myWallet, setMyWallet] = useState([]);

  // Voucher states: 'auto' auto-applies highest-discount saved voucher; 'manual' respects user's chosen code; 'none' disables voucher
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherInfo, setVoucherInfo] = useState(null);
  const [voucherErr, setVoucherErr] = useState('');
  const [voucherSelectionMode, setVoucherSelectionMode] = useState('auto'); // 'auto' | 'manual' | 'none'
  const [manualAppliedCode, setManualAppliedCode] = useState('');
  const validateSeqRef = useRef(0);

  // Structured shipping address states (Province + District + Street/House)
  const [recipientName, setRecipientName] = useState(user?.full_name || '');
  const [recipientPhone, setRecipientPhone] = useState(user?.phone || '');
  const [shippingProvince, setShippingProvince] = useState(() => hubToDefaultProvince(hub));
  const [shippingDistrict, setShippingDistrict] = useState('');
  const [shippingStreet, setShippingStreet] = useState('');
  const [addressInitializedFromUser, setAddressInitializedFromUser] = useState(false);

  const [hidePrice, setHidePrice] = useState(false);
  // AUD-14: Vietnam UTC+7 date matches backend validation identically!
  const todayStr = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const [deliveryDate, setDeliveryDate] = useState(todayStr);

  const [deliveryTimeSlot, setDeliveryTimeSlot] = useState(TIME_SLOTS[1]);
  const [paymentMethod, setPaymentMethod] = useState('COD');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [attemptKey, setAttemptKey] = useState(() => `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    setAttemptKey(`web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  }, [cart]);

  useEffect(() => {
    if (user) {
      setRecipientName((prev) => prev || user.full_name || '');
      setRecipientPhone((prev) => prev || user.phone || '');
      if (!addressInitializedFromUser && user.default_address) {
        const parsed = parseStructuredAddress(user.default_address);
        if (parsed.province) {
          setShippingProvince(parsed.province);
          setHub(provinceToHub(parsed.province));
        }
        if (parsed.district) setShippingDistrict(parsed.district);
        if (parsed.street) setShippingStreet(parsed.street);
        setAddressInitializedFromUser(true);
      }
      refreshCart();
    }
  }, [user]);

  const effectiveHub = shippingProvince ? provinceToHub(shippingProvince) : hub;
  const isInnerCity = effectiveHub === 'Ho Chi Minh';
  const availableDistricts = VN_DISTRICTS_BY_PROVINCE[shippingProvince] || [];

  const filteredShippingMethods = shippingMethods.filter((m) =>
    isInnerCity ? m.zone === 'inner_city' || m.zone === 'all' : m.zone === 'outer_province' || m.zone === 'all'
  );

  const loadVouchers = (currentSub = subtotal) => {
    api.get('/vouchers/public').then((r) => setPublicVouchers(r.data.data || [])).catch(() => {});
    if (user) {
      api
        .get('/vouchers/my-wallet', { params: { subtotal: currentSub } })
        .then((r) => setMyWallet(r.data.data || []))
        .catch(() => {});
    }
  };

  useEffect(() => {
    api.get('/shipping/methods').then((r) => {
      setShippingMethods(r.data.data || []);
    });
    api.get('/products?max_price=200000&item_type=gift&limit=4').then((r) => setAddons(r.data.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    loadVouchers(subtotal);
  }, [user, subtotal]);

  useEffect(() => {
    if (filteredShippingMethods.length > 0) {
      const stillValid = filteredShippingMethods.some((m) => String(m.id) === shippingMethodId);
      if (!stillValid) {
        setShippingMethodId(String(filteredShippingMethods[0].id));
      }
    }
  }, [effectiveHub, shippingMethods]);

  // Rank saved wallet vouchers: eligible first, highest discount VND first
  const rankedSavedVouchers = useMemo(() => {
    const saved = myWallet.filter((w) => w.wallet_status === 'SAVED');
    return saved
      .map((w) => {
        const usable = w.computed_status === 'ACTIVE' || w.computed_status === 'FULLY_CLAIMED';
        const minOrder = Number(w.min_order_value || 0);
        const eligible = usable && subtotal > 0 && subtotal >= minOrder;
        const estimatedDiscount = eligible ? calcSavedVoucherDiscount(w, subtotal) : 0;
        const shortfall = usable && subtotal < minOrder ? Math.max(0, minOrder - subtotal) : 0;
        return {
          ...w,
          usable,
          eligible,
          estimatedDiscount,
          shortfall,
        };
      })
      .sort((a, b) => {
        if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
        if (a.estimatedDiscount !== b.estimatedDiscount) return b.estimatedDiscount - a.estimatedDiscount;
        if (a.usable !== b.usable) return a.usable ? -1 : 1;
        return new Date(a.end_at).getTime() - new Date(b.end_at).getTime();
      });
  }, [myWallet, subtotal]);

  const bestSavedVoucher = useMemo(
    () => rankedSavedVouchers.find((v) => v.eligible && v.estimatedDiscount > 0) || null,
    [rankedSavedVouchers]
  );

  // Auto-apply highest-discount saved voucher in 'auto' mode, or re-validate user's chosen code when subtotal changes
  useEffect(() => {
    if (!user || subtotal <= 0) {
      setVoucherInfo(null);
      return;
    }

    const seq = ++validateSeqRef.current;

    if (voucherSelectionMode === 'none') {
      setVoucherInfo(null);
      setVoucherErr('');
      return;
    }

    if (voucherSelectionMode === 'auto') {
      if (!bestSavedVoucher) {
        setVoucherInfo(null);
        setVoucherErr('');
        return;
      }
      api
        .post('/vouchers/validate', { code: bestSavedVoucher.code, subtotal })
        .then((res) => {
          if (validateSeqRef.current !== seq) return;
          setVoucherInfo(res.data.data);
          setVoucherCode(bestSavedVoucher.code);
          setVoucherErr('');
        })
        .catch(() => {
          if (validateSeqRef.current !== seq) return;
          setVoucherInfo(null);
        });
      return;
    }

    if (voucherSelectionMode === 'manual' && manualAppliedCode) {
      api
        .post('/vouchers/validate', { code: manualAppliedCode, subtotal })
        .then((res) => {
          if (validateSeqRef.current !== seq) return;
          setVoucherInfo(res.data.data);
          setVoucherErr('');
        })
        .catch((err) => {
          if (validateSeqRef.current !== seq) return;
          setVoucherInfo(null);
          setVoucherErr(err.response?.data?.message || `Mã ${manualAppliedCode} hiện chưa đủ điều kiện áp dụng.`);
        });
    }
  }, [user, subtotal, voucherSelectionMode, bestSavedVoucher?.code, bestSavedVoucher?.estimatedDiscount, manualAppliedCode]);

  const selectedShip = filteredShippingMethods.find((s) => String(s.id) === shippingMethodId) || filteredShippingMethods[0];
  const shippingFee = selectedShip
    ? subtotal >= Number(selectedShip.free_shipping_threshold)
      ? 0
      : Number(selectedShip.fee)
    : 0;
  const discount = voucherInfo ? Number(voucherInfo.discount_amount) : 0;
  const grandTotal = Math.max(0, subtotal - discount + shippingFee);

  const handleApplyVoucher = async (overrideCode, { asAuto = false } = {}) => {
    const targetCode = String(typeof overrideCode === 'string' ? overrideCode : voucherCode).trim().toUpperCase();
    setVoucherErr('');
    if (!targetCode) {
      setVoucherErr('Vui lòng nhập mã voucher.');
      return;
    }
    if (!user) {
      setVoucherErr('Vui lòng đăng nhập để áp dụng mã voucher.');
      return;
    }
    const seq = ++validateSeqRef.current;
    try {
      const res = await api.post('/vouchers/validate', { code: targetCode, subtotal });
      if (validateSeqRef.current !== seq) return;
      setVoucherCode(targetCode);
      setVoucherInfo(res.data.data);
      if (asAuto) {
        setVoucherSelectionMode('auto');
        setManualAppliedCode('');
      } else {
        setVoucherSelectionMode('manual');
        setManualAppliedCode(targetCode);
      }
    } catch (err) {
      if (validateSeqRef.current !== seq) return;
      setVoucherInfo(null);
      setVoucherErr(err.response?.data?.message || 'Mã voucher không hợp lệ.');
    }
  };

  const handleDeselectVoucher = () => {
    validateSeqRef.current += 1;
    setVoucherSelectionMode('none');
    setManualAppliedCode('');
    setVoucherInfo(null);
    setVoucherCode('');
    setVoucherErr('');
  };

  const handleSelectBestVoucher = () => {
    if (!bestSavedVoucher) return;
    handleApplyVoucher(bestSavedVoucher.code, { asAuto: true });
  };

  const handleClaimVoucher = async (voucherId) => {
    setVoucherErr('');
    if (!user) {
      setVoucherErr('Vui lòng đăng nhập để lưu mã vào Ví Voucher.');
      return;
    }
    try {
      await api.post(`/vouchers/${voucherId}/claim`);
      // If user hasn't explicitly opted out of vouchers, let auto-best evaluate the newly saved voucher too!
      if (voucherSelectionMode === 'none') {
        setVoucherSelectionMode('auto');
      }
      loadVouchers(subtotal);
    } catch (err) {
      setVoucherErr(err.response?.data?.message || 'Không thể lưu voucher.');
    }
  };

  const handleProvinceChange = (nextProvince) => {
    setShippingProvince(nextProvince);
    setHub(provinceToHub(nextProvince));
    const nextDistricts = VN_DISTRICTS_BY_PROVINCE[nextProvince] || [];
    if (nextDistricts.length > 0 && !nextDistricts.includes(shippingDistrict)) {
      setShippingDistrict('');
    }
  };

  const fullFormattedAddress =
    shippingStreet.trim() && shippingDistrict.trim() && shippingProvince.trim()
      ? `${shippingStreet.trim()}, ${shippingDistrict.trim()}, ${shippingProvince.trim()}`
      : '';

  const handleCheckout = async (e) => {
    e.preventDefault();
    setError('');
    if (!user) {
      navigate('/auth');
      return;
    }

    const cleanName = recipientName.trim();
    const cleanPhone = recipientPhone.trim().replace(/[\s.-]/g, '');
    const cleanProvince = shippingProvince.trim();
    const cleanDistrict = shippingDistrict.trim();
    const cleanStreet = shippingStreet.trim();

    if (cleanName.length < 2) {
      setError('Vui lòng nhập họ tên người nhận quà.');
      return;
    }
    if (!/^\+?\d{9,15}$/.test(cleanPhone) || (cleanPhone.startsWith('0') && (cleanPhone.length < 10 || cleanPhone.length > 11))) {
      setError('Số điện thoại người nhận không hợp lệ (cần 10–11 chữ số, VD: 0912345678).');
      return;
    }
    if (cleanProvince.length < 2) {
      setError('Vui lòng chọn Tỉnh / Thành phố giao hàng.');
      return;
    }
    if (cleanDistrict.length < 2) {
      setError('Vui lòng chọn hoặc nhập đầy đủ Quận / Huyện / Thị xã.');
      return;
    }
    if (cleanStreet.length < 4) {
      setError('Vui lòng nhập đầy đủ địa chỉ nhà cụ thể (số nhà, tên đường, phường/xã).');
      return;
    }

    const composedAddress = `${cleanStreet}, ${cleanDistrict}, ${cleanProvince}`;

    setSubmitting(true);
    try {
      const res = await api.post(
        '/orders',
        {
          items: cart.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
          combos: cart.combos.map((c) => ({ combo_id: c.combo_id, quantity: c.quantity, card_message: c.card_message })),
          custom_boxes: cart.custom_boxes.map((b) => ({
            box_product_id: b.box_product_id,
            items: b.items.map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
            card_product_id: b.card_product_id,
            card_message: b.card_message,
            wrap_product_id: b.wrap_product_id,
            quantity: b.quantity,
          })),
          voucher_code: voucherInfo ? voucherInfo.code : '',
          shipping_method_id: shippingMethodId ? Number(shippingMethodId) : null,
          payment_method: paymentMethod,
          recipient_name: cleanName,
          recipient_phone: cleanPhone,
          shipping_province: cleanProvince,
          shipping_district: cleanDistrict,
          shipping_street: cleanStreet,
          shipping_address: composedAddress,
          hide_price: hidePrice,
          delivery_hub: effectiveHub,
          delivery_date: deliveryDate || null,
          delivery_time_slot: deliveryTimeSlot || null,
        },
        { headers: { 'Idempotency-Key': attemptKey } }
      );
      clearCart();
      if (res.data.data.payment_url) {
        window.location.href = res.data.data.payment_url;
      } else {
        navigate('/orders');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Đặt hàng thất bại.');
    } finally {
      setSubmitting(false);
    }
  };

  if (cart.items.length === 0 && cart.custom_boxes.length === 0 && cart.combos.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Giỏ hàng của bạn đang trống</h1>
        <p className="text-slate-500 mt-2">Chọn hộp quà có sẵn hoặc tự thiết kế hộp quà riêng ngay nhé!</p>
        <div className="mt-6 flex justify-center gap-3 flex-wrap">
          <Link to="/combos" className="px-5 py-2.5 rounded-xl bg-brand-600 text-white font-semibold">Xem Hộp Quà Có Sẵn</Link>
          <Link to="/builder" className="px-5 py-2.5 rounded-xl border border-brand-600 text-brand-700 font-semibold">Tự Thiết Kế Hộp Quà</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 grid lg:grid-cols-3 gap-8 items-start">
      {/* Cart Items */}
      <div className="lg:col-span-2 space-y-6">
        <h1 className="text-2xl font-bold text-slate-900">Giỏ hàng & Đặt hàng</h1>

        {cartWarnings.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
            <div className="font-bold flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Cập nhật tự động theo tồn kho & trạng thái mới nhất:</div>
            {cartWarnings.map((w, i) => <div key={i}>• {w}</div>)}
          </div>
        )}

        {cart.custom_boxes.length > 0 && (
          <div className="bg-white rounded-2xl border border-rose-200 p-4 sm:p-5 space-y-4">
            <h2 className="font-bold text-brand-700 flex items-center gap-1.5">
              <Gift className="w-4 h-4" /> Hộp quà tự thiết kế ({cart.custom_boxes.length})
            </h2>
            {cart.custom_boxes.map((b) => (
              <div key={b.id} className="p-3.5 sm:p-4 rounded-xl bg-rose-50/50 border border-rose-100 flex flex-col sm:flex-row justify-between gap-3 sm:gap-4">
                <div className="flex gap-3 min-w-0 flex-1">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border border-rose-200 bg-white shrink-0">
                    <ProductImage
                      src={b.box_image_url || b.items?.[0]?.image_url || '/images/boxes/box-m-pink.svg'}
                      alt={b.box_name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="text-sm space-y-1.5 min-w-0 flex-1">
                    <div className="font-bold text-slate-900">{b.box_name}</div>
                    {b.items?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {b.items.map((x) => (
                          <div
                            key={x.product_id}
                            className="inline-flex items-center gap-1.5 bg-white border border-rose-100 rounded-lg px-1.5 py-1 text-[11px] text-slate-700 max-w-full"
                          >
                            {x.image_url && (
                              <ProductImage
                                src={x.image_url}
                                alt={x.name}
                                className="w-6 h-6 rounded object-cover shrink-0"
                              />
                            )}
                            <span className="truncate max-w-[140px] sm:max-w-[180px]">{x.name}</span>
                            <span className="font-bold text-brand-700 shrink-0">×{x.quantity}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {b.card_name && <div className="text-xs text-slate-600">Thiệp: {b.card_name} (+{formatVND(b.card_fee)})</div>}
                    {b.card_message && <div className="text-xs italic text-brand-700">Lời chúc: "{b.card_message}"</div>}
                    {b.wrap_name && <div className="text-xs text-slate-600">Gói quà: {b.wrap_name} (+{formatVND(b.wrap_fee)})</div>}
                    <div className="font-extrabold text-brand-700 pt-0.5">{formatVND(b.total_box_price)} × {b.quantity}</div>
                  </div>
                </div>
                <div className="flex items-center justify-end sm:justify-start gap-2 self-end sm:self-start shrink-0">
                  <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                    <button
                      type="button"
                      aria-label="Giảm số lượng hộp"
                      onClick={() => updateCustomBoxQty(b.id, b.quantity - 1)}
                      className="px-2 py-1.5 hover:bg-slate-100"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-bold">{b.quantity}</span>
                    <button
                      type="button"
                      aria-label="Tăng số lượng hộp"
                      onClick={() => updateCustomBoxQty(b.id, b.quantity + 1)}
                      className="px-2 py-1.5 hover:bg-slate-100"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button type="button" aria-label="Xóa hộp quà" onClick={() => removeCustomBox(b.id)} className="p-2 text-slate-400 hover:text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {cart.combos.length > 0 && (
          <div className="bg-white rounded-2xl border border-amber-200 p-4 sm:p-5 space-y-3">
            <h2 className="font-bold text-amber-800">Hộp quà Combo có sẵn ({cart.combos.length})</h2>
            {cart.combos.map((c) => (
              <div key={c.uid} className="p-3 rounded-xl bg-amber-50/50 border border-amber-100 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                <div className="flex gap-3 min-w-0 flex-1">
                  <div className="w-16 h-16 rounded-lg overflow-hidden bg-white border border-amber-100 shrink-0">
                    <ProductImage src={c.image_url} alt={c.name} className="w-full h-full object-cover" />
                  </div>
                  <div className="text-sm min-w-0">
                    <div className="font-bold text-slate-900">{c.name}</div>
                    {c.items_summary && <div className="text-xs text-slate-600 line-clamp-2">{c.items_summary}</div>}
                    {c.card_message && <div className="text-xs italic text-brand-700 mt-0.5">Lời chúc: "{c.card_message}"</div>}
                    <div className="font-bold text-brand-700 mt-1">{formatVND(c.price)} × {c.quantity}</div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 shrink-0">
                  <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                    <button type="button" onClick={() => updateComboQty(c.uid, c.quantity - 1)} className="px-2 py-1.5 hover:bg-slate-100"><Minus className="w-3.5 h-3.5" /></button>
                    <span className="w-7 text-center text-xs font-bold">{c.quantity}</span>
                    <button type="button" onClick={() => updateComboQty(c.uid, c.quantity + 1)} className="px-2 py-1.5 hover:bg-slate-100"><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                  <button type="button" onClick={() => removeCombo(c.uid)} className="p-2 text-slate-400 hover:text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {cart.items.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
            <h2 className="font-bold text-slate-900">Sản phẩm lẻ & Add-on ({cart.items.length})</h2>
            {cart.items.map((it) => (
              <div key={it.product_id} className="flex items-center gap-3 sm:gap-4 border-b border-slate-100 pb-3 last:border-0">
                <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-50 border border-slate-100 shrink-0">
                  <ProductImage src={it.image_url} alt={it.name} className="w-full h-full object-cover" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-xs sm:text-sm text-slate-900 line-clamp-2">{it.name}</div>
                  <div className="text-xs text-brand-700 font-bold mt-0.5">{formatVND(it.price)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                    <button type="button" onClick={() => updateProductQty(it.product_id, it.quantity - 1)} className="px-2 py-1.5 hover:bg-slate-100"><Minus className="w-3.5 h-3.5" /></button>
                    <span className="w-7 text-center text-xs font-bold">{it.quantity}</span>
                    <button type="button" onClick={() => updateProductQty(it.product_id, it.quantity + 1)} className="px-2 py-1.5 hover:bg-slate-100"><Plus className="w-3.5 h-3.5" /></button>
                  </div>
                  <button type="button" onClick={() => removeProduct(it.product_id)} className="p-2 text-slate-400 hover:text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Add-on Upsell */}
        {addons.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3">Gợi ý mua kèm (Add-on nhỏ xinh tăng bất ngờ)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {addons.map((a) => (
                <div key={a.id} className="p-2.5 rounded-xl border border-slate-200 flex flex-col justify-between text-xs">
                  <div>
                    <div className="aspect-square rounded-lg overflow-hidden bg-slate-50 mb-2">
                      <ProductImage src={a.image_url} alt={a.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="font-semibold line-clamp-2 text-slate-800">{a.name}</div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-1">
                    <span className="font-bold text-brand-700">{formatVND(a.price)}</span>
                    <button type="button" onClick={() => addProduct(a, 1)} className="p-1.5 rounded-lg bg-rose-50 text-brand-700 hover:bg-brand-600 hover:text-white shrink-0">
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Smart Voucher Section: Auto-Best Saved Voucher + User Choice + Public Warehouse + Secret Code */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Tag className="w-4 h-4 text-brand-600" /> Ví Voucher & Ưu đãi giảm giá
            </div>
            <span className="text-xs text-slate-500">
              Ví đã lưu: <strong>{rankedSavedVouchers.length}</strong> mã còn lượt
            </span>
          </div>

          {/* Active Applied Voucher Banner */}
          {voucherInfo ? (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {voucherSelectionMode === 'auto' && bestSavedVoucher?.code === voucherInfo.code ? (
                    <>
                      <strong>Tự động chọn mã giảm nhiều nhất:</strong>{' '}
                      <span className="font-extrabold">{voucherInfo.code}</span> (tiết kiệm{' '}
                      <strong>{formatVND(voucherInfo.discount_amount)}</strong>)
                    </>
                  ) : (
                    <>
                      Đang áp dụng mã <strong className="font-extrabold">{voucherInfo.code}</strong>: giảm{' '}
                      <strong>{formatVND(voucherInfo.discount_amount)}</strong>
                    </>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {bestSavedVoucher && voucherInfo.code !== bestSavedVoucher.code && (
                  <button
                    type="button"
                    onClick={handleSelectBestVoucher}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                  >
                    Đổi sang mã tốt nhất ({bestSavedVoucher.code})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDeselectVoucher}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-semibold hover:bg-emerald-100"
                >
                  <X className="w-3 h-3" /> Bỏ chọn
                </button>
              </div>
            </div>
          ) : (
            bestSavedVoucher &&
            voucherSelectionMode === 'none' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                <span>
                  Bạn đang không áp dụng mã giảm giá. Mã tiết kiệm nhất trong ví là{' '}
                  <strong>{bestSavedVoucher.code}</strong> (-{formatVND(bestSavedVoucher.estimatedDiscount)}).
                </span>
                <button
                  type="button"
                  onClick={handleSelectBestVoucher}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 shrink-0"
                >
                  Áp dụng mã tốt nhất
                </button>
              </div>
            )
          )}

          {/* Saved Wallet Vouchers Ranked by Highest Discount */}
          {rankedSavedVouchers.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Mã trong Ví của bạn (tự ưu tiên giảm nhiều tiền nhất — bấm để đổi mã khác nếu muốn):
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {rankedSavedVouchers.map((w) => {
                  const isBest = bestSavedVoucher && bestSavedVoucher.id === w.id;
                  const isSelected = voucherInfo?.code === w.code;
                  return (
                    <div
                      key={w.id}
                      className={`p-3 rounded-xl border transition flex justify-between items-center gap-2 text-xs ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-200'
                          : w.eligible
                          ? 'border-slate-200 bg-white hover:border-brand-300'
                          : 'border-slate-200 bg-slate-50 opacity-75'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">{w.code}</span>
                          {isBest && (
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold">
                              ★ Giảm nhiều nhất
                            </span>
                          )}
                        </div>
                        <div className="text-slate-600 line-clamp-1 mt-0.5">{w.description}</div>
                        <div className="text-[11px] mt-1">
                          {w.eligible ? (
                            <span className="font-bold text-emerald-700">
                              Tiết kiệm ngay: {formatVND(w.estimatedDiscount)}
                            </span>
                          ) : w.shortfall > 0 ? (
                            <span className="text-amber-700 font-medium">
                              Mua thêm {formatVND(w.shortfall)} để áp dụng
                            </span>
                          ) : (
                            <span className="text-slate-400">Tạm chưa đủ điều kiện</span>
                          )}
                        </div>
                      </div>
                      {isSelected ? (
                        <button
                          type="button"
                          onClick={handleDeselectVoucher}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 shrink-0"
                        >
                          Đang dùng
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!w.eligible}
                          onClick={() => handleApplyVoucher(w.code)}
                          className="px-2.5 py-1.5 rounded-lg border border-brand-600 text-brand-700 font-semibold hover:bg-brand-600 hover:text-white disabled:border-slate-300 disabled:text-slate-400 disabled:hover:bg-transparent shrink-0"
                        >
                          Chọn mã
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Public Voucher Warehouse (Claim new vouchers) */}
          {publicVouchers.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-700">Kho Voucher công khai (Lưu thêm vào ví):</div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {publicVouchers.slice(0, 6).map((v) => {
                  const savedEntry = myWallet.find((w) => w.id === v.id);
                  const isSaved = savedEntry?.wallet_status === 'SAVED';
                  const isUsed = savedEntry?.wallet_status === 'USED';
                  const soldOutClaim = Number(v.remaining_claims) <= 0;
                  const isSelected = voucherInfo?.code === v.code;
                  return (
                    <div key={v.id} className="p-3 rounded-xl border border-rose-200 bg-rose-50/40 flex justify-between items-center gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-brand-700">{v.code}</div>
                        <div className="text-slate-600 line-clamp-1">{v.description}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {savedEntry
                            ? `Lượt của bạn: còn ${savedEntry.remaining_for_user}/${savedEntry.per_user_limit} · `
                            : `Còn ${v.remaining_claims}/${v.usage_limit} suất · `}
                          HSD: {String(v.end_at).slice(0, 10)}
                        </div>
                      </div>
                      {isUsed ? (
                        <span className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-500 font-semibold shrink-0">Hết lượt</span>
                      ) : isSelected ? (
                        <span className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold shrink-0">Đang áp dụng</span>
                      ) : isSaved ? (
                        <button
                          type="button"
                          onClick={() => handleApplyVoucher(v.code)}
                          className="px-3 py-1.5 rounded-lg bg-brand-600 text-white font-semibold hover:bg-brand-700 shrink-0"
                        >
                          Dùng ngay
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={soldOutClaim}
                          onClick={() => handleClaimVoucher(v.id)}
                          className="px-3 py-1.5 rounded-lg border border-brand-600 text-brand-700 font-semibold hover:bg-brand-600 hover:text-white disabled:border-slate-300 disabled:text-slate-400 shrink-0"
                        >
                          {soldOutClaim ? 'Hết suất' : 'Lưu mã'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Secret Manual Code Input */}
          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-600 mb-1.5">Hoặc nhập mã tay bí mật (VD: LOVE15, VIP20):</div>
            <div className="flex gap-2">
              <input
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                placeholder="Nhập mã giảm giá..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm uppercase"
              />
              <button
                type="button"
                onClick={() => handleApplyVoucher()}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                Áp dụng
              </button>
            </div>
          </div>
          {voucherErr && <p className="text-xs text-red-600 font-medium">{voucherErr}</p>}
        </div>
      </div>

      {/* Checkout Form */}
      <form onSubmit={handleCheckout} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 lg:sticky lg:top-24">
        <h2 className="font-bold text-lg text-slate-900">Thông tin giao quà & Thanh toán</h2>
        {!user && (
          <div className="p-3 rounded-xl bg-amber-50 text-amber-800 text-xs">
            Vui lòng <Link to="/auth" className="underline font-bold">đăng nhập</Link> để hoàn tất đặt hàng & đồng bộ giỏ hàng.
          </div>
        )}

        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Họ tên người nhận quà *</label>
            <input
              required
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Nguyễn Văn A"
              className="w-full px-3 py-2 rounded-xl border border-slate-300"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại người nhận *</label>
            <input
              required
              type="tel"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="VD: 0912345678"
              className="w-full px-3 py-2 rounded-xl border border-slate-300"
            />
          </div>

          {/* Mandatory 3-Part Structured Shipping Address */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-brand-600" />
              Địa chỉ giao hàng (bắt buộc đủ Tỉnh, Quận/Huyện & Địa chỉ nhà)
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tỉnh / Thành phố *</label>
              <select
                required
                aria-label="Tỉnh / Thành phố"
                value={shippingProvince}
                onChange={(e) => handleProvinceChange(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
              >
                <option value="">-- Chọn Tỉnh / Thành phố --</option>
                {VN_PROVINCES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Quận / Huyện / Thị xã *</label>
              {availableDistricts.length > 0 ? (
                <select
                  required
                  aria-label="Quận / Huyện"
                  value={shippingDistrict}
                  onChange={(e) => setShippingDistrict(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                >
                  <option value="">-- Chọn Quận / Huyện --</option>
                  {availableDistricts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  required
                  aria-label="Quận / Huyện"
                  value={shippingDistrict}
                  onChange={(e) => setShippingDistrict(e.target.value)}
                  placeholder="VD: Thành phố Mỹ Tho / Huyện Long Thành..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Địa chỉ nhà cụ thể (Số nhà, tên đường, phường/xã) *
              </label>
              <input
                required
                minLength={4}
                aria-label="Địa chỉ nhà cụ thể"
                value={shippingStreet}
                onChange={(e) => setShippingStreet(e.target.value)}
                placeholder="VD: 123 Võ Văn Ngân, Phường Linh Chiểu"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"
              />
            </div>

            {fullFormattedAddress && (
              <div className="text-[11px] text-slate-600 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                <span className="font-semibold text-slate-800">Giao tới:</span> {fullFormattedAddress}
              </div>
            )}
          </div>

          {isInnerCity ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">Ngày giao</label>
                <input type="date" min={todayStr} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="w-full px-2.5 py-2 rounded-xl border border-slate-300 mt-1 text-xs" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 flex items-center gap-1"><Clock className="w-3 h-3" /> Khung giờ giao</label>
                <select value={deliveryTimeSlot} onChange={(e) => setDeliveryTimeSlot(e.target.value)} className="w-full px-2 py-2 rounded-xl border border-slate-300 mt-1 text-xs">
                  {TIME_SLOTS.map((ts) => <option key={ts} value={ts}>{ts}</option>)}
                </select>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 space-y-1">
              <div className="font-semibold">
                Giao ngoại tỉnh ({shippingProvince || 'Tỉnh/Thành khác'}) – Đóng thùng carton 5 lớp chống sốc
              </div>
              <div>Đơn ngoại tỉnh giao trong giờ hành chính theo lịch ĐVVC (không áp dụng giao hỏa tốc nội thành TP.HCM).</div>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={hidePrice}
              onChange={(e) => {
                const checked = e.target.checked;
                setHidePrice(checked);
                if (checked) setPaymentMethod('VNPAY');
              }}
              className="rounded text-brand-600"
            />
            Không in giá tiền trên phiếu giao hàng (gửi tặng trực tiếp – chỉ thanh toán VNPay)
          </label>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <div className="text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1">
            <Truck className="w-3.5 h-3.5" /> Phương thức vận chuyển ({isInnerCity ? 'Nội thành TP.HCM' : 'Ngoại tỉnh'})
          </div>
          <select value={shippingMethodId} onChange={(e) => setShippingMethodId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm">
            {filteredShippingMethods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.estimated_days}) – {formatVND(m.fee)} (Freeship &gt;= {formatVND(m.free_shipping_threshold)})
              </option>
            ))}
          </select>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <div className="text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1"><CreditCard className="w-3.5 h-3.5" /> Thanh toán</div>
          <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
            <button
              type="button"
              disabled={hidePrice}
              onClick={() => setPaymentMethod('COD')}
              className={`py-2.5 rounded-xl border ${paymentMethod === 'COD' ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-200'} disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              Thanh toán COD
            </button>
            <button type="button" onClick={() => setPaymentMethod('VNPAY')} className={`py-2.5 rounded-xl border ${paymentMethod === 'VNPAY' ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-200'}`}>
              VNPay Sandbox
            </button>
          </div>
          {hidePrice && (
            <p className="text-[11px] text-amber-700 mt-1.5">
              * Đơn gửi tặng ẩn giá bắt buộc thanh toán trước qua VNPay để người nhận quà không phải trả tiền.
            </p>
          )}
        </div>

        <div className="pt-3 border-t border-slate-200 space-y-1.5 text-sm">
          <div className="flex justify-between"><span>Tạm tính</span><span>{formatVND(subtotal)}</span></div>
          <div className="flex justify-between text-emerald-700">
            <span>Giảm giá Voucher {voucherInfo ? `(${voucherInfo.code})` : ''}</span>
            <span>-{formatVND(discount)}</span>
          </div>
          <div className="flex justify-between"><span>Phí vận chuyển</span><span>{shippingFee === 0 ? 'Miễn phí' : formatVND(shippingFee)}</span></div>
          <div className="flex justify-between text-lg font-extrabold text-brand-700 pt-2 border-t border-slate-100">
            <span>Tổng thanh toán</span><span>{formatVND(grandTotal)}</span>
          </div>
        </div>

        {error && <p className="text-xs text-red-600 font-medium">{error}</p>}

        <button type="submit" disabled={submitting} className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 flex items-center justify-center gap-2 disabled:opacity-50">
          <ShieldCheck className="w-4 h-4" /> {submitting ? 'Đang xử lý...' : 'Xác nhận Đặt Hàng'}
        </button>
      </form>
    </div>
  );
}
