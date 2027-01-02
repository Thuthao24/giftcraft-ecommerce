import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Heart, Search, SlidersHorizontal, X } from 'lucide-react';
import api, { loadErrorMessage } from '../api/client';
import ProductCard, { ProductCardSkeleton } from '../components/ProductCard';
import ShopTabs from '../components/ShopTabs';
import { OCCASIONS, PRICE_RANGES, RECIPIENTS, findPriceRange } from '../utils/giftOptions';
import { useWishlist } from '../utils/wishlist';

const PACKAGING_SLUGS = new Set(['hop-qua', 'thiep-phu-kien']);
const SORTS = [
  { value: 'best_selling', label: 'Bán chạy nhất' },
  { value: 'top_rated', label: 'Đánh giá cao nhất' },
  { value: 'newest_created', label: 'Mới nhất' },
  { value: 'price_asc', label: 'Giá thấp đến cao' },
  { value: 'price_desc', label: 'Giá cao đến thấp' },
  { value: 'name_asc', label: 'Tên A – Z' },
];
const SEARCH_DELAY_MS = 400;
const selectClass = 'w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-base sm:text-sm';

export default function ProductsPage() {
  // The address bar holds every filter, so links, Back and refresh all keep the same results
  const [searchParams, setSearchParams] = useSearchParams();
  const param = (key) => searchParams.get(key) || '';
  const q = param('q');
  const category = param('category');
  const occasion = param('occasion');
  const recipient = param('recipient');
  const price = param('price');
  const sort = param('sort') || 'best_selling';
  const showWishlist = param('view') === 'wishlist';
  const page = Math.max(1, Number(param('page')) || 1);

  const wishlist = useWishlist();
  const wishlistKey = showWishlist ? wishlist.ids.join(',') : '';
  const [searchText, setSearchText] = useState(q);
  const lastAppliedQ = useRef(q);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, total_pages: 1 });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const update = (changes, options) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!('page' in changes)) next.delete('page');
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, String(value));
        else next.delete(key);
      }
      return next;
    }, options);
  };

  useEffect(() => {
    api.get('/categories').then((r) => setCategories(r.data.data || [])).catch(() => {});
  }, []);

  // Typing searches after a short pause; a search from the top bar updates this box too
  useEffect(() => {
    if (q !== lastAppliedQ.current) {
      lastAppliedQ.current = q;
      setSearchText(q);
      return undefined;
    }
    if (searchText.trim() === q) return undefined;
    const timer = setTimeout(() => {
      lastAppliedQ.current = searchText.trim();
      update({ q: searchText.trim() }, { replace: true });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, q]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setFailed('');
    const range = findPriceRange(price);
    const params = { limit: 24, page, sort };
    if (showWishlist) params.ids = wishlistKey;
    else if (!PACKAGING_SLUGS.has(category)) params.item_type = 'gift';
    if (q) params.q = q;
    if (category) params.category = category;
    if (occasion) params.occasion = occasion;
    if (recipient) params.recipient = recipient;
    if (range?.min) params.min_price = range.min;
    if (range?.max) params.max_price = range.max;
    api
      .get('/products', { params })
      .then((r) => {
        if (!current) return;
        setProducts(r.data.data || []);
        setPagination(r.data.pagination);
      })
      .catch((err) => current && setFailed(loadErrorMessage(err, 'sản phẩm')))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [q, category, occasion, recipient, price, sort, page, showWishlist, wishlistKey]);

  const activeCategories = categories.filter((c) => Number(c.product_count) > 0);
  const filterCount = [occasion, recipient, price].filter(Boolean).length;
  const hasFilters = filterCount > 0 || q || category || showWishlist;
  const resetAll = () => {
    lastAppliedQ.current = '';
    setSearchText('');
    setSearchParams({});
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <ShopTabs />
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            {showWishlist ? 'Quà tặng yêu thích' : 'Quà tặng lẻ'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5" aria-live="polite">
            {loading ? 'Đang tìm quà...' : failed ? 'Chưa tải được danh sách' : `${pagination.total} sản phẩm${q ? ` cho "${q}"` : ''}`}
          </p>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              aria-label="Tìm sản phẩm"
              placeholder="Gấu bông, nến thơm, sổ tay..."
              className="w-full min-h-[44px] pl-9 pr-11 rounded-xl border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-brand-500 bg-white"
            />
            {searchText && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                onClick={() => setSearchText('')}
                className="absolute right-0 top-0 w-11 h-11 inline-flex items-center justify-center text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-pressed={showWishlist}
            aria-label={`Quà yêu thích (${wishlist.ids.length})`}
            onClick={() => update({ view: showWishlist ? '' : 'wishlist' })}
            className={`min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl border text-xs font-semibold shrink-0 ${
              showWishlist ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            <Heart className="w-4 h-4" aria-hidden="true" /> {wishlist.ids.length}
          </button>
          <button
            type="button"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
            className="md:hidden min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> Lọc{filterCount > 0 ? ` (${filterCount})` : ''}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-3" role="group" aria-label="Danh mục">
        {[{ id: 0, slug: '', name: 'Tất cả quà tặng' }, ...activeCategories].map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={category === c.slug}
            onClick={() => update({ category: c.slug })}
            className={`min-h-[44px] sm:min-h-[38px] px-3.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
              category === c.slug
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-slate-700 border-slate-200 hover:border-brand-500'
            }`}
          >
            {c.name}
          </button>
        ))}
      </div>

      <div className={`${showFilters ? 'grid' : 'hidden'} md:grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 mb-6`}>
        <select aria-label="Dịp tặng" value={occasion} onChange={(e) => update({ occasion: e.target.value })} className={selectClass}>
          <option value="">Mọi dịp tặng</option>
          {OCCASIONS.map((o) => <option key={o}>{o}</option>)}
        </select>
        <select aria-label="Người nhận" value={recipient} onChange={(e) => update({ recipient: e.target.value })} className={selectClass}>
          <option value="">Mọi người nhận</option>
          {RECIPIENTS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <select aria-label="Khoảng giá" value={price} onChange={(e) => update({ price: e.target.value })} className={selectClass}>
          <option value="">Mọi mức giá</option>
          {PRICE_RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <select aria-label="Sắp xếp" value={sort} onChange={(e) => update({ sort: e.target.value })} className={selectClass}>
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>

      {loading && !products.length ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
          {Array.from({ length: 8 }, (_, i) => <ProductCardSkeleton key={i} />)}
        </div>
      ) : failed || !products.length ? (
        <div className="text-center py-14 px-4 bg-white rounded-2xl border border-slate-200 space-y-3">
          <p className="text-slate-600 text-sm">
            {failed
              ? failed
              : showWishlist && !wishlist.ids.length
                ? 'Bạn chưa lưu món nào. Bấm hình trái tim trên sản phẩm để lưu lại.'
                : 'Không có sản phẩm nào khớp với bộ lọc này.'}
          </p>
          {hasFilters && !failed && (
            <button type="button" onClick={resetAll} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700">
              Xem tất cả quà tặng
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            {products.map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
          {pagination.total_pages > 1 && (
            <nav aria-label="Phân trang" className="mt-8 flex flex-wrap items-center justify-center gap-2 text-sm font-semibold">
              <button
                type="button"
                aria-label="Trang trước"
                disabled={page <= 1}
                onClick={() => update({ page: page - 1 })}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              {Array.from({ length: pagination.total_pages }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-current={n === page ? 'page' : undefined}
                  onClick={() => {
                    update({ page: n });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`w-11 h-11 rounded-xl border ${
                    n === page ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-700 border-slate-300 hover:border-brand-500'
                  }`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                aria-label="Trang sau"
                disabled={page >= pagination.total_pages}
                onClick={() => update({ page: page + 1 })}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
