import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { useCart } from '../../context/CartContext';
import ProductImage from '../ProductImage';

const SHOWN = 6;

// `reaches(price)` says whether adding that one gift is enough for the offer in `goal` (FIX-46)
function GiftRow({ title, gifts, onAdd }) {
  if (!gifts.length) return null;
  return (
    <section>
      <h2 className="font-bold text-sm text-slate-900 mb-2">{title}</h2>
      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
        {gifts.map((p) => (
          <div key={p.id} className="w-36 shrink-0 p-2.5 rounded-xl border border-slate-200 bg-white flex flex-col">
            <ProductImage src={p.image_url} alt="" className="w-full aspect-square rounded-lg object-cover bg-slate-50" />
            <div className="mt-2 text-xs font-medium text-slate-800 line-clamp-2">{p.name}</div>
            <div className="mt-auto pt-2 flex items-center justify-between gap-1">
              <span className="text-xs font-bold text-brand-700 tabular-nums">{formatVND(p.price)}</span>
              <button
                type="button"
                aria-label={`Thêm ${p.name} vào giỏ`}
                onClick={() => onAdd(p, 1)}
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

export default function AddonSuggestions({ goal, reaches }) {
  const { cart, addProduct } = useCart();
  const [pool, setPool] = useState([]);

  useEffect(() => {
    api.get('/products?item_type=gift&sort=price_asc&limit=60').then((r) => setPool(r.data.data || [])).catch(() => {});
  }, []);

  const inCart = new Set([
    ...cart.items.map((i) => i.product_id),
    ...cart.custom_boxes.flatMap((b) => b.items.map((i) => i.product_id)),
  ]);
  const available = pool.filter((p) => Number(p.stock) > 0 && !inCart.has(p.id));
  const isEnough = (p) => Boolean(goal) && reaches(Number(p.price));
  return (
    <>
      <GiftRow title={`Chỉ cần thêm một món dưới đây là ${goal}`} gifts={available.filter(isEnough).slice(0, SHOWN)} onAdd={addProduct} />
      <GiftRow title="Món nhỏ cho hộp quà vui hơn" gifts={available.filter((p) => !isEnough(p)).slice(0, SHOWN)} onAdd={addProduct} />
    </>
  );
}
