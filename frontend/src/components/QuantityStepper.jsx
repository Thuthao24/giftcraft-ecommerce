import React from 'react';
import { Minus, Plus } from 'lucide-react';

export default function QuantityStepper({ value, max = 99, min = 1, onChange, label, maxHint }) {
  const atMax = value >= max;
  return (
    <div className="inline-flex items-center border border-slate-300 rounded-xl bg-white overflow-hidden shrink-0">
      <button
        type="button"
        aria-label={`Giảm số lượng ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        className="w-11 h-11 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40"
      >
        <Minus className="w-4 h-4" aria-hidden="true" />
      </button>
      <span className="w-8 text-center text-sm font-bold tabular-nums" aria-live="polite">{value}</span>
      <button
        type="button"
        aria-label={`Tăng số lượng ${label}`}
        title={atMax ? maxHint : undefined}
        disabled={atMax}
        onClick={() => onChange(value + 1)}
        className="w-11 h-11 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40"
      >
        <Plus className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
