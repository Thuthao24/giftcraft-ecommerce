import React from 'react';
import { Star } from 'lucide-react';

export function StarRating({ value, count, size = 'w-3.5 h-3.5' }) {
  const rating = Number(value || 0);
  return (
    <span
      className="inline-flex items-center gap-0.5 text-amber-500"
      role="img"
      aria-label={`${rating.toLocaleString('vi-VN')} trên 5 sao${count !== undefined ? `, ${count} đánh giá` : ''}`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`${size} ${n <= Math.round(rating) ? 'fill-current' : 'text-slate-300'}`} aria-hidden="true" />
      ))}
    </span>
  );
}

export function StarInput({ value, onChange, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} sao`}
          onClick={() => onChange(n)}
          className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center ${n <= value ? 'text-amber-500' : 'text-slate-300'}`}
        >
          <Star className="w-6 h-6 fill-current" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
