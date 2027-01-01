import React from 'react';
import { labelClass } from './ui';

const splitTags = (value) => String(value || '').split(',').map((t) => t.trim()).filter(Boolean);

// Tags are stored as comma-separated text; picking from a list keeps them matching the shop filters
export default function TagChoice({ label, options, value, onChange }) {
  const chosen = splitTags(value);
  return (
    <fieldset>
      <legend className={labelClass}>{label}</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {[...new Set([...options, ...chosen])].map((tag) => {
          const on = chosen.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              aria-pressed={on}
              onClick={() => onChange((on ? chosen.filter((t) => t !== tag) : [...chosen, tag]).join(','))}
              className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-full border text-xs font-semibold ${on ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
