import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Clock, Loader2, ShieldCheck, Ticket } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { toBoxConfig, useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import AddonSuggestions from '../components/cart/AddonSuggestions';
import CartLines, { toCartLines } from '../components/cart/CartLines';
import RecipientSection from '../components/cart/RecipientSection';
import ShippingMethodPicker from '../components/cart/ShippingMethodPicker';
import VoucherPanel, { useVoucher } from '../components/cart/VoucherPanel';
import { fieldClass, labelClass } from '../components/AddressFields';
import FreeshipBar from '../components/FreeshipBar';
import { isShopAccount } from '../utils/adminNav';
import { DELIVERY_SLOTS, formatDay, isSlotOpen, resolveSchedule, vietnamClock } from '../utils/delivery';
import { cleanPhone, EMPTY_RECIPIENT, isValidPhone, recipientError } from '../utils/recipient';
import { freeshipMethod, methodsForHub, shippingFeeFor, useShippingMethods } from '../utils/shipping';
import { hubToDefaultProvince, parseStructuredAddress, provinceToHub, VN_PROVINCES } from '../utils/vnLocations';

const LINE_KIND = { items: 'product', combos: 'combo', custom_boxes: 'custom_box' };

// Stock conflicts that still exist when only the ticked lines are counted
function conflictsAmong(conflicts, lines) {
  const ownerOf = (affected) =>
    lines.find((l) =>
      affected.cart_item_id
        ? affected.cart_item_id === l.line.cart_item_id
        : affected.kind === LINE_KIND[l.kind] && affected.label === l.name
    );
  return conflicts
    .map((c) => {
      const mine = c.affected_lines.filter(ownerOf);
      return {
        ...c,
        keys: mine.map((a) => ownerOf(a).key),
        needed: mine.reduce((sum, a) => sum + Number(a.qty_needed), 0),
      };
    })
    .filter((c) => c.needed > c.available);
}

const addressOf = (a) => ({
  recipient_name: a.recipient_name || '',
  recipient_phone: a.recipient_phone || '',
  province: a.province || '',
  district: a.district || '',
  street: a.street || '',
});

export default function CartCheckoutPage() {
  const { cart, cartReady, cartWarnings, stockConflicts, hub, setHub, refreshCart } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const shippingMethods = useShippingMethods();

  const lines = useMemo(() => toCartLines(cart), [cart]);
  const [unticked, setUnticked] = useState(() => new Set());
  const isSelected = (key) => !unticked.has(key);
  const selectedLines = lines.filter((l) => isSelected(l.key));
  const subtotal = selectedLines.reduce((sum, l) => sum + l.unitPrice * l.line.quantity, 0);

  const [isGift, setIsGift] = useState(false);
  const [recipients, setRecipients] = useState(() => {
    const province = hubToDefaultProvince(hub);
    return { self: { ...EMPTY_RECIPIENT, province }, gift: { ...EMPTY_RECIPIENT, province } };
  });
  const mode = isGift ? 'gift' : 'self';
  const recipient = recipients[mode];
  const [sender, setSender] = useState({ name: '', phone: '' });
  const [addresses, setAddresses] = useState([]);
  const [saveAddress, setSaveAddress] = useState(false);
  const [hidePriceChoice, setHidePriceChoice] = useState(false);
  const hidePrice = isGift && hidePriceChoice;
  const [note, setNote] = useState('');
  const [methodId, setMethodId] = useState(null);
  const [wantedDate, setWantedDate] = useState('');
  const [wantedSlot, setWantedSlot] = useState(DELIVERY_SLOTS[1].value);
  const [paymentChoice, setPaymentChoice] = useState('COD');
  const paymentMethod = hidePrice ? 'VNPAY' : paymentChoice;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const attemptRef = useRef({ body: '', key: '' });
  const [, tick] = useState(0);

  // Delivery slots close while the page stays open
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  // "Mua ngay" ticks only the product the customer just chose
  const buyNow = location.state?.buyNow;
  useEffect(() => {
    if (!buyNow || !cartReady || !lines.some((l) => l.key === buyNow)) return;
    setUnticked(new Set(lines.filter((l) => l.key !== buyNow).map((l) => l.key)));
    navigate('/cart', { replace: true, state: null });
  }, [buyNow, cartReady, lines]);

  const changeRecipient = (patch, target = mode) => {
    setRecipients((prev) => ({ ...prev, [target]: { ...prev[target], ...patch } }));
    if (patch.province) setHub(provinceToHub(patch.province));
  };

  const changeGift = (gift) => {
    setIsGift(gift);
    const { province } = recipients[gift ? 'gift' : 'self'];
    if (province) setHub(provinceToHub(province));
  };

  // Prefill from the address book, or from the single address of older profiles
  useEffect(() => {
    if (!user || isShopAccount(user)) return undefined;
    let current = true;
    setSender({ name: user.full_name || '', phone: user.phone || '' });
    const prefill = (address) => {
      changeRecipient(
        {
          ...address,
          recipient_name: address?.recipient_name || user.full_name || '',
          recipient_phone: address?.recipient_phone || user.phone || '',
        },
        'self'
      );
    };
    api
      .get('/auth/addresses')
      .then((r) => r.data.data || [])
      .catch(() => [])
      .then((list) => {
        if (!current) return;
        setAddresses(list);
        if (list.length) {
          prefill(addressOf(list.find((a) => Number(a.is_default)) || list[0]));
          return;
        }
        const old = parseStructuredAddress(user.default_address);
        prefill(VN_PROVINCES.includes(old.province) ? old : {});
      });
    return () => {
      current = false;
    };
  }, [user?.id]);

  // Changing the area in the menu also changes the province in the form
  useEffect(() => {
    setRecipients((prev) => {
      const now = prev[mode];
      if (provinceToHub(now.province) === hub) return prev;
      return { ...prev, [mode]: { ...now, province: hubToDefaultProvince(hub), district: '' } };
    });
  }, [hub]);

  const voucher = useVoucher(user, subtotal);
  const discount = voucher.applied?.discount_amount || 0;
  const netAmount = Math.max(0, subtotal - discount);

  const effectiveHub = recipient.province ? provinceToHub(recipient.province) : hub;
  const isInnerCity = effectiveHub === 'Ho Chi Minh';
  const methods = methodsForHub(shippingMethods, effectiveHub);
  const method = methods.find((m) => Number(m.id) === Number(methodId)) || methods[0];
  const shippingFee = shippingFeeFor(method, netAmount);
  const total = netAmount + shippingFee;

  const clock = vietnamClock();
  const isExpress = method?.code === 'INNER_EXP';
  const schedule = resolveSchedule({ isInnerCity, isExpress, date: wantedDate, slot: wantedSlot, clock });

  const barMethod = Number(method?.fee) > 0 ? method : freeshipMethod(shippingMethods, effectiveHub);
  const freeshipMissing = Math.max(0, Number(barMethod?.free_shipping_threshold || 0) - netAmount);
  const voucherMissing = Number(voucher.next?.shortfall_amount || 0);

  const conflicts = conflictsAmong(stockConflicts, selectedLines);

  const submit = async (e) => {
    e.preventDefault();
    const problem =
      recipientError(recipient) ||
      (isGift && sender.name.trim().length < 2 && 'Nhập tên người gửi.') ||
      (isGift && !isValidPhone(sender.phone) && 'Số điện thoại người gửi cần 10–11 chữ số.') ||
      (!method && 'Chưa tải được phương thức giao hàng. Vui lòng tải lại trang.');
    if (problem) {
      setError(problem);
      return;
    }

    const chosen = (kind) => selectedLines.filter((l) => l.kind === kind).map((l) => l.line);
    const body = {
      items: chosen('items').map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
      combos: chosen('combos').map((c) => ({ combo_id: c.combo_id, quantity: c.quantity, card_message: c.card_message || '' })),
      custom_boxes: chosen('custom_boxes').map((b) => ({ ...toBoxConfig(b), quantity: b.quantity })),
      cart_item_ids: selectedLines.map((l) => l.line.cart_item_id).filter(Boolean),
      voucher_code: voucher.applied?.code || '',
      shipping_method_id: method.id,
      payment_method: paymentMethod,
      recipient_name: recipient.recipient_name.trim(),
      recipient_phone: cleanPhone(recipient.recipient_phone),
      shipping_province: recipient.province,
      shipping_district: recipient.district.trim(),
      shipping_street: recipient.street.trim(),
      delivery_hub: effectiveHub,
      delivery_date: schedule.date || null,
      delivery_time_slot: schedule.slot || null,
      delivery_note: note.trim(),
      hide_price: hidePrice,
      is_gift_for_other: isGift,
      sender_name: isGift ? sender.name.trim() : '',
      sender_phone: isGift ? cleanPhone(sender.phone) : '',
      save_address: saveAddress,
    };
    // Sending the same order twice (slow network, double click) must not create two orders
    const fingerprint = JSON.stringify(body);
    if (attemptRef.current.body !== fingerprint) {
      attemptRef.current = { body: fingerprint, key: `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` };
    }

    setError('');
    setSubmitting(true);
    try {
      const res = await api.post('/orders', body, { headers: { 'Idempotency-Key': attemptRef.current.key } });
      const { order, payment_url: paymentUrl } = res.data.data;
      if (paymentUrl) {
        window.location.href = paymentUrl;
        return;
      }
      navigate(`/order-success/${order.id}`, { replace: true });
      refreshCart();
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa đặt được hàng. Vui lòng kiểm tra mạng rồi thử lại.');
      setSubmitting(false);
      if (err.response) refreshCart();
    }
  };

  if (!cartReady) {
    return (
      <div role="status" className="py-24 flex flex-col items-center gap-3 text-sm text-slate-600">
        <Loader2 className="w-8 h-8 text-brand-600 animate-spin" aria-hidden="true" /> Đang tải giỏ hàng...
      </div>
    );
  }

  if (!lines.length) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Giỏ hàng đang trống</h1>
        <p className="text-sm text-slate-600 mt-2">
          {isShopAccount(user) ? 'Tài khoản quản trị không dùng giỏ hàng.' : 'Chọn một hộp có sẵn hoặc tự thiết kế hộp quà của bạn.'}
        </p>
        {cartWarnings.map((w) => <p key={w} className="text-xs text-amber-800 mt-2">{w}</p>)}
        <div className="mt-6 flex justify-center gap-3 flex-wrap text-sm font-semibold">
          <Link to="/combos" className="min-h-[44px] px-5 inline-flex items-center rounded-xl bg-brand-600 text-white">Xem hộp quà có sẵn</Link>
          <Link to="/builder" className="min-h-[44px] px-5 inline-flex items-center rounded-xl border border-brand-600 text-brand-700">Tự thiết kế hộp quà</Link>
        </div>
      </div>
    );
  }

  const canOrder = selectedLines.length > 0 && !conflicts.length;
  const summary = (
    <div className="space-y-1.5 text-sm">
      <div className="flex justify-between gap-2"><span>Tạm tính ({selectedLines.length} dòng)</span><span className="tabular-nums">{formatVND(subtotal)}</span></div>
      {discount > 0 && (
        <div className="flex justify-between gap-2 text-emerald-700"><span>Mã {voucher.applied.code}</span><span className="tabular-nums">-{formatVND(discount)}</span></div>
      )}
      {user && (
        <div className="flex justify-between gap-2"><span>Phí giao hàng</span><span className="tabular-nums">{shippingFee === 0 ? 'Miễn phí' : formatVND(shippingFee)}</span></div>
      )}
      <div className="flex justify-between items-baseline gap-2 pt-2 border-t border-slate-200 font-bold text-slate-900">
        <span>{user ? 'Tổng thanh toán' : 'Tạm tính'}</span>
        <span className="text-xl text-brand-700 tabular-nums">{formatVND(user ? total : subtotal)}</span>
      </div>
    </div>
  );

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="text-2xl font-bold text-slate-900 mb-4">Giỏ hàng & đặt hàng</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="min-w-0 lg:col-span-7 space-y-4">
          {selectedLines.length > 0 && <FreeshipBar amount={netAmount} method={barMethod} />}
          {voucherMissing > 0 && selectedLines.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-semibold">
                <Ticket className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Mua thêm <strong className="tabular-nums">{formatVND(voucherMissing)}</strong> để dùng mã {voucher.next.code}</span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-amber-200 overflow-hidden" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${Math.round((subtotal / (subtotal + voucherMissing)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {cartWarnings.length > 0 && (
            <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <ul className="space-y-1">{cartWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}

          <CartLines
            lines={lines}
            isSelected={isSelected}
            onToggle={(key) =>
              setUnticked((prev) => {
                const next = new Set(prev);
                if (!next.delete(key)) next.add(key);
                return next;
              })
            }
            onToggleAll={(all) => setUnticked(all ? new Set() : new Set(lines.map((l) => l.key)))}
            conflictFor={(entry) => conflicts.find((c) => c.keys.includes(entry.key))}
          />
          <AddonSuggestions missingAmount={freeshipMissing || voucherMissing} />
          {user && <VoucherPanel voucher={voucher} />}
        </div>

        <div className="min-w-0 lg:col-span-5 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          {!user ? (
            <div className="space-y-4">
              {summary}
              <p className="text-xs text-slate-600">Phí giao hàng và mã giảm giá được tính sau khi đăng nhập. Giỏ hàng này sẽ được giữ nguyên.</p>
              <button
                type="button"
                disabled={!canOrder}
                onClick={() => navigate('/auth', { state: { from: '/cart', reason: 'Đăng nhập để đặt hàng. Giỏ hàng của bạn vẫn được giữ nguyên.' } })}
                className="w-full min-h-[48px] rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-50"
              >
                Tiến hành đặt hàng
              </button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="space-y-6">
              <RecipientSection
                isGift={isGift}
                onGiftChange={changeGift}
                recipient={recipient}
                onRecipientChange={(patch) => changeRecipient(patch)}
                sender={sender}
                onSenderChange={(patch) => setSender((prev) => ({ ...prev, ...patch }))}
                addresses={addresses}
                onPickAddress={(a) => changeRecipient(addressOf(a))}
                saveAddress={saveAddress}
                onSaveAddressChange={setSaveAddress}
              />

              <fieldset className="space-y-3">
                <legend className="font-bold text-slate-900 mb-3">2. Giao hàng ({isInnerCity ? 'TP.HCM' : recipient.province || 'tỉnh khác'})</legend>
                <ShippingMethodPicker methods={methods} value={method?.id} onChange={setMethodId} netAmount={netAmount} />
                <div className={`grid gap-3 ${isInnerCity ? 'sm:grid-cols-2' : ''}`}>
                  <label className={labelClass}>
                    {isInnerCity ? 'Ngày giao *' : 'Ngày muốn nhận (không bắt buộc)'}
                    <input type="date" min={schedule.minDate} value={schedule.date} onChange={(e) => setWantedDate(e.target.value)} className={fieldClass} />
                  </label>
                  {isInnerCity && (
                    <label className={labelClass}>
                      Khung giờ *
                      <select value={schedule.slot} onChange={(e) => setWantedSlot(e.target.value)} className={fieldClass}>
                        {DELIVERY_SLOTS.map((s) => {
                          const open = isSlotOpen(s, schedule.date, clock);
                          return <option key={s.value} value={s.value} disabled={!open}>{s.label}{open ? '' : ' (đã đóng)'}</option>;
                        })}
                      </select>
                    </label>
                  )}
                </div>
                <p className="text-xs text-slate-600">
                  {!isInnerCity
                    ? 'Đơn ngoài TP.HCM giao giờ hành chính theo lịch của đơn vị vận chuyển; ngày nhận là dự kiến.'
                    : !isExpress
                      ? `Gói này giao sớm nhất ngày mai (${formatDay(clock.tomorrow)}). Cần quà trong hôm nay, chọn giao hỏa tốc.`
                      : schedule.openToday
                        ? 'Giao hôm nay cần đặt trước 10:00 (sáng), 15:00 (chiều) hoặc 19:00 (tối).'
                        : `Hôm nay đã hết khung giờ giao. Sớm nhất là ngày mai (${formatDay(clock.tomorrow)}).`}
                </p>
                <label className={labelClass}>
                  Ghi chú giao hàng
                  <input value={note} maxLength={300} placeholder="Gọi trước khi giao, gửi lễ tân..." onChange={(e) => setNote(e.target.value)} className={fieldClass} />
                </label>
                {isGift && (
                  <label className="flex items-start gap-2.5 min-h-[44px] text-xs text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={hidePriceChoice} onChange={(e) => setHidePriceChoice(e.target.checked)} className="w-5 h-5 accent-brand-600 shrink-0" />
                    <span className="pt-0.5">Không in giá tiền trên phiếu giao hàng</span>
                  </label>
                )}
              </fieldset>

              <fieldset>
                <legend className="font-bold text-slate-900 mb-3">3. Thanh toán</legend>
                <div className="grid grid-cols-2 gap-2">
                  {[['COD', 'Trả tiền khi nhận'], ['VNPAY', 'VNPay']].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={paymentMethod === value}
                      disabled={value === 'COD' && hidePrice}
                      onClick={() => setPaymentChoice(value)}
                      className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed ${
                        paymentMethod === value ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {hidePrice && (
                  <p className="mt-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                    Bạn thanh toán trước qua VNPay, nên người nhận không phải trả tiền và không thấy giá món quà.
                  </p>
                )}
              </fieldset>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                {summary}
                {!selectedLines.length && <p className="text-xs font-medium text-amber-800">Chọn ít nhất một món trong giỏ để đặt hàng.</p>}
                {conflicts.length > 0 && <p className="text-xs font-medium text-red-700">Một số món đang chọn vượt quá số hàng còn lại. Xem dòng màu đỏ trong giỏ.</p>}
                {error && <p role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">{error}</p>}
                <button
                  type="submit"
                  disabled={submitting || voucher.pending || !canOrder}
                  className="w-full min-h-[48px] rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Đang đặt hàng...' : voucher.pending ? 'Đang tính giảm giá...' : 'Xác nhận đặt hàng'}
                </button>
                <p className="text-xs text-slate-600 flex items-start gap-1.5">
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Bạn có thể tự hủy trong 30 phút sau khi đặt, miễn là shop chưa xác nhận đơn.
                </p>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
