import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, BellRing, Gift, ShoppingBag, ZoomIn } from 'lucide-react';
import api, { formatVND } from '../api/client';
import Breadcrumb from '../components/Breadcrumb';
import Commitments from '../components/Commitments';
import Modal from '../components/Modal';
import ProductCard, { WishlistButton } from '../components/ProductCard';
import ProductImage from '../components/ProductImage';
import QuantityStepper from '../components/QuantityStepper';
import ReviewList from '../components/ReviewList';
import { StarRating } from '../components/StarRating';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { stockStatus } from '../utils/stock';

function readGallery(product) {
  let extra = [];
  try {
    const parsed = typeof product.gallery_images_json === 'string' ? JSON.parse(product.gallery_images_json) : product.gallery_images_json;
    if (Array.isArray(parsed)) extra = parsed;
  } catch (_) {
    extra = [];
  }
  return [...new Set([product.image_url, ...extra].filter(Boolean))];
}

function StockAlertForm({ product }) {
  const { user } = useAuth();
  const [email, setEmail] = useState(user?.email || '');
  const [status, setStatus] = useState({ busy: false, ok: '', error: '' });

  const submit = async (e) => {
    e.preventDefault();
    setStatus({ busy: true, ok: '', error: '' });
    try {
      const res = await api.post(`/products/${product.id}/stock-alert`, { email: email.trim() });
      setStatus({ busy: false, ok: res.data.message, error: '' });
    } catch (err) {
      setStatus({ busy: false, ok: '', error: err.response?.data?.message || 'Chưa đăng ký được. Vui lòng thử lại.' });
    }
  };

  return (
    <form onSubmit={submit} className="mt-5 p-4 rounded-xl border border-amber-200 bg-amber-50">
      <label htmlFor="stock-alert-email" className="font-semibold text-sm text-slate-900 flex items-center gap-2">
        <BellRing className="w-4 h-4 text-amber-600" aria-hidden="true" /> Báo tôi khi có hàng lại
      </label>
      {status.ok ? (
        <p role="status" className="mt-2 text-sm text-emerald-700 font-medium">{status.ok}</p>
      ) : (
        <div className="mt-2 flex gap-2">
          <input
            id="stock-alert-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email của bạn"
            className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-base sm:text-sm"
          />
          <button type="submit" disabled={status.busy} className="min-h-[44px] px-4 rounded-xl bg-slate-900 text-white text-sm font-semibold disabled:opacity-50 shrink-0">
            Đăng ký
          </button>
        </div>
      )}
      {status.error && <p role="alert" className="mt-2 text-xs text-red-600 font-medium">{status.error}</p>}
    </form>
  );
}

function ProductRow({ title, products }) {
  if (!products?.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold text-slate-900 mb-4">{title}</h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
        {products.map((p) => <ProductCard key={p.id} product={p} />)}
      </div>
    </section>
  );
}

