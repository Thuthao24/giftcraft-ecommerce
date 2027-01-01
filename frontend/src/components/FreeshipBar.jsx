import React from 'react';
import { Truck } from 'lucide-react';
import { formatVND } from '../api/client';

export default function FreeshipBar({ amount, method, className = '' }) {
  const threshold = Number(method?.free_shipping_threshold || 0);
  if (!threshold) return null;
  const missing = Math.max(0, threshold - amount);
  const cap = Number(method.max_freeship_discount || 0);
  const benefit = cap > 0 && cap < Number(method.fee) ? `giảm ${formatVND(cap)} phí giao` : 'freeship tiêu chuẩn';
  return (
    <div className={`p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 ${className}`}>
      <div className="flex items-center gap-2 font-semibold">
        <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>
          {missing > 0 ? (
            <>Mua thêm <strong className="tabular-nums">{formatVND(missing)}</strong> để được {benefit}</>
          ) : (
            <>Đơn đã đủ điều kiện {benefit}</>
          )}
        </span>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-emerald-200/70 overflow-hidden" aria-hidden="true">
        <div
          className="h-full rounded-full bg-emerald-600 transition-all duration-300"
          style={{ width: `${Math.min(100, Math.round((amount / threshold) * 100))}%` }}
        />
      </div>
    </div>
  );
}
