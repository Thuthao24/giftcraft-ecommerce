import React from 'react';
import { formatVND } from '../../api/client';
import { shippingFeeFor } from '../../utils/shipping';

export default function ShippingMethodPicker({ methods, value, onChange, netAmount }) {
  if (!methods.length) {
    return <p className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">Đang tải phương thức giao hàng...</p>;
  }
  return (
    <div role="radiogroup" aria-label="Phương thức giao hàng" className="space-y-2">
      {methods.map((m) => {
        const checked = Number(value) === Number(m.id);
        const fee = shippingFeeFor(m, netAmount);
        const threshold = Number(m.free_shipping_threshold || 0);
        return (
          <label
            key={m.id}
            className={`min-h-[44px] p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer ${
              checked ? 'border-brand-600 bg-rose-50' : 'border-slate-200 bg-white hover:border-rose-300'
            }`}
          >
            <input
              type="radio"
              name="shipping-method"
              checked={checked}
              onChange={() => onChange(m.id)}
              className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
            />
            <span className="flex-1 min-w-0">
              <span className="flex items-start justify-between gap-2 text-sm font-semibold text-slate-900">
                <span className="min-w-0 break-words">{m.name}</span>
                <span className="shrink-0 tabular-nums">
                  {fee < Number(m.fee) && <s className="mr-1.5 text-xs font-normal text-slate-500">{formatVND(m.fee)}</s>}
                  {fee === 0 ? 'Miễn phí' : formatVND(fee)}
                </span>
              </span>
              <span className="block text-xs text-slate-600 mt-0.5">
                {m.estimated_days}
                {Number(m.fee) > 0 && threshold > 0 && fee === Number(m.fee) ? ` · Freeship từ ${formatVND(threshold)}` : ''}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
