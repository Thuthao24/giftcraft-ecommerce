import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Briefcase,
  Cake,
  Flower2,
  Gift,
  GraduationCap,
  Heart,
  ShieldCheck,
  Sparkles,
  TreePine,
  Truck,
} from 'lucide-react';
import api from '../api/client';
import ComboCard, { ComboCardSkeleton } from '../components/ComboCard';
import ProductCard, { ProductCardSkeleton } from '../components/ProductCard';
import ProductImage from '../components/ProductImage';
import { StarRating } from '../components/StarRating';
import VoucherStrip from '../components/VoucherStrip';
import { useCart } from '../context/CartContext';
import { freeshipSlogan, useShippingMethods } from '../utils/shipping';

const OCCASION_PICKS = [
  { label: 'Sinh nhật', occasion: 'Sinh nhật', Icon: Cake },
  { label: 'Valentine', occasion: 'Valentine', Icon: Heart },
  { label: '8/3 · 20/10', occasion: '8/3', Icon: Flower2 },
  { label: 'Tốt nghiệp', occasion: 'Tốt nghiệp', Icon: GraduationCap },
  { label: 'Giáng sinh', occasion: 'Giáng sinh', Icon: TreePine },
  { label: 'Cảm ơn', occasion: 'Cảm ơn', Icon: Briefcase },
];
const FEATURED_GROUPS = 4;
const FEATURED_PER_GROUP = 2;
const CATEGORY_PLACEHOLDERS = 6;

