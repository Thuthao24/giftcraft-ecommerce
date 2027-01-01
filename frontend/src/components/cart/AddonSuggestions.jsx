import React, { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { useCart } from '../../context/CartContext';
import ProductImage from '../ProductImage';

const SHOWN = 6;

// Small gifts ordered by how well they fill the amount still missing for freeship or a voucher
export default function AddonSuggestions({ missingAmount }) {
  const { cart, addProduct } = useCart();
  const [pool, setPool] = useState([]);

  useEffect(() => {
    api.get('/products?item_type=gift&sort=price_asc&limit=60').then((r) => setPool(r.data.data || [])).catch(() => {});
  }, []);

  const suggestions = useMemo(() => {
    const chosen = new Set([
      ...cart.items.map((i) => i.product_id),
      ...cart.custom_boxes.flatMap((b) => b.items.map((i) => i.product_id)),
    ]);
    const available = pool.filter((p) => Number(p.stock) > 0 && !chosen.has(p.id));
    if (missingAmount <= 0) return available.slice(0, SHOWN);
    const enough = available.filter((p) => Number(p.price) >= missingAmount);
    const below = available.filter((p) => Number(p.price) < missingAmount).reverse();
    return [...enough.slice(0, SHOWN / 2), ...below].slice(0, SHOWN);
  }, [pool, cart, missingAmount]);

  if (!suggestions.length) return null;
  return (
    <section>
      <h2 className="font-bold text-sm text-slate-900 mb-2">
        {missingAmount > 0 ? `Thêm món từ ${formatVND(missingAmount)} là đủ ưu đãi` : 'Thêm món nhỏ cho hộp quà vui hơn'}
      </h2>
      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
        {suggestions.map((p) => (
          <div key={p.id} className="w-36 shrink-0 p-2.5 rounded-xl border border-slate-200 bg-white flex flex-col">
            <ProductImage src={p.image_url} alt="" className="w-full aspect-square rounded-lg object-cover bg-slate-50" />
            <div className="mt-2 text-xs font-medium text-slate-800 line-clamp-2">{p.name}</div>
            <div className="mt-auto pt-2 flex items-center justify-between gap-1">
              <span className="text-xs font-bold text-brand-700 tabular-nums">{formatVND(p.price)}</span>
              <button
                type="button"
                aria-label={`Thêm ${p.name} vào giỏ`}
                onClick={() => addProduct(p, 1)}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg bg-rose-50 text-brand-700 hover:bg-brand-600 hover:text-white"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