export default function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addProduct } = useCart();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [qty, setQty] = useState(1);
  const [imageIndex, setImageIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setProduct(null);
    setQty(1);
    setImageIndex(0);
    api
      .get(`/products/${id}`)
      .then((r) => current && setProduct(r.data.data))
      .catch(() => {})
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [id]);

  if (loading) return <div className="max-w-5xl mx-auto p-8 text-center text-slate-500">Đang tải chi tiết sản phẩm...</div>;
  if (!product) {
    return (
      <div className="max-w-xl mx-auto p-10 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-bold text-slate-900">Không tìm thấy sản phẩm</h1>
        <p className="text-sm text-slate-500">Món này không tồn tại hoặc GiftCraft đã ngừng bán.</p>
        <Link to="/products" className="inline-flex items-center min-h-[44px] px-5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
          Xem quà tặng khác
        </Link>
      </div>
    );
  }

  const stock = stockStatus(product.stock);
  const gallery = readGallery(product);
  const reviewCount = Number(product.review_count || 0);
  const specs = [
    ['Kích thước', product.dimensions],
    ['Chất liệu', product.material],
    ['Màu sắc', product.color],
    ['Trọng lượng', Number(product.weight_g) > 0 ? `${Number(product.weight_g)}g` : ''],
    ['Chỗ trong hộp quà', product.item_type === 'gift' ? `${product.capacity_units} đơn vị` : ''],
    ['Sức chứa tối đa', product.item_type === 'box' ? `${product.max_capacity} đơn vị` : ''],
    ['Phong cách', product.hobbies],
    ['Dịp tặng phù hợp', product.occasions],
    ['Phù hợp tặng', product.recipients],
    ['Gợi ý hộp quà', product.box_suggestion],
  ].filter(([, value]) => value);

  const buyNow = async () => {
    if (await addProduct(product, qty, { silent: true })) {
      navigate('/cart', { state: { buyNow: `p-${product.id}` } });
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <Breadcrumb
        items={[
          { label: 'Trang chủ', to: '/' },
          { label: 'Quà tặng', to: '/products' },
          ...(product.category_slug ? [{ label: product.category_name, to: `/products?category=${product.category_slug}` }] : []),
        ]}
        current={product.name}
      />

      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 grid md:grid-cols-2 gap-6 sm:gap-8">
        <div className="min-w-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setZoomed(true)}
              aria-label="Phóng to ảnh sản phẩm"
              className="block w-full aspect-square rounded-xl overflow-hidden bg-slate-50 border border-slate-100 cursor-zoom-in"
            >
              <ProductImage src={gallery[imageIndex]} alt={product.name} loading="eager" className="w-full h-full object-cover" />
              <span className="absolute bottom-3 right-3 w-9 h-9 rounded-full bg-white/90 text-slate-700 inline-flex items-center justify-center shadow-sm">
                <ZoomIn className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>
            <WishlistButton product={product} className="absolute top-1 right-1" />
          </div>
          {gallery.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto no-scrollbar">
              {gallery.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  aria-label={`Xem ảnh ${i + 1}`}
                  aria-pressed={i === imageIndex}
                  onClick={() => setImageIndex(i)}
                  className={`w-16 h-16 rounded-lg overflow-hidden border-2 shrink-0 ${i === imageIndex ? 'border-brand-600' : 'border-transparent'}`}
                >
                  <ProductImage src={src} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col min-w-0">
          <span className="text-xs font-semibold text-brand-600">{product.category_name}</span>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 break-words">{product.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {reviewCount > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <StarRating value={product.avg_rating} count={reviewCount} size="w-4 h-4" />
                {Number(product.avg_rating).toLocaleString('vi-VN')} ({reviewCount} đánh giá)
              </span>
            ) : (
              <span>Chưa có đánh giá</span>
            )}
            {Number(product.sold_count) > 0 && <span>Đã bán {product.sold_count}</span>}
            <span className={`font-semibold ${stock.className}`}>{stock.label}</span>
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-brand-700 mt-3 tabular-nums">{formatVND(product.price)}</div>
          {product.description && <p className="text-sm text-slate-600 mt-3 leading-relaxed break-words">{product.description}</p>}

          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs sm:text-sm bg-slate-50 p-4 rounded-xl border border-slate-100">
            {specs.map(([name, value]) => (
              <React.Fragment key={name}>
                <dt className="font-semibold text-slate-700">{name}</dt>
                <dd className="text-slate-600 break-words min-w-0">{value}</dd>
              </React.Fragment>
            ))}
          </dl>

          {stock.available ? (
            <div className="mt-5 space-y-3">
              <div className="flex items-center gap-3 text-sm text-slate-600">
                Số lượng
                <QuantityStepper value={qty} max={Number(product.stock)} onChange={setQty} label={product.name} maxHint="Đã chọn hết số hàng còn lại" />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:gap-3 text-sm font-semibold">
                <button
                  type="button"
                  onClick={() => addProduct(product, qty)}
                  className="min-h-[48px] px-3 inline-flex items-center justify-center gap-2 rounded-xl border border-brand-600 text-brand-700 hover:bg-rose-50"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" /> Thêm vào giỏ
                </button>
                <button type="button" onClick={buyNow} className="min-h-[48px] px-3 rounded-xl bg-brand-600 text-white hover:bg-brand-700">
                  Mua ngay
                </button>
              </div>
              {product.item_type === 'gift' && (
                <Link
                  to={`/builder?add=${product.id}`}
                  className="w-full min-h-[48px] px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-rose-50 border border-rose-200 text-brand-700 font-semibold text-sm hover:bg-rose-100"
                >
                  <Gift className="w-4 h-4" aria-hidden="true" /> Phối món này vào hộp quà
                </Link>
              )}
            </div>
          ) : (
            <StockAlertForm key={product.id} product={product} />
          )}
        </div>
      </div>

      <div className="mt-4"><Commitments /></div>

      <ProductRow title="Thường được tặng cùng nhau" products={product.frequently_paired} />

      <section className="mt-8 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">Đánh giá từ khách đã mua ({product.reviews?.length || 0})</h2>
        <ReviewList reviews={product.reviews} emptyText="Chưa có đánh giá nào. Bạn mua món này rồi thì chia sẻ cảm nhận trong mục Đơn hàng nhé." />
      </section>

      <ProductRow title="Có thể bạn cũng thích" products={product.related_products} />

      {zoomed && (
        <Modal title={product.name} size="lg" onClose={() => setZoomed(false)}>
          <ProductImage src={gallery[imageIndex]} alt={product.name} loading="eager" className="w-full max-h-[72vh] object-contain" />
        </Modal>
      )}
    </div>
  );
}
