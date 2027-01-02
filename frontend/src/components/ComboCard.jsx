import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import { stockStatus } from '../utils/stock';
import ProductImage from './ProductImage';

const EXPRESS_LAST_MINUTE = 19 * 60;

// "Giao trong ngày" is only promised while at least one express slot is still open today (Vietnam time)
export function canDeliverToday(hub) {
  const vn = new Date(Date.now() + 7 * 3600 * 1000);
  return hub === 'Ho Chi Minh' && vn.getUTCHours() * 60 + vn.getUTCMinutes() < EXPRESS_LAST_MINUTE;
}

export function ComboPhotos({ combo, className = 'aspect-[16/10]' }) {
  const gifts = (combo.items || []).filter((it) => it.item_type === 'gift' && it.image_url).slice(0, 3);
  if (gifts.length < 2) {
    return (
      <div className={className}>
        <ProductImage src={combo.image_url || gifts[0]?.image_url} alt={combo.name} className="w-full h-full object-cover" />
      </div>
    );
  }
  return (
    <div className={`grid gap-0.5 bg-rose-100/50 ${gifts.length === 3 ? 'grid-cols-3' : 'grid-cols-2'} ${className}`}>
      {gifts.map((it) => (
        <div key={it.product_id} className="min-h-0 overflow-hidden">
          <ProductImage src={it.image_url} alt={it.name} className="w-full h-full object-cover" />
        </div>
      ))}
    </div>
  );
}

export function ComboPrice({ combo, large = false }) {
  return (
    <div>
      {Number(combo.savings_amount) > 0 && (
        <div className="text-xs text-slate-500">
          Mua lẻ: <span className="line-through tabular-nums">{formatVND(combo.retail_total)}</span>
        </div>
      )}
      <div className={`${large ? 'text-3xl' : 'text-lg'} font-extrabold text-brand-700 tabular-nums`}>{formatVND(combo.price)}</div>
    </div>
  );
}

export function ComboCardSkeleton() {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse">
      <div className="aspect-[16/10] bg-slate-100" />
      <div className="p-4 h-[228px] flex flex-col gap-2">
        <div className="h-5 bg-slate-100 rounded w-3/4" />
        <div className="h-8 bg-slate-100 rounded w-full" />
        <div className="h-4 bg-slate-100 rounded w-1/3" />
        <div className="mt-auto h-7 bg-slate-100 rounded w-1/2" />
        <div className="h-11 bg-slate-100 rounded-xl w-full" />
      </div>
    </div>
  );
}

export default function ComboCard({ combo }) {
  const { addCombo, hub } = useCart();
  const stock = stockStatus(combo.max_available_qty, 'bộ');
  return (
    <article className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md hover:border-rose-200 transition">
      <Link to={`/combos/${combo.id}`} className="relative block bg-slate-50">
        <ComboPhotos combo={combo} />
        {Number(combo.savings_percent) > 0 && (
          <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-brand-600 text-white text-xs font-bold shadow">
            Tiết kiệm {combo.savings_percent}%
          </span>
        )}
        {stock.available && canDeliverToday(hub) && (
          <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow">
            Giao trong ngày
          </span>
        )}
      </Link>
      <div className="p-4 flex-1 flex flex-col">
        <Link to={`/combos/${combo.id}`} className="font-bold text-base text-slate-900 hover:text-brand-600 line-clamp-2">
          {combo.name}
        </Link>
        <p className="text-xs text-slate-500 mt-1 line-clamp-2">
          {(combo.items || []).map((it) => `${it.name}${Number(it.quantity) > 1 ? ` ×${it.quantity}` : ''}`).join(' · ')}
        </p>
        <span className={`text-xs font-medium mt-2 ${stock.className}`}>{stock.label}</span>
        <div className="mt-auto pt-3">
          <ComboPrice combo={combo} />
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-semibold">
            <Link
              to={`/combos/${combo.id}`}
              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 text-brand-700 hover:bg-rose-50"
            >
              Xem hộp <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
            <button
              type="button"
              disabled={!stock.available}
              onClick={() => addCombo(combo)}
              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-brand-600 text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500"
            >
              <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" /> {stock.available ? 'Thêm giỏ' : 'Hết hàng'}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
