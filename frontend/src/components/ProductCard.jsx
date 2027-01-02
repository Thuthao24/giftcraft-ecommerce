import React from 'react';
import { Link } from 'react-router-dom';
import { Gift, Heart, ShoppingBag } from 'lucide-react';
import { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import { useWishlist } from '../utils/wishlist';
import { stockStatus } from '../utils/stock';
import ProductImage from './ProductImage';
import { StarRating } from './StarRating';

const BEST_SELLER_MIN_SOLD = 3;

export function WishlistButton({ product, className = '' }) {
  const { has, toggle } = useWishlist();
  const saved = has(product.id);
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? `Bỏ ${product.name} khỏi danh sách yêu thích` : `Lưu ${product.name} vào danh sách yêu thích`}
      onClick={(e) => {
        e.preventDefault();
        toggle(product.id);
      }}
      className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center ${saved ? 'text-brand-600' : 'text-slate-500 hover:text-brand-600'} ${className}`}
    >
      <span className="w-8 h-8 rounded-full bg-white/95 shadow-sm inline-flex items-center justify-center">
        <Heart className={`w-4 h-4 ${saved ? 'fill-current' : ''}`} aria-hidden="true" />
      </span>
    </button>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse">
      <div className="aspect-square bg-slate-100" />
      <div className="p-3.5 space-y-2 h-[182px] sm:h-[200px]">
        <div className="h-3 bg-slate-100 rounded w-1/2" />
        <div className="h-4 bg-slate-100 rounded w-5/6" />
        <div className="h-8 bg-slate-100 rounded w-full mt-3" />
      </div>
    </div>
  );
}

export default function ProductCard({ product: p }) {
  const { addProduct } = useCart();
  const stock = stockStatus(p.stock);
  const sold = Number(p.sold_count || 0);
  const reviewCount = Number(p.review_count || 0);

  return (
    <article className="relative bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md hover:border-rose-200 transition group">
      <Link to={`/products/${p.id}`} className="relative aspect-square bg-slate-50 overflow-hidden block">
        <ProductImage
          src={p.image_url}
          alt={p.name}
          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
        />
        {sold >= BEST_SELLER_MIN_SOLD && (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold shadow-sm">
            Bán chạy
          </span>
        )}
      </Link>
      <WishlistButton product={p} className="absolute top-0 right-0" />

      <div className="p-3 sm:p-4 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs">
          <span className="text-brand-600 font-semibold truncate">{p.category_name}</span>
          <span className={`shrink-0 font-medium ${stock.className}`}>{stock.label}</span>
        </div>
        <Link
          to={`/products/${p.id}`}
          className="font-semibold text-xs sm:text-sm md:text-base text-slate-900 mt-1 line-clamp-2 min-h-[2.25rem] sm:min-h-[2.75rem] hover:text-brand-600"
        >
          {p.name}
        </Link>
        <div className="mt-1 min-h-[18px] flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
          {reviewCount > 0 && (
            <>
              <StarRating value={p.avg_rating} count={reviewCount} />
              <span>({reviewCount})</span>
            </>
          )}
          {sold > 0 && <span>Đã bán {sold}</span>}
        </div>
        {p.item_type === 'box' && (
          <span className="text-[11px] text-slate-500 mt-1">Sức chứa tối đa: {p.max_capacity} đv</span>
        )}
        <div className="mt-auto pt-2.5">
          <div className="font-extrabold text-sm sm:text-base text-brand-700 tabular-nums">{formatVND(p.price)}</div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => addProduct(p, 1)}
              disabled={!stock.available}
              className="flex-1 min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 px-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500 transition"
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {stock.available ? 'Thêm giỏ' : 'Hết hàng'}
            </button>
            {p.item_type === 'gift' && stock.available && (
              <Link
                to={`/builder?add=${p.id}`}
                aria-label={`Phối ${p.name} vào hộp quà`}
                title="Phối vào hộp quà"
                className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-xl border border-rose-200 text-brand-700 hover:bg-rose-50"
              >
                <Gift className="w-4 h-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
