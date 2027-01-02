import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import STORE_CONTACT from '../../config/storeContact';
import { formatDateTimeVN, getOrderStatusMeta, getReturnStatusMeta, RESOLUTION_LABEL } from '../../utils/labels';
import { photosOf } from '../../utils/media';
import { minutesSince } from '../../utils/delivery';
import { BankEditor, bankError, BankFields, EMPTY_BANK } from '../BankFields';
import PhotoPicker, { PhotoRow } from '../PhotoPicker';
import QuantityStepper from '../QuantityStepper';

const RETURN_WINDOW_HOURS = 48;
const MAX_REQUESTS = 2;
// FIX-37: what the customer wants the shop to do; a complaint needs no goods or money back
const WISHES = [
  { value: 'RESEND', label: 'Gửi bù món lỗi', hint: 'Nhận lại đúng món đó, không trả thêm tiền.' },
  { value: 'EXCHANGE', label: 'Đổi món khác', hint: 'Shop liên hệ để bạn chọn món thay thế.' },
  { value: 'REFUND', label: 'Hoàn tiền', hint: 'Nhận lại tiền của món lỗi.' },
  { value: 'COMPLAINT', label: 'Chỉ góp ý', hint: 'Phản ánh về thái độ, giao hàng, đóng gói.' },
];
const TYPE_LABEL = { RETURN: 'Đổi trả hàng', REFUND: 'Hoàn tiền', COMPLAINT: 'Khiếu nại dịch vụ' };
const STEP_OF = { PENDING: 1, APPROVED: 2, REFUNDED: 3, REPLACED: 3 };
const inputClass = 'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-normal';
const labelClass = 'block text-xs font-semibold text-slate-600';

// Every product in the order with the total quantity bought (boxes, cards and wraps included)
function orderedProducts(order) {
  const found = new Map();
  const add = (id, name, quantity) => {
    if (!id) return;
    const row = found.get(Number(id)) || { id: Number(id), name, max: 0 };
    row.max += Number(quantity);
    found.set(row.id, row);
  };
  (order.items || []).forEach((i) => add(i.product_id, i.product_name, i.quantity));
  (order.combos || []).forEach((c) => {
    (c.items || []).forEach((i) => add(i.product_id, i.product_name, i.quantity * c.quantity));
    (c.upgrades || []).forEach((u) => add(u.product_id, u.product_name, u.quantity));
    add(c.card_product_id, c.card_name, c.quantity);
  });
  (order.gift_boxes || []).forEach((b) => {
    add(b.box_product_id, b.box_name, b.quantity);
    add(b.card_product_id, b.card_name || 'Thiệp', b.quantity);
    add(b.wrap_product_id, b.wrap_name || 'Kiểu gói', b.quantity);
    (b.items || []).forEach((i) => add(i.product_id, i.product_name, i.quantity * b.quantity));
  });
  return [...found.values()];
}

