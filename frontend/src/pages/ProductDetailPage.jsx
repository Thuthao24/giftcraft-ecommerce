import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Star, ShoppingBag, ArrowLeft, AlertCircle, Gift, Plus, Minus } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';

export default function ProductDetailPage() {
  const { id } = useParams();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState('');
  const { addProduct } = useCart();

  useEffect(() => {
    setLoading(true);
    setNotFound(false);
    setProduct(null);
    setQty(1);
    setMsg('');
    api
      .get(`/products/${id}`)
      .then((r) => setProduct(r.data.data))
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="max-w-5xl mx-auto p-8 text-center text-slate-500">Đang tải chi tiết sản phẩm...</div>;
  if (notFound || !product) {
    return (
      <div className="max-w-xl mx-auto p-10 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">Không tìm thấy sản phẩm</h1>
        <p className="text-sm text-slate-500">Sản phẩm này không tồn tại hoặc đã ngừng kinh doanh tại GiftCraft.</p>
        <Link to="/products" className="inline-block px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
          Quay lại danh sách sản phẩm
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <Link to="/products" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600 mb-5">
        <ArrowLeft className="w-4 h-4" /> Quay lại danh sách
      </Link>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 grid md:grid-cols-2 gap-6 sm:gap-8">
        <div className="aspect-square rounded-xl overflow-hidden bg-slate-50 border border-slate-100">
          <ProductImage
            src={product.image_url}
            alt={product.name}
            loading="eager"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="text-xs font-semibold text-brand-600 uppercase">
            {product.category_name} · {product.sku}
          </span>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1">{product.name}</h1>
          <div className="text-2xl sm:text-3xl font-extrabold text-brand-700 mt-3">{formatVND(product.price)}</div>
          <p className="text-sm text-slate-600 mt-3 sm:mt-4 leading-relaxed">{product.description}</p>

          <div className="mt-4 space-y-1.5 text-xs sm:text-sm text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100">
            <div><strong>Tồn kho hiện tại:</strong> {product.stock} sản phẩm</div>
            {product.dimensions && <div><strong>Kích thước:</strong> {product.dimensions}</div>}
            {product.material && <div><strong>Chất liệu:</strong> {product.material}</div>}
            {product.color && <div><strong>Màu sắc:</strong> {product.color}</div>}
            {Number(product.weight_g) > 0 && <div><strong>Trọng lượng:</strong> {product.weight_g}g</div>}
            {product.item_type === 'gift' && (
              <div><strong>Chiếm sức chứa hộp quà:</strong> {product.capacity_units} đơn vị</div>
            )}
            {product.item_type === 'box' && (
              <div><strong>Sức chứa tối đa:</strong> {product.max_capacity} đơn vị</div>
            )}
            {product.hobbies && <div><strong>Phong cách:</strong> {product.hobbies}</div>}
            {product.occasions && <div><strong>Dịp tặng phù hợp:</strong> {product.occasions}</div>}
            {product.recipients && <div><strong>Đối tượng nhận:</strong> {product.recipients}</div>}
            {product.box_suggestion && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 text-brand-700">
                <strong>Gợi ý hộp quà:</strong> {product.box_suggestion}
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center border border-slate-300 rounded-xl bg-white overflow-hidden">
              <button
                type="button"
                aria-label="Giảm số lượng"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="px-3 py-2.5 hover:bg-slate-100 text-slate-700"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-10 text-center font-bold text-sm">{qty}</span>
              <button
                type="button"
                aria-label="Tăng số lượng"
                onClick={() => setQty((q) => Math.min(Math.max(1, Number(product.stock)), q + 1))}
                className="px-3 py-2.5 hover:bg-slate-100 text-slate-700"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              disabled={product.stock < 1}
              onClick={() => {
                const ok = addProduct(product, qty);
                if (ok) setMsg('Đã thêm sản phẩm vào giỏ hàng!');
              }}
              className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:bg-slate-300 transition"
            >
              <ShoppingBag className="w-4 h-4" /> {product.stock < 1 ? 'Hết hàng' : 'Thêm vào giỏ hàng'}
            </button>
          </div>

          {product.item_type === 'gift' && product.stock > 0 && (
            <Link
              to={`/builder?add=${product.id}`}
              className="mt-3 w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-rose-50 border border-rose-200 text-brand-700 font-semibold text-sm hover:bg-rose-100 transition"
            >
              <Gift className="w-4 h-4" /> Chọn sản phẩm này vào Hộp Quà tự thiết kế
            </Link>
          )}
          {msg && <p className="text-sm text-emerald-600 font-medium mt-2">{msg}</p>}
        </div>
      </div>

      {/* Verified Reviews (UC06) */}
      <div className="mt-8 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">
          Đánh giá từ khách hàng đã mua ({product.reviews?.length || 0})
        </h2>
        {!product.reviews?.length ? (
          <p className="text-sm text-slate-500">Chưa có đánh giá nào cho sản phẩm này.</p>
        ) : (
          <div className="space-y-4">
            {product.reviews.map((r) => (
              <div key={r.id} className="border-b border-slate-100 pb-4 last:border-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900">{r.full_name}</span>
                  <div className="flex items-center text-amber-500 shrink-0">
                    {Array.from({ length: r.rating }).map((_, idx) => (
                      <Star key={idx} className="w-4 h-4 fill-current" />
                    ))}
                  </div>
                </div>
                <p className="text-sm text-slate-600 mt-1">{r.comment}</p>
                {r.admin_reply && (
                  <div className="mt-2 ml-3 sm:ml-4 p-2.5 rounded-lg bg-rose-50 text-xs text-slate-700">
                    <strong>Phản hồi từ GiftCraft:</strong> {r.admin_reply}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
