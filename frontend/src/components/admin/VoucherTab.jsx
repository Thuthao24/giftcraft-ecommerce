import React, { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import api from '../../api/client';
import { formatDateTimeVN, getVoucherStatusMeta } from '../../utils/labels';
import Modal from '../Modal';
import { describeVoucher } from '../VoucherStrip';
import { Button, Empty, Field, fieldClass } from './ui';
import { useAdminList } from './useAdminList';

const toDate = (value) => {
  const raw = String(value || '');
  return new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw);
};
// Value for <input type="datetime-local">, in this computer's time zone
const toLocalInput = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function emptyVoucher() {
  const now = new Date();
  return {
    code: '', description: '', distribution_type: 'CLAIMABLE', discount_type: 'percent', discount_value: 10, max_discount: 50000,
    min_order_value: 200000, usage_limit: 100, per_user_limit: 1, start_at: toLocalInput(now), end_at: toLocalInput(new Date(now.getTime() + 7 * 86400000)),
  };
}

function VoucherDialog({ voucher, onSave, onClose }) {
  const isNew = !voucher.id;
  const [form, setForm] = useState(() =>
    isNew ? emptyVoucher() : { ...voucher, max_discount: voucher.max_discount ?? '', start_at: toLocalInput(toDate(voucher.start_at)), end_at: toLocalInput(toDate(voucher.end_at)) }
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));
  const valueLocked = Number(voucher.used_count) > 0;
  const percent = form.discount_type === 'percent';

  const submit = async (e) => {
    e.preventDefault();
    if (new Date(form.end_at) <= new Date(form.start_at)) {
      setError('Thời gian kết thúc phải sau thời gian bắt đầu.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({
        ...(isNew ? { code: form.code.trim().toUpperCase(), distribution_type: form.distribution_type } : {}),
        description: form.description.trim(),
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value),
        max_discount: percent && form.max_discount !== '' ? Number(form.max_discount) : null,
        min_order_value: Number(form.min_order_value),
        usage_limit: Number(form.usage_limit),
        per_user_limit: Number(form.per_user_limit),
        start_at: new Date(form.start_at).toISOString(),
        end_at: new Date(form.end_at).toISOString(),
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được mã. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'Tạo mã khuyến mãi' : `Sửa mã ${voucher.code}`}
      onClose={onClose}
      busy={busy}
      footer={<Button kind="primary" type="submit" form="voucher-form" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu mã'}</Button>}
    >
      <form id="voucher-form" onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        {isNew && <Field label="Mã *" required maxLength={40} value={form.code} onChange={set('code')} placeholder="QUATET50" />}
        {isNew && (
          <Field label="Cách phát hành">
            <select value={form.distribution_type} onChange={set('distribution_type')} className={fieldClass}>
              <option value="CLAIMABLE">Công khai, khách tự lưu</option>
              <option value="MANUAL_CODE">Mã riêng, khách tự nhập</option>
            </select>
          </Field>
        )}
        <Field label="Mô tả *" className="sm:col-span-2" required maxLength={255} value={form.description} onChange={set('description')} />
        <Field label="Kiểu giảm">
          <select value={form.discount_type} disabled={valueLocked} onChange={set('discount_type')} className={fieldClass}>
            <option value="percent">Theo phần trăm</option>
            <option value="fixed">Số tiền cố định</option>
          </select>
        </Field>
        <Field label={percent ? 'Giảm (%) *' : 'Giảm (đ) *'} required type="number" min={1} max={percent ? 100 : undefined} disabled={valueLocked} value={form.discount_value} onChange={set('discount_value')} />
        {valueLocked && <p className="sm:col-span-2 text-xs text-amber-800">Mã đã có {voucher.used_count} lượt dùng nên không đổi được kiểu giảm và mức giảm.</p>}
        {percent && <Field label="Giảm tối đa (đ), để trống nếu không giới hạn" className="sm:col-span-2" type="number" min={1} value={form.max_discount} onChange={set('max_discount')} />}
        <Field label="Đơn tối thiểu (đ) *" required type="number" min={0} value={form.min_order_value} onChange={set('min_order_value')} />
        <Field label="Tổng số lượt *" required type="number" min={Math.max(1, Number(voucher.used_count || 0))} value={form.usage_limit} onChange={set('usage_limit')} />
        <Field label="Số lượt mỗi khách *" required type="number" min={1} value={form.per_user_limit} onChange={set('per_user_limit')} />
        <span className="hidden sm:block" />
        <Field label="Bắt đầu *" required type="datetime-local" value={form.start_at} onChange={set('start_at')} />
        <Field label="Kết thúc *" required type="datetime-local" value={form.end_at} onChange={set('end_at')} />
        {error && <p role="alert" className="sm:col-span-2 text-xs font-semibold text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

export default function VoucherTab({ reloadKey, runAction, onError }) {
  const { rows } = useAdminList('/vouchers/admin', {}, reloadKey, onError);
  const [editing, setEditing] = useState(null);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button kind="primary" onClick={() => setEditing({})}><Plus className="w-4 h-4" aria-hidden="true" /> Tạo mã</Button>
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {rows?.length === 0 && <li><Empty>Chưa có mã khuyến mãi nào.</Empty></li>}
        {(rows || []).map((v) => {
          const status = getVoucherStatusMeta(v.computed_status);
          return (
            <li key={v.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="min-w-0 flex-1 basis-64 space-y-0.5 text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{v.code}</span>
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${status.badge}`}>{status.label}</span>
                  {v.distribution_type === 'MANUAL_CODE' && <span>Mã riêng</span>}
                </div>
                <div className="text-slate-800">{describeVoucher(v)}</div>
                <div>{v.description}</div>
                <div className="tabular-nums">{formatDateTimeVN(v.start_at)} đến {formatDateTimeVN(v.end_at)}</div>
              </div>
              <div className="tabular-nums text-slate-600">
                Đã lưu <strong className="text-slate-900">{v.claimed_count}</strong>, đã dùng <strong className="text-slate-900">{v.used_count}/{v.usage_limit}</strong>
                <br />Mỗi khách {v.per_user_limit} lượt
              </div>
              <div className="flex gap-2">
                <Button onClick={() => setEditing(v)}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa</Button>
                <Button
                  kind={Number(v.is_active) ? 'danger' : 'plain'}
                  onClick={() => runAction(() => api.patch(`/vouchers/admin/${v.id}`, { is_active: Number(v.is_active) ? 0 : 1 }), `Đã ${Number(v.is_active) ? 'khóa' : 'mở'} mã ${v.code}.`)}
                >
                  {Number(v.is_active) ? 'Khóa' : 'Mở lại'}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <VoucherDialog
          voucher={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            if (editing.id) await api.patch(`/vouchers/admin/${editing.id}`, body);
            else await api.post('/vouchers/admin', body);
            setEditing(null);
            await runAction(async () => {}, editing.id ? `Đã lưu mã ${editing.code}.` : `Đã tạo mã ${body.code}.`);
          }}
        />
      )}
    </div>
  );
}
