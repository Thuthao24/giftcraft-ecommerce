import React from 'react';

// Single-choice filter chips that scroll sideways on phones instead of widening the page
export default function ChipRow({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 max-w-full">
      {options.map((o) => {
        const option = typeof o === 'string' ? { value: o, label: o } : o;
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`min-h-[44px] sm:min-h-[38px] px-4 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
              active
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-slate-700 border-slate-200 hover:border-brand-500'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
