import React from 'react';
import { Button } from './ui';

// Tick the returned items that can be sold again and how many of each
export default function RestockChecklist({ items, onChange }) {
  const update = (id, patch) => onChange(items.map((it) => (it.product_id === id ? { ...it, ...patch } : it)));
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onChange(items.map((it) => ({ ...it, selected: true, quantity: it.maxQty })))}>Tất cả còn nguyên</Button>
        <Button onClick={() => onChange(items.map((it) => ({ ...it, selected: false })))}>Không nhập món nào</Button>
      </div>
      <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
        {items.map((it) => (
          <li
            key={it.product_id}
            className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${it.selected ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}
          >
            <label className="flex items-start gap-2.5 min-h-[40px] cursor-pointer flex-1 basis-48">
              <input type="checkbox" checked={it.selected} onChange={(e) => update(it.product_id, { selected: e.target.checked })} className="w-5 h-5 accent-emerald-600 shrink-0" />
              <span className="min-w-0">
                <span className="block font-semibold text-slate-900">{it.name} {it.sku && <span className="font-mono font-normal text-slate-600">{it.sku}</span>}</span>
                <span className="block text-slate-600">
                  {it.sources.join(', ')}, trong đơn có {it.maxQty}
                  {it.faulty && <strong className="text-red-700">, khách báo lỗi</strong>}
                </span>
              </span>
            </label>
            <label className="flex items-center gap-1.5 text-slate-600">
              Nhập lại
              <input
                type="number"
                min={1}
                max={it.maxQty}
                disabled={!it.selected}
                value={it.quantity}
                onChange={(e) => update(it.product_id, { quantity: Math.min(it.maxQty, Math.max(1, Math.trunc(Number(e.target.value) || 1))) })}
                className="w-16 min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white text-center text-base sm:text-sm font-bold disabled:opacity-40"
              />
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
