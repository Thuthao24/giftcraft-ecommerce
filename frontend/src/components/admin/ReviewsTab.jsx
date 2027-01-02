import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import api from '../../api/client';
import { formatDateTimeVN } from '../../utils/labels';
import { photosOf } from '../../utils/media';
import Modal from '../Modal';
import { PhotoRow } from '../PhotoPicker';
import { StarRating } from '../StarRating';
import { Button, Empty, Field, Pager, fieldClass } from './ui';
import { useAdminList } from './useAdminList';

function ReviewRow({ review: r, isAdmin, runAction, onOpenOrder, onRemove }) {
  const [draft, setDraft] = useState(r.admin_reply || '');
  const visible = r.status === 'VISIBLE';
  return (
    <li className="p-4 space-y-2.5 text-xs">
      <div className="flex flex-wrap justify-between items-start gap-2">
        <div className="min-w-0 flex-1 basis-60 text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <StarRating value={r.rating} /> <strong className="text-sm text-slate-900">{r.product_name}</strong>
            {!visible && <span className="px-2 py-0.5 rounded-full bg-slate-100 font-semibold">Đã ẩn</span>}
          </div>
          <div className="mt-0.5">
            {r.full_name}, {formatDateTimeVN(r.created_at)}, đơn{' '}
            <button type="button" onClick={() => onOpenOrder(r.order_id)} className="font-semibold text-brand-700 hover:underline">{r.order_code}</button>
            {Number(r.packaging_rating) > 0 && `, đóng gói ${r.packaging_rating}/5`}
            {Number(r.edit_count) > 0 && ', khách đã sửa'}
          </div>
          <p className="mt-1 text-sm text-slate-900 break-words">{r.comment || 'Khách không để lại nhận xét.'}</p>
          <PhotoRow photos={photosOf(r.image_urls_json, r.image_url)} />
        </div>
        <div className="flex gap-2">
          <Button onClick={() => runAction(() => api.patch(`/reviews/admin/${r.id}`, { status: visible ? 'HIDDEN' : 'VISIBLE' }), visible ? 'Đã ẩn đánh giá.' : 'Đã hiện lại đánh giá.')}>{visible ? 'Ẩn' : 'Hiện'}</Button>
          {isAdmin && <Button kind="danger" aria-label="Xóa đánh giá" onClick={onRemove}><Trash2 className="w-4 h-4" aria-hidden="true" /></Button>}
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runAction(() => api.patch(`/reviews/admin/${r.id}`, { admin_reply: draft.trim() }), 'Đã gửi trả lời.');
        }}
        className="flex items-end gap-2"
      >
        <Field label="Trả lời của shop" className="flex-1 min-w-0" maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Button kind="primary" type="submit" disabled={!draft.trim() || draft.trim() === (r.admin_reply || '')}>{r.admin_reply ? 'Sửa' : 'Gửi'}</Button>
      </form>
    </li>
  );
}

export default function ReviewsTab({ initialLowRating, includeSimulated, simToggle, isAdmin, reloadKey, runAction, onError, onOpenOrder }) {
  const [rating, setRating] = useState('');
  const [unreplied, setUnreplied] = useState(initialLowRating);
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState(null);

  // Opened from a low-rating alert: show what still needs an answer
  useEffect(() => {
    if (initialLowRating) {
      setUnreplied(true);
      setRating('low');
      setPage(1);
    }
  }, [initialLowRating]);

  const params = { page, limit: 20, include_simulated: includeSimulated ? 1 : 0 };
  if (rating === 'low') params.max_rating = 3;
  else if (rating) params.rating = rating;
  if (unreplied) params.unreplied = 1;
  const { rows, pagination } = useAdminList('/reviews/admin', params, reloadKey, onError);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Lọc theo số sao" value={rating} onChange={(e) => { setRating(e.target.value); setPage(1); }} className={`${fieldClass} !mt-0 !w-auto`}>
          <option value="">Mọi số sao</option>
          <option value="low">3 sao trở xuống</option>
          {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} sao</option>)}
        </select>
        <label className="min-h-[44px] px-3 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={unreplied} onChange={(e) => { setUnreplied(e.target.checked); setPage(1); }} className="w-4 h-4 accent-brand-600" /> Chưa trả lời
        </label>
        {simToggle}
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {!rows && <li><Empty>Đang tải đánh giá...</Empty></li>}
        {rows?.length === 0 && <li><Empty>Không có đánh giá nào khớp.</Empty></li>}
        {(rows || []).map((r) => (
          <ReviewRow key={r.id} review={r} isAdmin={isAdmin} runAction={runAction} onOpenOrder={onOpenOrder} onRemove={() => setRemoving(r)} />
        ))}
      </ul>
      <Pager pagination={pagination} onPage={setPage} />
      {removing && (
        <Modal
          title="Xóa đánh giá này?"
          size="sm"
          onClose={() => setRemoving(null)}
          footer={<><Button onClick={() => setRemoving(null)}>Giữ lại</Button><Button kind="danger" onClick={() => { runAction(() => api.delete(`/reviews/admin/${removing.id}`), 'Đã xóa đánh giá.'); setRemoving(null); }}>Xóa đánh giá</Button></>}
        >
          Đánh giá của {removing.full_name} về {removing.product_name} sẽ bị xóa hẳn. Muốn gỡ khỏi cửa hàng mà vẫn giữ lại, hãy dùng nút Ẩn.
        </Modal>
      )}
    </div>
  );
}
