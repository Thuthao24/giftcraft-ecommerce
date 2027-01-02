import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Tag } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { formatDateTimeVN } from '../../utils/labels';
import { describeVoucher } from '../VoucherStrip';

function voucherDiscount(v, amount) {
  if (amount < Number(v.min_order_value || 0)) return 0;
  if (v.discount_type !== 'percent') return Math.min(Number(v.discount_value), amount);
  const value = Math.round((amount * Number(v.discount_value)) / 100);
  return v.max_discount === null ? value : Math.min(value, Number(v.max_discount));
}

// Picks the saved voucher that saves the most, unless the customer chose another code or none.
export function useVoucher(user, subtotal) {
  const [wallet, setWallet] = useState({ subtotal: -1, list: [] });
  const [choice, setChoice] = useState({ mode: 'auto', code: '' }); // auto | code | none
  const [checked, setChecked] = useState({ key: '', voucher: null, error: '' });
  const [version, setVersion] = useState(0);
  const isCustomer = user?.role === 'customer';

  useEffect(() => {
    if (!isCustomer) return undefined;
    let current = true;
    api
      .get('/vouchers/my-wallet', { params: { subtotal } })
      .then((r) => current && setWallet({ subtotal, list: r.data.data || [] }))
      .catch(() => current && setWallet((prev) => ({ ...prev, subtotal, list: [] })));
    return () => {
      current = false;
    };
  }, [isCustomer, user?.id, subtotal, version]);

  const key = `${choice.code}|${subtotal}`;
  useEffect(() => {
    if (!isCustomer || choice.mode !== 'code' || subtotal <= 0) return undefined;
    let current = true;
    api
      .post('/vouchers/validate', { code: choice.code, subtotal })
      .then((r) => current && setChecked({ key, voucher: r.data.data, error: '' }))
      .catch((err) => current && setChecked({ key, voucher: null, error: err.response?.data?.message || 'Mã không dùng được.' }));
    return () => {
      current = false;
    };
  }, [isCustomer, choice, subtotal]);

  const saved = wallet.list.filter((v) => v.wallet_status === 'SAVED');
  const best = wallet.subtotal === subtotal ? saved.find((v) => v.is_best_choice) : null;
  let applied = null;
  if (isCustomer && subtotal > 0) {
    if (choice.mode === 'auto' && best) applied = { code: best.code, discount_amount: Number(best.estimated_discount) };
    if (choice.mode === 'code' && checked.key === key && checked.voucher) {
      applied = { code: checked.voucher.code, discount_amount: Number(checked.voucher.discount_amount) };
    }
  }
  // What the voucher would take off a larger order, so add-on suggestions really reach the freeship level
  const discountAt = (amount) => {
    if (choice.mode === 'auto') return Math.max(0, ...saved.filter((v) => v.usable_now).map((v) => voucherDiscount(v, amount)));
    if (!applied) return 0;
    const known = saved.find((v) => v.code === applied.code);
    return known ? voucherDiscount(known, amount) : Math.ceil((applied.discount_amount / subtotal) * amount);
  };
  const next = saved
    .filter((v) => Number(v.shortfall_amount) > 0)
    .sort((a, b) => a.shortfall_amount - b.shortfall_amount)[0];

  return {
    saved,
    best,
    applied,
    next,
    discountAt,
    // The discount is being recalculated, so the total on screen is not final yet
    pending:
      isCustomer &&
      subtotal > 0 &&
      (choice.mode === 'auto' ? wallet.subtotal !== subtotal : choice.mode === 'code' && checked.key !== key),
    mode: choice.mode,
    error: choice.mode === 'code' && checked.key === key ? checked.error : '',
    apply: (code) => setChoice({ mode: 'code', code }),
    useBest: () => setChoice({ mode: 'auto', code: '' }),
    clear: () => setChoice({ mode: 'none', code: '' }),
    reload: () => setVersion((v) => v + 1),
  };
}

