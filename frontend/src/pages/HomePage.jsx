import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Gift, Sparkles, ShieldCheck, Truck, ArrowRight, ShoppingBag } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';

const GIFT_CATEGORY_SLUGS = new Set(['gau-bong', 'nen-thom', 'hoa-kho', 'so-tay-but']);

export default function HomePage() {
  const [featured, setFeatured] = useState([]);
  const [totalGifts, setTotalGifts] = useState(0);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const { addProduct } = useCart();

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api.get('/products?item_type=gift&limit=8').then((r) => {
        setFeatured(r.data.data || []);
        setTotalGifts(Number(r.data.pagination?.total || 0));
      }),
      api.get('/categories').then((r) => setCategories(r.data.data || [])),
    ])
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const giftCategories = categories.filter(
    (c) => Number(c.product_count) > 0 && GIFT_CATEGORY_SLUGS.has(c.slug)
  );
  const displayCategories = giftCategories.length
    ? giftCategories
    : categories.filter((c) => Number(c.product_count) > 0);

  return (
    <div>
      {/* Hero */}
      <section className="bg-gradient-to-br from-rose-50 via-amber-50/40 to-white border-b border-rose-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-14 md:py-20 grid md:grid-cols-2 gap-8 md:gap-10 items-center">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-brand-700 text-xs font-semibold mb-3 sm:mb-4">
              <Sparkles className="w-3.5 h-3.5" /> Quà tặng cá nhân hóa thủ công
            </span>
            <h1 className="text-2xl sm:text-4xl md:text-5xl font-extrabold text-slate-900 leading-tight">
              Tự tay thiết kế <span className="text-brand-600">Hộp Quà</span> mang dấu ấn riêng
            </h1>
            <p className="mt-3 sm:mt-4 text-slate-600 text-sm sm:text-lg leading-relaxed">
              Chọn mẫu hộp theo sức chứa, phối từng món quà yêu thích từ{' '}
              {totalGifts > 0 ? `${totalGifts} sản phẩm tuyển chọn` : 'bộ sưu tập quà tặng tuyển chọn'},
              xem trực quan hình ảnh hộp quà, viết thiệp chúc mừng và đặt giao ngay.
            </p>
            <div className="mt-5 sm:mt-8 flex flex-col sm:flex-row flex-wrap gap-3">
              <Link
                to="/builder"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 shadow-md shadow-rose-200 transition text-sm sm:text-base"
              >
                <Gift className="w-5 h-5" /> Thiết kế Hộp Quà ngay
              </Link>
              <Link
                to="/recommend"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white border border-rose-200 text-brand-700 font-semibold hover:bg-rose-50 transition text-sm sm:text-base"
              >
                <Sparkles className="w-5 h-5" /> Gợi ý quà theo ngân sách
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <Link to="/builder" className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-rose-100 hover:border-brand-400 transition">
              <Gift className="w-7 h-7 sm:w-8 sm:h-8 text-brand-600 mb-2 sm:mb-3" />
              <h3 className="font-bold text-sm sm:text-base text-slate-900">Gift Box Builder</h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">Xem trước hộp quà bằng ảnh thật & kiểm tra tồn kho real-time.</p>
            </Link>
            <Link to="/recommend" className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-rose-100 hover:border-amber-300 transition">
              <Sparkles className="w-7 h-7 sm:w-8 sm:h-8 text-amber-500 mb-2 sm:mb-3" />
              <h3 className="font-bold text-sm sm:text-base text-slate-900">Gợi ý thông minh</h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">Lọc theo người nhận, dịp lễ, phong cách & ngân sách.</p>
            </Link>
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-rose-100">
              <Truck className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-600 mb-2 sm:mb-3" />
              <h3 className="font-bold text-sm sm:text-base text-slate-900">Giao quà ẩn giá</h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">Freeship đơn từ 500k, bọc chống sốc, theo dõi hành trình.</p>
            </div>
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-rose-100">
              <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8 text-indigo-600 mb-2 sm:mb-3" />
              <h3 className="font-bold text-sm sm:text-base text-slate-900">VNPay Sandbox & COD</h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">Thanh toán an toàn, tự hoàn kho nếu giao dịch hủy.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="flex items-center justify-between gap-2 mb-4 sm:mb-6">
          <h2 className="text-lg sm:text-2xl font-bold text-slate-900">
            Danh mục quà tặng ({displayCategories.length})
          </h2>
          <Link to="/products" className="text-xs sm:text-sm font-semibold text-brand-600 flex items-center gap-1 hover:underline shrink-0">
            Xem tất cả <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          {displayCategories.map((c) => (
            <Link
              key={c.id}
              to={`/products?category=${c.slug}`}
              className="p-3.5 sm:p-5 rounded-2xl bg-white border border-slate-200 hover:border-brand-500 hover:shadow-sm transition flex flex-col justify-between"
            >
              <div>
                <div className="font-bold text-sm sm:text-base text-slate-900">{c.name}</div>
                {c.description && (
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-1 line-clamp-2">{c.description}</p>
                )}
              </div>
              <div className="text-xs font-semibold text-brand-600 mt-2.5">{c.product_count} sản phẩm →</div>
            </Link>
          ))}
        </div>
      </section>

      {/* Featured */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-10 sm:pb-14">
        <div className="flex items-center justify-between gap-2 mb-4 sm:mb-6">
          <h2 className="text-lg sm:text-2xl font-bold text-slate-900">Quà tặng nổi bật</h2>
          <Link to="/products" className="text-xs sm:text-sm font-semibold text-brand-600 flex items-center gap-1 hover:underline shrink-0">
            Xem tất cả {totalGifts > 0 ? `${totalGifts} món` : ''} <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse">
                <div className="aspect-square bg-slate-100" />
                <div className="p-3.5 space-y-2">
                  <div className="h-3 bg-slate-100 rounded w-1/2" />
                  <div className="h-4 bg-slate-100 rounded w-5/6" />
                  <div className="h-7 bg-slate-100 rounded w-full mt-3" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
            {featured.map((p) => (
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
                </Link>
                <div className="p-3 sm:p-4 flex-1 flex flex-col">
                  <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs">
                    <span className="text-brand-600 font-semibold truncate">{p.category_name}</span>
                    <span className="text-slate-400 shrink-0">Kho: {p.stock}</span>
                  </div>
                  <Link
                    to={`/products/${p.id}`}
                    className="font-semibold text-xs sm:text-sm md:text-base text-slate-900 mt-1 line-clamp-2 min-h-[2.25rem] sm:min-h-[2.75rem] hover:text-brand-600"
                  >
                    {p.name}
                  </Link>
                  <div className="mt-auto pt-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="font-extrabold text-sm sm:text-base text-brand-700">{formatVND(p.price)}</span>
                    <button
                      type="button"
                      onClick={() => addProduct(p, 1)}
                      disabled={p.stock < 1}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-xl bg-rose-50 text-brand-700 text-xs font-semibold hover:bg-brand-600 hover:text-white transition disabled:opacity-50"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      {p.stock < 1 ? 'Hết hàng' : 'Thêm giỏ'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