function RequestProgress({ request, replacements, onChanged }) {
  const meta = getReturnStatusMeta(request.status);
  const step = STEP_OF[request.status];
  const resolution = request.status === 'REPLACED' && !request.resolution ? 'RESEND' : request.resolution || request.desired_resolution;
  const sendsGoods = resolution === 'RESEND' || resolution === 'EXCHANGE';
  const steps = ['Đã gửi', 'Shop kiểm tra', 'Đã duyệt', sendsGoods ? 'Đã tạo đơn bù' : 'Đã hoàn tiền'];
  const replacement = replacements.find((o) => Number(o.id) === Number(request.replacement_order_id));
  const open = request.status === 'PENDING' || request.status === 'APPROVED';
  return (
    <div className="p-3 rounded-xl border border-slate-200 text-xs space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-semibold text-slate-900">
          {request.request_type !== 'COMPLAINT' && RESOLUTION_LABEL[request.desired_resolution] || TYPE_LABEL[request.request_type]} · gửi {formatDateTimeVN(request.created_at)}
        </span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${meta.badge}`}>{meta.label}</span>
      </div>
      {step !== undefined && (
        <ol className="grid grid-cols-4 gap-1 text-center">
          {steps.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined} className={i <= step ? 'text-brand-700 font-semibold' : 'text-slate-500'}>
              <div className={`h-1.5 rounded-full mb-1 ${i <= step ? 'bg-brand-600' : 'bg-slate-200'}`} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ol>
      )}
      <p className="text-slate-600 break-words">{request.reason}</p>
      <PhotoRow photos={photosOf(request.evidence_urls_json, request.evidence_url)} alt="Ảnh bạn gửi" />
      {request.status === 'APPROVED' && RESOLUTION_LABEL[request.resolution] && (
        <p className="font-semibold text-slate-900">GiftCraft sẽ xử lý bằng cách: {RESOLUTION_LABEL[request.resolution].toLowerCase()}.</p>
      )}
      {request.admin_note && <p className="p-2 rounded-lg bg-slate-50 break-words"><strong>GiftCraft phản hồi:</strong> {request.admin_note}</p>}
      {request.status === 'REPLACED' && replacement && (
        <p className="text-emerald-700 font-semibold">
          Món mới nằm trong đơn{' '}
          <Link to={`/orders?orderId=${replacement.id}`} className="underline">{replacement.order_code}</Link> ({getOrderStatusMeta(replacement.status).label.toLowerCase()}), bạn không phải trả tiền.
        </p>
      )}
      {request.status === 'REFUNDED' && (
        <p className="text-emerald-700 font-semibold">
          Đã hoàn {formatVND(request.refund_amount)}{request.refund_reference ? `, mã giao dịch ${request.refund_reference}` : ''}
        </p>
      )}
      {open && !sendsGoods && (request.bank_account || resolution === 'REFUND') && (
        <BankEditor
          saved={{ bank_name: request.bank_name || '', bank_account: request.bank_account || '', bank_holder: request.bank_holder || '' }}
          onSave={async (bank) => {
            await api.put(`/returns/${request.id}/bank`, bank);
            await onChanged('Đã lưu tài khoản nhận tiền hoàn.');
          }}
        />
      )}
    </div>
  );
}

function ReturnForm({ order, onDone, onCancel }) {
  const isReplacement = Boolean(order.original_order);
  const wishes = WISHES.filter((w) => !(isReplacement && w.value === 'REFUND')); // a 0đ parcel has no money to give back
  const [wish, setWish] = useState('RESEND');
  const [reason, setReason] = useState('');
  const [photos, setPhotos] = useState([]);
  const [bank, setBank] = useState(EMPTY_BANK);
  const [faulty, setFaulty] = useState({});
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isComplaint = wish === 'COMPLAINT';
  // FIX-54: even a complaint may end with money back, so the account is asked for but optional there
  const asksBank = !isReplacement && (wish === 'REFUND' || isComplaint);

  const submit = async (e) => {
    e.preventDefault();
    const items = Object.entries(faulty).map(([id, quantity]) => ({ product_id: Number(id), quantity }));
    const problem =
      (!isComplaint && !items.length && 'Chọn ít nhất một món bị lỗi.') ||
      (reason.trim().length < 5 && 'Mô tả lỗi ít nhất 5 ký tự.') ||
      (asksBank && bankError(bank, { required: !isComplaint }));
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/returns', {
        order_id: order.id,
        request_type: isComplaint ? 'COMPLAINT' : wish === 'REFUND' ? 'REFUND' : 'RETURN',
        desired_resolution: isComplaint ? '' : wish,
        reason,
        faulty_items: items,
        evidence_urls: photos,
        ...(asksBank ? bank : {}),
      });
      await onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
      <fieldset>
        <legend className={labelClass}>Bạn muốn GiftCraft xử lý thế nào? *</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {wishes.map((w) => (
            <button
              key={w.value}
              type="button"
              aria-pressed={wish === w.value}
              onClick={() => setWish(w.value)}
              className={`min-h-[44px] p-2.5 rounded-xl border text-left text-xs ${
                wish === w.value ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              <span className="block font-semibold">{w.label}</span>
              <span className="block mt-0.5 text-slate-600">{w.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={labelClass}>Món bị lỗi {isComplaint ? '(nếu có)' : '*'}</legend>
        <ul className="mt-1 divide-y divide-slate-200">
          {orderedProducts(order).map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 min-h-[48px]">
              <label className="flex items-center gap-2.5 min-w-0 min-h-[44px] text-sm text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(faulty[p.id])}
                  onChange={(e) =>
                    setFaulty((prev) => {
                      const { [p.id]: _removed, ...rest } = prev;
                      return e.target.checked ? { ...rest, [p.id]: 1 } : rest;
                    })
                  }
                  className="w-5 h-5 accent-brand-600 shrink-0"
                />
                <span className="min-w-0 break-words">{p.name}</span>
              </label>
              {faulty[p.id] && p.max > 1 && (
                <QuantityStepper value={faulty[p.id]} max={p.max} label={p.name} onChange={(q) => setFaulty((prev) => ({ ...prev, [p.id]: q }))} />
              )}
            </li>
          ))}
        </ul>
      </fieldset>

      <label className={labelClass}>
        Mô tả lỗi *
        <textarea rows={2} maxLength={1000} value={reason} placeholder="Ly bị nứt, sai lời chúc trên thiệp, thiếu món..." onChange={(e) => setReason(e.target.value)} className={inputClass} />
      </label>
      <PhotoPicker label="Ảnh món bị lỗi (chụp hoặc chọn, tối đa 3 ảnh)" value={photos} onChange={setPhotos} onBusyChange={setUploading} />

      {asksBank && (
        <BankFields
          value={bank}
          onChange={setBank}
          required={!isComplaint}
          legend={isComplaint ? 'Tài khoản nhận tiền, phòng khi shop cần hoàn tiền (không bắt buộc)' : 'Tài khoản nhận tiền hoàn'}
        />
      )}

      {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      <div className="flex gap-2 text-xs font-semibold">
        <button type="submit" disabled={busy || uploading} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white disabled:opacity-50">{busy ? 'Đang gửi...' : 'Gửi yêu cầu'}</button>
        <button type="button" onClick={onCancel} className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white text-slate-700">Bỏ qua</button>
      </div>
    </form>
  );
}

export default function ReturnSection({ order, onChanged }) {
  const [open, setOpen] = useState(false);
  const requests = order.return_requests || [];
  const completedAt = order.completed_at || order.updated_at || order.created_at;
  const hoursLeft = Math.floor(RETURN_WINDOW_HOURS - minutesSince(completedAt) / 60);
  const canSend = order.status === 'COMPLETED' && hoursLeft >= 0 && requests.length < MAX_REQUESTS && !requests.some((r) => ['REFUNDED', 'REPLACED'].includes(r.status));
  if (order.status !== 'COMPLETED' && !requests.length) return null;

  return (
    <section className="space-y-3">
      <h3 className="font-bold text-sm text-slate-900">Đổi trả và khiếu nại</h3>
      {requests.map((r) => (
        <RequestProgress key={r.id} request={r} replacements={order.replacement_orders || []} onChanged={onChanged} />
      ))}
      {open && canSend ? (
        <ReturnForm
          order={order}
          onCancel={() => setOpen(false)}
          onDone={async () => {
            await onChanged('Đã gửi yêu cầu. GiftCraft sẽ kiểm tra và phản hồi tại đây.');
            setOpen(false);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {canSend && (
            <button type="button" onClick={() => setOpen(true)} className="min-h-[44px] px-4 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50">
              {requests.length ? 'Gửi lại yêu cầu (lần cuối)' : 'Hàng có vấn đề?'}
            </button>
          )}
          <a
            href={STORE_CONTACT.zaloUrl}
            target="_blank"
            rel="noreferrer"
            className="min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
          >
            <MessageCircle className="w-4 h-4" aria-hidden="true" /> Nhắn Zalo, báo mã {order.order_code}
          </a>
          <span className="text-slate-600">
            {canSend
              ? `Còn khoảng ${Math.max(1, hoursLeft)} giờ để gửi yêu cầu.`
              : order.status === 'COMPLETED' && hoursLeft < 0
                ? 'Đã quá 48 giờ kể từ khi nhận hàng.'
                : ''}
          </span>
        </div>
      )}
    </section>
  );
}
