import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import api from '../../api/client';
import { minutesSince } from '../../utils/delivery';
import { photosOf } from '../../utils/media';
import PhotoPicker, { PhotoRow } from '../PhotoPicker';
import { StarInput, StarRating } from '../StarRating';

const EDIT_WINDOW_MINUTES = 7 * 24 * 60;
const inputClass = 'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-normal';

export function reviewableProducts(order) {
  const found = new Map();
  const add = (x) => x.product_id && !found.has(x.product_id) && found.set(x.product_id, { id: x.product_id, name: x.product_name });
  (order.items || []).forEach(add);
  (order.gift_boxes || []).forEach((b) => (b.items || []).forEach(add));
  (order.combos || []).forEach((c) => (c.items || []).forEach(add));
  return [...found.values()];
}

function ReviewForm({ orderId, product, review, onDone, onCancel }) {
  const [form, setForm] = useState({
    rating: Number(review?.rating) || 5,
    packaging_rating: Number(review?.packaging_rating) || 5,
    comment: review?.comment || '',
    image_urls: review ? photosOf(review.image_urls_json, review.image_url) : [],
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (review) await api.put(`/reviews/${review.id}`, form);
      else await api.post('/reviews', { ...form, order_id: orderId, product_id: product.id });
      await onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa gửi được đánh giá. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-2 space-y-3 text-xs font-semibold text-slate-600">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <div>Sản phẩm<StarInput label="Chất lượng sản phẩm" value={form.rating} onChange={(rating) => set({ rating })} /></div>
        <div>Đóng gói<StarInput label="Chất lượng đóng gói" value={form.packaging_rating} onChange={(packaging_rating) => set({ packaging_rating })} /></div>
      </div>
      <label className="block">
        Cảm nhận của bạn
        <textarea rows={2} maxLength={1000} value={form.comment} onChange={(e) => set({ comment: e.target.value })} className={inputClass} />
      </label>
      <PhotoPicker label="Ảnh thực tế (không bắt buộc, tối đa 3 ảnh)" value={form.image_urls} onChange={(image_urls) => set({ image_urls })} onBusyChange={setUploading} />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || uploading} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white disabled:opacity-50">
          {busy ? 'Đang gửi...' : review ? 'Lưu đánh giá' : 'Gửi đánh giá'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-slate-700">Bỏ qua</button>
      </div>
    </form>
  );
}

export default function ReviewSection({ order, onChanged }) {
  const [openId, setOpenId] = useState(null);
  return (
    <section>
      <h3 className="font-bold text-sm text-slate-900">Đánh giá sản phẩm</h3>
      <ul className="divide-y divide-slate-100">
        {reviewableProducts(order).map((p) => {
          const review = (order.reviews || []).find((r) => Number(r.product_id) === Number(p.id));
          const canEdit = review && !Number(review.edit_count) && minutesSince(review.created_at) < EDIT_WINDOW_MINUTES;
          return (
            <li key={p.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 text-sm text-slate-900 break-words">{p.name}</div>
                {review ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Đã đánh giá <StarRating value={review.rating} />
                  </span>
                ) : openId !== p.id && (
                  <button type="button" onClick={() => setOpenId(p.id)} className="min-h-[44px] px-4 rounded-xl border border-brand-600 text-brand-700 text-xs font-semibold">
                    Viết đánh giá
                  </button>
                )}
              </div>
              {review && openId !== p.id && (
                <div className="mt-1 text-xs text-slate-600 space-y-1">
                  {review.comment && <p className="break-words">{review.comment}</p>}
                  <PhotoRow photos={photosOf(review.image_urls_json, review.image_url)} alt="Ảnh bạn gửi" />
                  {review.admin_reply && <p className="p-2 rounded-lg bg-slate-50 break-words"><strong>GiftCraft trả lời:</strong> {review.admin_reply}</p>}
                  {canEdit && (
                    <button type="button" onClick={() => setOpenId(p.id)} className="min-h-[40px] font-semibold text-brand-700 hover:underline">
                      Sửa đánh giá (1 lần, trong 7 ngày)
                    </button>
                  )}
                </div>
              )}
              {openId === p.id && (
                <ReviewForm
                  orderId={order.id}
                  product={p}
                  review={review}
                  onCancel={() => setOpenId(null)}
                  onDone={async () => {
                    await onChanged('Cảm ơn bạn, đánh giá đã được lưu.');
                    setOpenId(null);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
