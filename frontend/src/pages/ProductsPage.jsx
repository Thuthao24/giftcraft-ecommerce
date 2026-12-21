import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, ChevronLeft, ChevronRight, ShoppingBag, Gift, SlidersHorizontal, X } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';

const PACKAGING_SLUGS = new Set(['hop-qua', 'thiep-phu-kien']);

export default function ProductsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 24, total_pages: 1 });
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [category, setCategory] = useState(searchParams.get('category') || '');
  const [catalogScope, setCatalogScope] = useState(
    PACKAGING_SLUGS.has(searchParams.get('category') || '') ? 'all' : 'gift'
  );
  const [occasion, setOccasion] = useState('');
  const [recipient, setRecipient] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const { addProduct } = useCart();

  useEffect(() => {
    api.get('/categories').then((r) => setCategories(r.data.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    const paramCat = searchParams.get('category') || '';
    setCategory(paramCat);
    if (PACKAGING_SLUGS.has(paramCat)) {
      setCatalogScope('all');
    }
  }, [searchParams]);

  useEffect(() => {
    setPage(1);
  }, [q, category, catalogScope, occasion, recipient, maxPrice, sort]);

  useEffect(() => {
    setLoading(true);
    const params = { limit: 24, page, sort };
    if (catalogScope === 'gift' && !PACKAGING_SLUGS.has(category)) {
      params.item_type = 'gift';
    }
    if (q) params.q = q;
    if (category) params.category = category;
    if (occasion) params.occasion = occasion;
    if (recipient) params.recipient = recipient;
    if (maxPrice) params.max_price = maxPrice;

    api
      .get('/products', { params })
      .then((r) => {
        setProducts(r.data.data || []);
        if (r.data.pagination) setPagination(r.data.pagination);
      })
      .finally(() => setLoading(false));
  }, [q, category, catalogScope, occasion, recipient, maxPrice, sort, page]);

  const activeCategories = categories.filter((c) => Number(c.product_count) > 0);
  const giftCategories = activeCategories.filter((c) => !PACKAGING_SLUGS.has(c.slug));
  const packagingCategories = activeCategories.filter((c) => PACKAGING_SLUGS.has(c.slug));

  const selectCategory = (slug) => {
    setCategory(slug);
    if (PACKAGING_SLUGS.has(slug)) {
      setCatalogScope('all');
    } else if (slug) {
      setCatalogScope('gift');
    }
    setSearchParams(slug ? { category: slug } : {});
  };

  const resetFilters = () => {
    setQ('');
    setCategory('');
    setCatalogScope('gift');
    setOccasion('');
    setRecipient('');
    setMaxPrice('');
    setSort('newest');
    setSearchParams({});
  };

  const activeFilterCount = [occasion, recipient, maxPrice, q].filter(Boolean).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Danh mục Quà tặng GiftCraft</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Hiển thị {products.length} / {pagination.total} sản phẩm (Trang {pagination.page}/{Math.max(1, pagination.total_pages)}).
          </p>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm gấu bông, nến thơm, hoa khô, sổ tay..."
              className="w-full pl-9 pr-8 py-2.5 sm:py-2 rounded-xl border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-brand-500 bg-white"
            />
            {q && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                onClick={() => setQ('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowMobileFilters((v) => !v)}
            className="md:hidden inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4" />
            Lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
        </div>
      </div>

      {/* Category Pills (touch-friendly horizontal scroll on mobile) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-4">
        <button
          type="button"
          onClick={() => {
            setCatalogScope('gift');
            selectCategory('');
          }}
          className={`px-3.5 py-2 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
            category === '' && catalogScope === 'gift'
              ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
          }`}
        >
          Tất cả Quà tặng ({giftCategories.reduce((s, c) => s + Number(c.product_count || 0), 0)})
        </button>
        {giftCategories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => selectCategory(c.slug)}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
              category === c.slug
                ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
            }`}
          >
            {c.name} ({c.product_count})
          </button>
        ))}
        {packagingCategories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => selectCategory(c.slug)}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
              category === c.slug
                ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-400'
            }`}
          >
            {c.name} ({c.product_count})
          </button>
        ))}
      </div>

      {/* Advanced Filters (Always visible on desktop, collapsible on mobile) */}
      <div
        className={`${showMobileFilters ? 'grid' : 'hidden md:grid'} bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 mb-6 grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5 sm:gap-3 text-base sm:text-sm`}
      >
        <select
          value={category}
          onChange={(e) => selectCategory(e.target.value)}
          className="px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 bg-white"
        >
          <option value="">Tất cả danh mục quà</option>
          {activeCategories.map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name} ({c.product_count})
            </option>
          ))}
        </select>
        <select
          value={occasion}
          onChange={(e) => setOccasion(e.target.value)}
          className="px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 bg-white"
        >
          <option value="">Mọi dịp tặng</option>
          {['Sinh nhật', 'Kỷ niệm', 'Tốt nghiệp', '8/3', '20/10', 'Giáng sinh', 'Valentine', 'Cảm ơn', 'Tân gia'].map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        <select
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          className="px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 bg-white"
        >
          <option value="">Mọi người nhận</option>
          {['Người yêu', 'Bạn bè', 'Người thân', 'Đồng nghiệp', 'Sinh viên'].map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <select
          value={maxPrice}
          onChange={(e) => setMaxPrice(e.target.value)}
          className="px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 bg-white"
        >
          <option value="">Mọi mức giá</option>
          <option value="100000">Dưới 100.000đ</option>
          <option value="200000">Dưới 200.000đ</option>
          <option value="300000">Dưới 300.000đ</option>
          <option value="400000">Dưới 400.000đ</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 bg-white"
        >
          <option value="newest">Sắp xếp: Mặc định</option>
          <option value="price_asc">Giá tăng dần</option>
          <option value="price_desc">Giá giảm dần</option>
          <option value="name_asc">Tên A → Z</option>
        </select>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse">
              <div className="aspect-square bg-slate-100" />
              <div className="p-3.5 space-y-2">
                <div className="h-3 bg-slate-100 rounded w-1/2" />
                <div className="h-4 bg-slate-100 rounded w-5/6" />
                <div className="h-8 bg-slate-100 rounded w-full mt-3" />
              </div>
            </div>
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="text-center py-14 px-4 bg-white rounded-2xl border border-slate-200 space-y-3">
          <p className="text-slate-600 text-sm">Không tìm thấy sản phẩm phù hợp với bộ lọc hiện tại.</p>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700"
          >
            Đặt lại bộ lọc
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
            {products.map((p) => (
              <div
                key={p.id}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md hover:border-rose-200 transition group"
              >
                <Link to={`/products/${p.id}`} className="relative aspect-square bg-slate-50 overflow-hidden block">
                  <ProductImage
                    src={p.image_url}
                    alt={p.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-white/90 backdrop-blur text-[10px] font-bold text-slate-700 shadow-sm">
                    {p.sku}
                  </span>
                  {Number(p.stock) <= 3 && Number(p.stock) > 0 && (
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold shadow-sm">
                      Còn {p.stock}
                    </span>
                  )}
                </Link>
                <div className="p-3 sm:p-4 flex-1 flex flex-col">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500 gap-1">
                    <span className="text-brand-600 font-semibold truncate">{p.category_name}</span>
                    <span className="shrink-0">Kho: {p.stock}</span>
                  </div>
                  <Link
                    to={`/products/${p.id}`}
                    className="font-semibold text-xs sm:text-sm md:text-base text-slate-900 mt-1 line-clamp-2 min-h-[2.25rem] sm:min-h-[2.75rem] hover:text-brand-600"
                  >
                    {p.name}
                  </Link>
                  {p.item_type === 'gift' && (
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                      <span>Chiếm {p.capacity_units} đv hộp</span>
                      <Link to={`/builder?add=${p.id}`} className="inline-flex items-center gap-0.5 text-brand-600 hover:underline font-medium">
                        <Gift className="w-3 h-3" /> Phối hộp
                      </Link>
                    </div>
                  )}
                  {p.item_type === 'box' && (
                    <span className="text-[11px] text-slate-400 mt-1">Sức chứa tối đa: {p.max_capacity} đv</span>
                  )}
                  <div className="mt-auto pt-2.5 sm:pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="font-extrabold text-sm sm:text-base text-brand-700">{formatVND(p.price)}</span>
                    <button
                      type="button"
                      onClick={() => addProduct(p, 1)}
                      disabled={p.stock < 1}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:bg-slate-300 transition"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      {p.stock < 1 ? 'Hết hàng' : 'Giỏ hàng'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {pagination.total_pages > 1 && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" /> Trước
              </button>
              {Array.from({ length: pagination.total_pages }).map((_, idx) => {
                const pg = idx + 1;
                return (
                  <button
                    key={pg}
                    type="button"
                    onClick={() => setPage(pg)}
                    className={`w-10 h-10 rounded-xl text-sm font-bold border ${
                      pg === page
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-brand-400'
                    }`}
                  >
                    {pg}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={page >= pagination.total_pages}
                onClick={() => setPage((p) => Math.min(pagination.total_pages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold disabled:opacity-40"
              >
                Sau <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
