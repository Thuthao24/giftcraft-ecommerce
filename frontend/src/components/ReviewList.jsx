import React from 'react';
import { formatDateTimeVN } from '../utils/labels';
import ProductImage from './ProductImage';
import { StarRating } from './StarRating';

export default function ReviewList({ reviews = [], emptyText }) {
  if (!reviews.length) return <p className="text-sm text-slate-500">{emptyText}</p>;
  return (
    <div className="divide-y divide-slate-100">
      {reviews.map((r) => (
        <div key={r.id} className="py-4 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-semibold text-sm text-slate-900">{r.full_name}</span>
            <StarRating value={r.rating} size="w-4 h-4" />
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {formatDateTimeVN(r.created_at, { dateOnly: true })}
            {r.product_name ? ` · ${r.product_name}` : ''}
            {Number(r.packaging_rating) > 0 ? ` · Gói quà ${r.packaging_rating}/5` : ''}
          </div>
          {r.comment && <p className="text-sm text-slate-600 mt-1.5 break-words">{r.comment}</p>}
          {r.image_url && (
            <ProductImage src={r.image_url} alt="Ảnh khách hàng gửi" className="mt-2 w-24 h-24 rounded-lg object-cover border border-slate-200" />
          )}
          {r.admin_reply && (
            <div className="mt-2 ml-3 p-2.5 rounded-lg bg-rose-50 text-xs text-slate-700 break-words">
              <strong>Phản hồi từ GiftCraft:</strong> {r.admin_reply}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