function SectionTitle({ children, to, linkLabel = 'Xem tất cả' }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4 sm:mb-6">
      <h2 className="text-lg sm:text-2xl font-bold text-slate-900">{children}</h2>
      {to && (
        <Link to={to} className="min-h-[44px] text-xs sm:text-sm font-semibold text-brand-600 inline-flex items-center gap-1 hover:underline shrink-0">
          {linkLabel} <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

export default function HomePage() {
  const [gifts, setGifts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [combos, setCombos] = useState([]);
  const [testimonials, setTestimonials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [combosLoading, setCombosLoading] = useState(true);
  const [categoriesLoading, setCategoriesLoading] = useState(true);

  const { hub } = useCart();
  const slogan = freeshipSlogan(useShippingMethods(), hub);

  useEffect(() => {
    const load = (url, apply) => api.get(url).then((r) => apply(r.data.data || [])).catch(() => {});
    load('/products?item_type=gift&sort=best_selling&limit=100', setGifts).finally(() => setLoading(false));
    load('/categories', setCategories).finally(() => setCategoriesLoading(false));
    load('/giftbox/combos', setCombos).finally(() => setCombosLoading(false));
    load('/testimonials', setTestimonials);
  }, []);

  // Best sellers taken evenly from several categories, so the grid is not ten teddy bears
  const { featured, imageByCategory } = useMemo(() => {
    const groups = new Map();
    for (const g of gifts) {
      if (!groups.has(g.category_slug)) groups.set(g.category_slug, []);
      groups.get(g.category_slug).push(g);
    }
    const picked = [...groups.values()]
      .slice(0, FEATURED_GROUPS)
      .flatMap((list) => list.filter((g) => Number(g.stock) > 0).slice(0, FEATURED_PER_GROUP));
    return {
      featured: picked,
      imageByCategory: new Map([...groups].map(([slug, list]) => [slug, list.find((g) => g.image_url)?.image_url])),
    };
  }, [gifts]);

  const giftCategories = categories.filter((c) => imageByCategory.has(c.slug));
  // A category needs both its name and a product photo
  const categoryPhotosLoading = loading || categoriesLoading;
  const featuredCombos = combos
    .filter((c) => Number(c.max_available_qty) > 0)
    .sort((a, b) => Number(b.savings_percent) - Number(a.savings_percent))
    .slice(0, 3);

  return (
    <div>
      <section className="bg-gradient-to-br from-rose-50 via-amber-50/40 to-white border-b border-rose-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-14 grid md:grid-cols-2 gap-8 md:gap-10 items-center">
          <div className="min-w-0">
            <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold text-slate-900 leading-tight">
              Tự tay thiết kế <span className="text-brand-600">Hộp Quà</span> mang dấu ấn riêng
            </h1>
            <p className="mt-3 sm:mt-4 text-slate-600 text-sm sm:text-lg leading-relaxed">
              Chọn hộp, phối từng món quà, viết thiệp và xem trước hộp quà của bạn. Hoặc chọn nhanh một hộp tụi mình đã phối sẵn.
            </p>
            <div className="mt-5 sm:mt-8 flex flex-col sm:flex-row flex-wrap gap-3">
              <Link
                to="/builder"
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 transition text-sm sm:text-base"
              >
                <Gift className="w-5 h-5" aria-hidden="true" /> Thiết kế Hộp Quà ngay
              </Link>
              <Link
                to="/combos"
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-white border border-rose-200 text-brand-700 font-semibold hover:bg-rose-50 transition text-sm sm:text-base"
              >
                Xem hộp quà có sẵn
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {[
              { Icon: Gift, color: 'text-brand-600', title: 'Tự thiết kế hộp', text: 'Xem trước hộp quà bằng ảnh của từng món.', to: '/builder' },
              { Icon: Sparkles, color: 'text-amber-500', title: 'Gợi ý theo ngân sách', text: 'Chọn người nhận, dịp tặng và số tiền muốn chi.', to: '/recommend' },
              { Icon: Truck, color: 'text-emerald-600', title: 'Giao quà ẩn giá', text: `${slogan ? `${slogan}, đóng` : 'Đóng'} gói chống sốc.`, to: '/policy/giao-hang' },
              { Icon: ShieldCheck, color: 'text-indigo-600', title: 'Thanh toán VNPay & COD', text: 'Trả trước hoặc trả khi nhận hàng đều được.', to: '/policy/thanh-toan' },
            ].map(({ Icon, color, title, text, to }) => (
              <Link key={title} to={to} className="bg-white p-4 sm:p-5 rounded-2xl border border-rose-100 hover:border-brand-500 transition">
                <Icon className={`w-7 h-7 ${color} mb-2`} aria-hidden="true" />
                <div className="font-bold text-sm sm:text-base text-slate-900">{title}</div>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">{text}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="Chọn quà theo dịp" className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <SectionTitle>Bạn đang tìm quà cho dịp nào?</SectionTitle>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-2.5 sm:gap-4">
          {OCCASION_PICKS.map(({ label, occasion, Icon }) => (
            <Link
              key={label}
              to={`/recommend?occasion=${encodeURIComponent(occasion)}`}
              className="min-h-[88px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-brand-500 hover:text-brand-700 transition flex flex-col items-center justify-center gap-2 text-center text-xs sm:text-sm font-semibold text-slate-800"
            >
              <Icon className="w-6 h-6 text-brand-600" aria-hidden="true" /> {label}
            </Link>
          ))}
        </div>
      </section>

      {(combosLoading || featuredCombos.length > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-8 sm:pb-12">
          <SectionTitle to="/combos">Hộp quà phối sẵn</SectionTitle>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {combosLoading
              ? Array.from({ length: 3 }, (_, i) => <ComboCardSkeleton key={i} />)
              : featuredCombos.map((c) => <ComboCard key={c.id} combo={c} />)}
          </div>
        </section>
      )}

      <VoucherStrip />

      {(categoryPhotosLoading || giftCategories.length > 0) && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-8 sm:pb-12">
          <SectionTitle to="/products">Danh mục quà tặng</SectionTitle>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {categoryPhotosLoading &&
              Array.from({ length: CATEGORY_PLACEHOLDERS }, (_, i) => (
                <div key={i} className="rounded-2xl bg-white border border-slate-200 overflow-hidden animate-pulse">
                  <div className="aspect-[4/3] bg-slate-100" />
                  <div className="p-3 h-[66px] sm:h-[70px]" />
                </div>
              ))}
            {!categoryPhotosLoading && giftCategories.map((c) => (
              <Link
                key={c.id}
                to={`/products?category=${c.slug}`}
                className="group rounded-2xl bg-white border border-slate-200 hover:border-brand-500 overflow-hidden transition"
              >
                <div className="aspect-[4/3] bg-slate-50 overflow-hidden">
                  <ProductImage
                    src={imageByCategory.get(c.slug)}
                    alt=""
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  />
                </div>
                <div className="p-3">
                  <div className="font-bold text-sm sm:text-base text-slate-900">{c.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.product_count} sản phẩm</div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-8 sm:pb-12">
        <SectionTitle to="/products">Quà tặng nổi bật</SectionTitle>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
          {loading
            ? Array.from({ length: 8 }, (_, i) => <ProductCardSkeleton key={i} />)
            : featured.map((p) => <ProductCard key={p.id} product={p} />)}
        </div>
      </section>

      {testimonials.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-10 sm:pb-14">
          <SectionTitle>Khách hàng nói gì</SectionTitle>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {testimonials.slice(0, 6).map((t) => (
              <figure key={t.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col">
                <StarRating value={t.rating} size="w-4 h-4" />
                <blockquote className="mt-2 text-sm text-slate-700 line-clamp-4 break-words">{t.comment}</blockquote>
                <figcaption className="mt-auto pt-3 text-xs text-slate-500">
                  <strong className="text-slate-800">{t.customer_name}</strong> đã mua{' '}
                  <Link to={`/products/${t.product_id}`} className="text-brand-600 hover:underline">
                    {t.product_name}
                  </Link>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