export default function VoucherPanel({ voucher }) {
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const [publicVouchers, setPublicVouchers] = useState([]);
  const [code, setCode] = useState('');
  const [claimError, setClaimError] = useState('');
  const busyRef = useRef(false);

  useEffect(() => {
    api.get('/vouchers/public').then((r) => setPublicVouchers(r.data.active || [])).catch(() => {});
  }, []);

  const savedIds = new Set(voucher.saved.map((v) => v.id));
  const claimable = publicVouchers.filter((v) => !savedIds.has(v.id) && Number(v.remaining_claims) > 0);

  const claim = async (v) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setClaimError('');
    try {
      await api.post(`/vouchers/${v.id}/claim`);
      if (voucher.mode === 'none') voucher.useBest();
      voucher.reload();
    } catch (err) {
      setClaimError(err.response?.data?.message || 'Chưa lưu được mã. Vui lòng thử lại.');
    } finally {
      busyRef.current = false;
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[52px] px-4 flex items-center gap-2 text-left"
      >
        <Tag className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
        <span className="font-bold text-sm text-slate-900">Mã giảm giá</span>
        <span className="ml-auto text-xs font-semibold text-emerald-700 truncate">
          {voucher.applied ? `${voucher.applied.code}: -${formatVND(voucher.applied.discount_amount)}` : ''}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4">
          {voucher.applied && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>
                  {voucher.mode === 'auto' ? 'Đã tự chọn mã giảm nhiều nhất: ' : 'Đang dùng mã '}
                  <strong>{voucher.applied.code}</strong>, giảm <strong>{formatVND(voucher.applied.discount_amount)}</strong>
                </span>
              </span>
              <button type="button" onClick={voucher.clear} className="min-h-[40px] px-3 rounded-lg border border-emerald-300 bg-white font-semibold">
                Không dùng mã
              </button>
            </div>
          )}
          {!voucher.applied && voucher.mode !== 'auto' && voucher.best && (
            <button
              type="button"
              onClick={voucher.useBest}
              className="w-full min-h-[44px] px-3 rounded-xl border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900"
            >
              Dùng mã tốt nhất: {voucher.best.code} (giảm {formatVND(voucher.best.estimated_discount)})
            </button>
          )}

          {voucher.saved.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-slate-600 mb-2">Mã đã lưu</h3>
              <ul className="grid sm:grid-cols-2 gap-2">
                {voucher.saved.map((v) => {
                  const inUse = voucher.applied?.code === v.code;
                  return (
                    <li key={v.id} className={`p-3 rounded-xl border flex items-center justify-between gap-2 text-xs ${inUse ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200'}`}>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900">{v.code}</div>
                        <div className="text-slate-600">{describeVoucher(v)}</div>
                        <div className={v.eligible_for_subtotal ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                          {v.eligible_for_subtotal
                            ? `Giảm ngay ${formatVND(v.estimated_discount)}`
                            : Number(v.shortfall_amount) > 0
                              ? `Mua thêm ${formatVND(v.shortfall_amount)} để dùng`
                              : v.computed_status === 'UPCOMING'
                                ? `Mở lúc ${formatDateTimeVN(v.start_at)}`
                                : 'Chưa dùng được lúc này'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!v.eligible_for_subtotal || inUse}
                        onClick={() => voucher.apply(v.code)}
                        className="min-h-[44px] px-3 rounded-lg border border-brand-600 text-brand-700 font-semibold shrink-0 disabled:border-slate-200 disabled:text-slate-500"
                      >
                        {inUse ? 'Đang dùng' : 'Dùng'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {claimable.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-slate-600 mb-2">Mã có thể lưu thêm</h3>
              <ul className="grid sm:grid-cols-2 gap-2">
                {claimable.slice(0, 6).map((v) => (
                  <li key={v.id} className="p-3 rounded-xl border border-rose-200 bg-rose-50/40 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-brand-700">{v.code}</div>
                      <div className="text-slate-600">{describeVoucher(v)}</div>
                      <div className="text-slate-500">HSD {formatDateTimeVN(v.end_at, { dateOnly: true })}</div>
                    </div>
                    <button type="button" onClick={() => claim(v)} className="min-h-[44px] px-3 rounded-lg bg-brand-600 text-white font-semibold shrink-0">
                      Lưu mã
                    </button>
                  </li>
                ))}
              </ul>
              {claimError && <p role="alert" className="mt-2 text-xs text-red-600 font-medium">{claimError}</p>}
            </div>
          )}

          <div>
            <label htmlFor="voucher-code" className="text-xs font-semibold text-slate-600">Nhập mã riêng của bạn</label>
            <div className="mt-1 flex gap-2">
              <input
                id="voucher-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (code.trim()) voucher.apply(code.trim());
                  }
                }}
                placeholder="Mã ưu đãi"
                className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-300 text-base sm:text-sm uppercase"
              />
              <button
                type="button"
                disabled={!code.trim()}
                onClick={() => voucher.apply(code.trim())}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 text-white text-sm font-semibold shrink-0 disabled:opacity-50"
              >
                Áp dụng
              </button>
            </div>
            {voucher.error && <p role="alert" className="mt-1.5 text-xs text-red-600 font-medium">{voucher.error}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
