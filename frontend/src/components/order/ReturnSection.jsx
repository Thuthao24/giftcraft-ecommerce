import React, { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import STORE_CONTACT from '../../config/storeContact';
import { formatDateTimeVN, getReturnStatusMeta } from '../../utils/labels';
import { minutesSince } from '../../utils/delivery';
import QuantityStepper from '../QuantityStepper';

const RETURN_WINDOW_HOURS = 48;
const MAX_REQUESTS = 2;
const TYPES = [
  { value: 'RETURN', label: 'Đổi trả hàng' },
  { value: 'REFUND', label: 'Hoàn tiền' },
  { value: 'COMPLAINT', label: 'Khiếu nại dịch vụ' },
];
const STEPS = ['Đã gửi', 'Shop kiểm tra', 'Đã duyệt', 'Đã hoàn tiền'];
const STEP_OF = { PENDING: 1, APPROVED: 2, REFUNDED: 3 };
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
  (order.combos || []).forEach((c) => (c.items || []).forEach((i) => add(i.product_id, i.product_name, i.quantity * c.quantity)));
  (order.gift_boxes || []).forEach((b) => {
    add(b.box_product_id, b.box_name, b.quantity);
    add(b.card_product_id, b.card_name || 'Thiệp', b.quantity);
    add(b.wrap_product_id, b.wrap_name || 'Kiểu gói', b.quantity);
    (b.items || []).forEach((i) => add(i.product_id, i.product_name, i.quantity * b.quantity));
  });
  return [...found.values()];
}

function RequestProgress({ request }) {
  const meta = getReturnStatusMeta(request.status);
  const step = STEP_OF[request.status];
  return (
    <div className="p-3 rounded-xl border border-slate-200 text-xs space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-semibold text-slate-900">
          {TYPES.find((t) => t.value === request.request_type)?.label} · gửi {formatDateTimeVN(request.created_at)}
        </span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${meta.badge}`}>{meta.label}</span>
      </div>
      {step !== undefined && (
        <ol className="grid grid-cols-4 gap-1 text-center">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined} className={i <= step ? 'text-brand-700 font-semibold' : 'text-slate-500'}>
              <div className={`h-1.5 rounded-full mb-1 ${i <= step ? 'bg-brand-600' : 'bg-slate-200'}`} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ol>
      )}
      <p className="text-slate-600 break-words">{request.reason}</p>
      {request.admin_note && <p className="p-2 rounded-lg bg-slate-50 break-words"><strong>GiftCraft phản hồi:</strong> {request.admin_note}</p>}
      {request.status === 'REFUNDED' && (
        <p className="text-emerald-700 font-semibold">
          Đã hoàn {formatVND(request.refund_amount)}{request.refund_reference ? `, mã giao dịch ${request.refund_reference}` : ''}
        </p>
      )}
    </div>
  );
}

function ReturnForm({ order, onDone, onCancel }) {
  const [form, setForm] = useState({ request_type: 'RETURN', reason: '', evidence_url: '', bank_name: '', bank_account: '', bank_holder: '' });
  const [faulty, setFaulty] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  // COD money was paid in cash, so the shop needs an account to send it back to
  const needsBank = order.payment_method === 'COD' && form.request_type !== 'COMPLAINT';

  const submit = async (e) => {
    e.preventDefault();
    const items = Object.entries(faulty).map(([id, quantity]) => ({ product_id: Number(id), quantity }));
    const problem =
      (form.request_type !== 'COMPLAINT' && !items.length && 'Chọn ít nhất một món bị lỗi.') ||
      (form.reason.trim().length < 5 && 'Mô tả lỗi ít nhất 5 ký tự.') ||
      (needsBank && !(form.bank_name.trim() && form.bank_holder.trim()) && 'Nhập tên ngân hàng và chủ tài khoản để nhận tiền hoàn.') ||
      (needsBank && !/^\d{6,20}$/.test(form.bank_account.replace(/[\s.-]/g, '')) && 'Số tài khoản gồm 6–20 chữ số.');
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    const bank = needsBank ? {} : { bank_name: '', bank_account: '', bank_holder: '' };
    try {
      await api.post('/returns', { ...form, ...bank, order_id: order.id, faulty_items: items });
      await onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
      <fieldset>
        <legend className={labelClass}>Bạn cần *</legend>
        <div className="mt-1 grid sm:grid-cols-3 gap-2">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              aria-pressed={form.request_type === t.value}
              onClick={() => set({ request_type: t.value })}
              className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold ${
                form.request_type === t.value ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={labelClass}>Món bị lỗi {form.request_type === 'COMPLAINT' ? '(nếu có)' : '*'}</legend>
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
        <textarea rows={2} maxLength={1000} value={form.reason} placeholder="Ly bị nứt, sai lời chúc trên thiệp, thiếu món..." onChange={(e) => set({ reason: e.target.value })} className={inputClass} />
      </label>
      <label className={labelClass}>
        Link ảnh hoặc video (Google Drive, Facebook...)
        <input type="url" value={form.evidence_url} placeholder="https://..." onChange={(e) => set({ evidence_url: e.target.value })} className={inputClass} />
      </label>

      {needsBank && (
        <fieldset className="grid sm:grid-cols-3 gap-3">
          <legend className="text-xs text-slate-600 mb-2">Đơn này trả tiền mặt khi nhận, nên shop cần tài khoản để chuyển tiền hoàn.</legend>
          {[['bank_name', 'Ngân hàng *'], ['bank_account', 'Số tài khoản *'], ['bank_holder', 'Chủ tài khoản *']].map(([key, label]) => (
            <label key={key} className={labelClass}>
              {label}
              <input value={form[key]} maxLength={120} inputMode={key === 'bank_account' ? 'numeric' : undefined} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} />
            </label>
          ))}
        </fieldset>
      )}

      {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      <div className="flex gap-2 text-xs font-semibold">
        <button type="submit" disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white disabled:opacity-50">{busy ? 'Đang gửi...' : 'Gửi yêu cầu'}</button>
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
  const canSend = order.status === 'COMPLETED' && hoursLeft >= 0 && requests.length < MAX_REQUESTS;
  if (order.status !== 'COMPLETED' && !requests.length) return null;

  return (
    <section className="space-y-3">
      <h3 className="font-bold text-sm text-slate-900">Đổi trả và khiếu nại</h3>
      {requests.map((r) => <RequestProgress key={r.id} request={r} />)}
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
