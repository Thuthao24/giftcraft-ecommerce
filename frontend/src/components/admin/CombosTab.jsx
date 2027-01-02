import React, { useState } from 'react';
import { AlertTriangle, Pencil, Plus } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { getItemTypeMeta } from '../../utils/labels';
import { HOBBIES, OCCASIONS, RECIPIENTS } from '../../utils/giftOptions';
import Modal from '../Modal';
import PhotoPicker from '../PhotoPicker';
import ProductImage from '../ProductImage';
import ProductPicker from './ProductPicker';
import TagChoice from './TagChoice';
import { Button, Empty, Field, fieldClass, labelClass } from './ui';
import { useAdminList } from './useAdminList';

const DEFAULT_IMAGE = '/images/boxes/box-m-pink.svg';

function ComboDialog({ combo, products, onSaved, onClose }) {
  const isNew = !combo.id;
  const [form, setForm] = useState({
    code: '', name: combo.name || '', description: combo.description || '', price: combo.price !== undefined ? Number(combo.price) : '',
    occasions: combo.occasions || '', recipients: combo.recipients || '', hobbies: combo.hobbies || '', image_url: combo.image_url || DEFAULT_IMAGE,
    card_product_id: combo.card_product_id || '',
    items: (combo.items || []).map((i) => ({ product_id: Number(i.product_id), quantity: Number(i.quantity || 1) })),
  });
  const [belowCostOk, setBelowCostOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const sum = (key) =>
    form.items.reduce((total, i) => total + Number(products.find((p) => Number(p.id) === i.product_id)?.[key] || 0) * i.quantity, 0);
  const cost = sum('cost_price');
  const retail = sum('price');
  const price = Number(form.price || 0);
  const belowCost = form.items.length > 0 && price < cost;
  const saving = retail > price && price > 0 ? Math.round(((retail - price) / retail) * 100) : 0;

  const submit = async (e) => {
    e.preventDefault();
    const problem =
      (!form.items.length && 'Chọn ít nhất một món cho combo.') ||
      (!(price > 0) && 'Nhập giá bán combo.') ||
      (uploading && 'Ảnh đang tải lên, đợi vài giây rồi lưu.') ||
      (belowCost && !belowCostOk && 'Giá bán thấp hơn giá vốn. Đánh dấu xác nhận nếu bạn cố ý bán lỗ.');
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    const { code, ...body } = { ...form, price, card_product_id: form.card_product_id || null, image_url: form.image_url || DEFAULT_IMAGE };
    try {
      if (isNew) await api.post('/giftbox/admin/combos', { ...body, code: code.trim().toUpperCase() });
      else await api.patch(`/giftbox/admin/combos/${combo.id}`, body);
      await onSaved(form.name);
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được combo. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'Tạo combo' : `Sửa combo ${combo.code}`}
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 tabular-nums">
            Giá vốn <strong className="text-slate-900">{formatVND(cost)}</strong>, giá lẻ <strong className="text-slate-900">{formatVND(retail)}</strong>
            {saving > 0 && <>, khách tiết kiệm <strong className="text-emerald-700">{saving}%</strong></>}
          </div>
          <Button kind="primary" type="submit" form="combo-form" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu combo'}</Button>
        </div>
      }
    >
      <form id="combo-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="grid sm:grid-cols-3 gap-3">
          {isNew && <Field label="Mã combo *" required maxLength={40} placeholder="CB16" value={form.code} onChange={(e) => set({ code: e.target.value })} />}
          <Field label="Tên combo *" className={isNew ? '' : 'sm:col-span-2'} required maxLength={160} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          <Field label="Giá bán (đ) *" type="number" min={1} value={form.price} onChange={(e) => { set({ price: e.target.value }); setBelowCostOk(false); }} />
        </div>
        <Field label="Mô tả" maxLength={500} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        <div>
          <div className={`${labelClass} mb-1`}>Các món trong combo ({form.items.reduce((n, i) => n + i.quantity, 0)}) *</div>
          <ProductPicker products={products} items={form.items} onChange={(items) => { set({ items }); setBelowCostOk(false); }} />
        </div>
        <TagChoice label="Dịp tặng" options={OCCASIONS} value={form.occasions} onChange={(occasions) => set({ occasions })} />
        <TagChoice label="Người nhận" options={RECIPIENTS} value={form.recipients} onChange={(recipients) => set({ recipients })} />
        <TagChoice label="Phong cách" options={HOBBIES} value={form.hobbies} onChange={(hobbies) => set({ hobbies })} />
        <Field label="Thiệp tặng kèm khi khách ghi lời chúc">
          <select value={form.card_product_id} onChange={(e) => set({ card_product_id: e.target.value })} className={fieldClass}>
            <option value="">Thiệp rẻ nhất còn hàng</option>
            {products.filter((p) => p.item_type === 'card').map((p) => <option key={p.id} value={p.id}>{p.name} (còn {p.stock}, vốn {formatVND(p.cost_price)})</option>)}
          </select>
        </Field>
        <PhotoPicker label="Ảnh combo" max={1} value={form.image_url ? [form.image_url] : []} onChange={([url]) => set({ image_url: url || '' })} onBusyChange={setUploading} />
        {belowCost && price > 0 && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 cursor-pointer">
            <input type="checkbox" checked={belowCostOk} onChange={(e) => setBelowCostOk(e.target.checked)} className="w-5 h-5 accent-red-600 shrink-0" />
            <span>Mỗi combo bán ra lỗ <strong className="tabular-nums">{formatVND(cost - price)}</strong>. Tôi cố ý bán dưới giá vốn.</span>
          </label>
        )}
        {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

export default function CombosTab({ products, reloadKey, runAction, onError, onEditProduct }) {
  const { rows } = useAdminList('/giftbox/admin/combos', {}, reloadKey, onError);
  const [editing, setEditing] = useState(null);
  const packaging = products.filter((p) => ['box', 'card', 'wrap'].includes(p.item_type));

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button kind="primary" onClick={() => setEditing({})}><Plus className="w-4 h-4" aria-hidden="true" /> Tạo combo</Button>
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {!rows && <li><Empty>Đang tải combo...</Empty></li>}
        {rows?.length === 0 && <li><Empty>Chưa có combo nào.</Empty></li>}
        {(rows || []).map((c) => {
          const active = Boolean(Number(c.is_active));
          const profit = Number(c.price) - Number(c.cost_total);
          return (
            <li key={c.id} className="p-4 flex flex-wrap items-center gap-3 text-xs">
              <ProductImage src={c.image_url} alt="" className="w-14 h-14 rounded-xl object-cover bg-slate-50 border border-slate-100 shrink-0" />
              <div className="min-w-0 flex-1 basis-56 text-slate-600">
                <div className="font-semibold text-sm text-slate-900">{c.name}{active ? '' : ' (đang ẩn)'}</div>
                <div>{c.code}, còn ghép được {c.max_available_qty ?? 0} bộ</div>
                <div className="break-words">{(c.items || []).map((i) => `${i.name} ×${i.quantity}`).join(', ')}</div>
              </div>
              <div className="text-slate-600 tabular-nums">
                <strong className="text-sm text-slate-900">{formatVND(c.price)}</strong>
                {Number(c.savings_percent) > 0 && `, rẻ hơn mua lẻ ${c.savings_percent}%`}
                <br />Giá lẻ {formatVND(c.retail_total)}, vốn {formatVND(c.cost_total)}
                <br />
                {c.is_below_cost ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-red-700"><AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Lỗ {formatVND(-profit)} mỗi bộ</span>
                ) : <span className="font-semibold text-emerald-700">Lãi {formatVND(profit)} mỗi bộ</span>}
              </div>
              <div className="flex gap-2">
                <Button onClick={() => setEditing(c)}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa</Button>
                <Button onClick={() => runAction(() => api.patch(`/giftbox/admin/combos/${c.id}`, { is_active: active ? 0 : 1 }), `Đã ${active ? 'ẩn' : 'mở bán'} ${c.name}.`)}>{active ? 'Ẩn' : 'Mở bán'}</Button>
              </div>
            </li>
          );
        })}
      </ul>

      <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
        <h2 className="font-bold text-slate-900 mb-2">Vỏ hộp, thiệp và kiểu gói ({packaging.length})</h2>
        <ul className="grid sm:grid-cols-2 gap-x-6 text-xs">
          {packaging.map((p) => (
            <li key={p.id} className="py-2 flex items-center gap-3 border-b border-slate-100">
              <ProductImage src={p.image_url} alt="" className="w-10 h-10 rounded-lg object-cover border border-slate-100 shrink-0" />
              <div className="min-w-0 flex-1 text-slate-600">
                <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                {getItemTypeMeta(p.item_type).label}, {formatVND(p.price)}{p.item_type === 'box' ? `, chứa ${p.max_capacity} đơn vị` : ''}
              </div>
              <Button onClick={() => onEditProduct(p)}>Sửa</Button>
            </li>
          ))}
        </ul>
      </section>

      {editing && (
        <ComboDialog
          combo={editing}
          products={products.filter((p) => Number(p.is_active) || (editing.items || []).some((i) => Number(i.product_id) === Number(p.id)))}
          onClose={() => setEditing(null)}
          onSaved={async (name) => {
            setEditing(null);
            await runAction(async () => {}, `Đã lưu combo ${name}.`);
          }}
        />
      )}
    </div>
  );
}
