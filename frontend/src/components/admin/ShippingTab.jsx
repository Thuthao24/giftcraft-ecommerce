import React, { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { ZONE_LABEL } from '../../utils/labels';
import Modal from '../Modal';
import { Button, Empty, Field, fieldClass } from './ui';
import { useAdminList } from './useAdminList';

const EMPTY = { code: '', name: '', zone: 'inner_city', fee: 0, free_shipping_threshold: 0, max_freeship_discount: '', estimated_days: '1–2 ngày' };

function MethodDialog({ method, onSave, onClose }) {
  const isNew = !method.id;
  const [form, setForm] = useState({ ...EMPTY, ...method, max_freeship_discount: method.max_freeship_discount ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave({
        ...(isNew ? { code: form.code.trim().toUpperCase(), zone: form.zone } : {}),
        name: form.name.trim(),
        fee: Number(form.fee),
        free_shipping_threshold: Number(form.free_shipping_threshold),
        max_freeship_discount: form.max_freeship_discount === '' ? null : Number(form.max_freeship_discount),
        estimated_days: form.estimated_days.trim(),
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được gói vận chuyển. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'Thêm gói vận chuyển' : `Sửa ${method.name}`}
      onClose={onClose}
      busy={busy}
      footer={<Button kind="primary" type="submit" form="shipping-form" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu gói'}</Button>}
    >
      <form id="shipping-form" onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        {isNew && (
          <div className="sm:col-span-2">
            <Button onClick={() => setForm({ ...EMPTY, code: 'PICKUP', name: 'Nhận tại cửa hàng', fee: 0, estimated_days: 'Hẹn giờ đến lấy' })}>Điền mẫu "Nhận tại cửa hàng, 0đ"</Button>
          </div>
        )}
        <Field label="Tên gói *" className={isNew ? '' : 'sm:col-span-2'} required maxLength={120} value={form.name} onChange={set('name')} />
        {isNew && <Field label="Mã gói *" required maxLength={40} value={form.code} onChange={set('code')} />}
        {isNew && (
          <Field label="Khu vực áp dụng" className="sm:col-span-2">
            <select value={form.zone} onChange={set('zone')} className={fieldClass}>
              {Object.entries(ZONE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        )}
        <Field label="Phí giao (đ) *" required type="number" min={0} value={form.fee} onChange={set('fee')} />
        <Field label="Freeship cho đơn từ (đ) *" required type="number" min={0} value={form.free_shipping_threshold} onChange={set('free_shipping_threshold')} />
        <Field label="Trợ giá freeship tối đa (đ), để trống là miễn hết phí" type="number" min={0} value={form.max_freeship_discount} onChange={set('max_freeship_discount')} />
        <Field label="Thời gian giao *" required maxLength={60} value={form.estimated_days} onChange={set('estimated_days')} />
        {error && <p role="alert" className="sm:col-span-2 text-xs font-semibold text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

export default function ShippingTab({ reloadKey, runAction, onError }) {
  const { rows } = useAdminList('/shipping/admin/methods', {}, reloadKey, onError);
  const [editing, setEditing] = useState(null);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button kind="primary" onClick={() => setEditing({})}><Plus className="w-4 h-4" aria-hidden="true" /> Thêm gói vận chuyển</Button>
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {rows?.length === 0 && <li><Empty>Chưa có gói vận chuyển nào.</Empty></li>}
        {(rows || []).map((m) => {
          const active = Boolean(Number(m.is_active));
          const cap = Number(m.max_freeship_discount || 0);
          return (
            <li key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="min-w-0 flex-1 basis-60 text-slate-600">
                <div className="font-semibold text-sm text-slate-900">{m.name}{active ? '' : ' (đang tắt)'}</div>
                <div>{ZONE_LABEL[m.zone] || m.zone}, {m.estimated_days}</div>
              </div>
              <div className="text-slate-600 tabular-nums">
                Phí <strong className="text-slate-900">{Number(m.fee) ? formatVND(m.fee) : 'miễn phí'}</strong>
                {Number(m.fee) > 0 && <><br />{cap ? `Giảm tối đa ${formatVND(cap)}` : 'Freeship'} từ {formatVND(m.free_shipping_threshold)}</>}
              </div>
              <div className="flex gap-2">
                <Button onClick={() => setEditing(m)}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa</Button>
                <Button kind={active ? 'danger' : 'plain'} onClick={() => runAction(() => api.put(`/shipping/admin/methods/${m.id}`, { is_active: active ? 0 : 1 }), `Đã ${active ? 'tắt' : 'bật'} ${m.name}.`)}>{active ? 'Tắt' : 'Bật'}</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <MethodDialog
          method={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            if (editing.id) await api.put(`/shipping/admin/methods/${editing.id}`, body);
            else await api.post('/shipping/admin/methods', body);
            setEditing(null);
            await runAction(async () => {}, `Đã lưu gói ${body.name}.`);
          }}
        />
      )}
    </div>
  );
}
