import React, { useState } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import { formatVND } from '../../api/client';
import { getItemTypeMeta } from '../../utils/labels';
import ProductImage from '../ProductImage';
import { Empty, fieldClass } from './ui';

const TYPES = ['gift', 'box', 'card', 'wrap'];

// Pick combo contents by picture; quantities above 1 are allowed
export default function ProductPicker({ products, items, onChange }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const quantityOf = (id) => Number(items.find((i) => Number(i.product_id) === Number(id))?.quantity || 0);
  const needle = query.trim().toLowerCase();
  const shown = products
    .filter((p) => (!type || p.item_type === type) && (!needle || `${p.name} ${p.sku}`.toLowerCase().includes(needle)))
    .sort((a, b) => Number(quantityOf(b.id) > 0) - Number(quantityOf(a.id) > 0));

  const setQuantity = (id, quantity) => {
    const others = items.filter((i) => Number(i.product_id) !== Number(id));
    if (quantity < 1) onChange(others);
    else if (others.length === items.length) onChange([...items, { product_id: Number(id), quantity }]);
    else onChange(items.map((i) => (Number(i.product_id) === Number(id) ? { ...i, quantity } : i)));
  };
  const stepClass = 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white disabled:opacity-40';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <label className="relative flex-1 basis-48">
          <span className="sr-only">Tìm sản phẩm</span>
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tên hoặc mã SKU" className={`${fieldClass} !mt-0 pl-9`} />
        </label>
        <select aria-label="Loại sản phẩm" value={type} onChange={(e) => setType(e.target.value)} className={`${fieldClass} !mt-0 !w-auto`}>
          <option value="">Tất cả loại</option>
          {TYPES.map((t) => <option key={t} value={t}>{getItemTypeMeta(t).label}</option>)}
        </select>
      </div>
      <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-96 overflow-y-auto pr-1">
        {!shown.length && <li className="col-span-full"><Empty>Không có sản phẩm nào khớp.</Empty></li>}
        {shown.map((p) => {
          const quantity = quantityOf(p.id);
          return (
            <li key={p.id} className={`p-2 rounded-xl border bg-white text-xs flex flex-col ${quantity ? 'border-brand-600 ring-1 ring-brand-600' : 'border-slate-200'}`}>
              <ProductImage src={p.image_url} alt="" className="w-full aspect-[4/3] rounded-lg object-cover bg-slate-50" />
              <div className="mt-1.5 font-semibold text-slate-900 line-clamp-2">{p.name}</div>
              <div className="text-slate-600 tabular-nums">{formatVND(p.price)}, vốn {formatVND(p.cost_price)}</div>
              <div className="text-slate-600">Còn {p.stock}</div>
              <div className="mt-auto pt-2 flex items-center justify-between">
                <button type="button" aria-label={`Bớt ${p.name}`} disabled={!quantity} onClick={() => setQuantity(p.id, quantity - 1)} className={stepClass}><Minus className="w-4 h-4" aria-hidden="true" /></button>
                <span className="font-bold text-sm tabular-nums" aria-live="polite">{quantity}</span>
                <button type="button" aria-label={`Thêm ${p.name}`} disabled={quantity >= 50} onClick={() => setQuantity(p.id, quantity + 1)} className={stepClass}><Plus className="w-4 h-4" aria-hidden="true" /></button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
