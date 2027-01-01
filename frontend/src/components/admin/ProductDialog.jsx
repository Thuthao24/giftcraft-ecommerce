import React, { useState } from 'react';
import api, { formatVND } from '../../api/client';
import { HOBBIES, OCCASIONS, RECIPIENTS } from '../../utils/giftOptions';
import { getItemTypeMeta } from '../../utils/labels';
import Modal from '../Modal';
import ProductImage from '../ProductImage';
import TagChoice from './TagChoice';
import { Button, Field, fieldClass } from './ui';

const PACKAGING = ['box', 'card', 'wrap'];
const MAX_GALLERY = 12;
const defaultThreshold = (type) => (PACKAGING.includes(type) ? 15 : 5);

// Extra photos are edited as one link per line
function galleryToText(value) {
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(list) ? list.join('\n') : '';
  } catch {
    return '';
  }
}
const textToGallery = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

const NUMBER_FIELDS = ['category_id', 'cost_price', 'price', 'stock', 'low_stock_threshold', 'weight_g', 'capacity_units', 'max_capacity'];
const TEXT_FIELDS = ['name', 'item_type', 'image_url', 'description', 'dimensions', 'material', 'color', 'box_suggestion', 'recipients', 'occasions', 'hobbies'];

export default function ProductDialog({ product, categories, onSaved, onClose }) {
  const isNew = !product.id;
  const [form, setForm] = useState(() => {
    const type = product.item_type || 'gift';
    const defaults = {
      category_id: categories[0]?.id || '', cost_price: '', price: '', stock: 0,
      low_stock_threshold: defaultThreshold(type), weight_g: 0, capacity_units: 2, max_capacity: 0,
    };
    const initial = { sku: product.sku || '', gallery: galleryToText(product.gallery_images_json) };
    NUMBER_FIELDS.forEach((key) => {
      initial[key] = product[key] === undefined || product[key] === null ? defaults[key] : Number(product[key]);
    });
    TEXT_FIELDS.forEach((key) => {
      initial[key] = product[key] || '';
    });
    initial.item_type = type;
    return initial;
  });
  const [belowCostOk, setBelowCostOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const bind = (key) => ({ value: form[key], onChange: (e) => set({ [key]: e.target.value }) });
  const bindMoney = (key) => ({
    type: 'number', min: 0, value: form[key],
    onChange: (e) => {
      set({ [key]: e.target.value });
      setBelowCostOk(false);
    },
  });

  const loss = Number(form.cost_price || 0) - Number(form.price || 0);
  const belowCost = form.price !== '' && loss > 0;
  const gallery = textToGallery(form.gallery);

  const submit = async (e) => {
    e.preventDefault();
    const problem =
      (isNew && !form.sku.trim() && 'Nhập mã SKU.') ||
      (!form.name.trim() && 'Nhập tên sản phẩm.') ||
      (!form.category_id && 'Chọn danh mục.') ||
      (form.cost_price === '' && 'Nhập giá vốn.') ||
      (!(Number(form.price) > 0) && 'Nhập giá bán lớn hơn 0.') ||
      (NUMBER_FIELDS.some((key) => Number(form[key]) < 0) && 'Giá, tồn kho và quy cách không được âm.') ||
      (gallery.length > MAX_GALLERY && `Tối đa ${MAX_GALLERY} ảnh phụ.`) ||
      (belowCost && !belowCostOk && 'Giá bán thấp hơn giá vốn. Đánh dấu xác nhận nếu bạn cố ý bán lỗ.');
    if (problem) {
      setError(problem);
      return;
    }
    const body = { gallery_images_json: gallery };
    TEXT_FIELDS.forEach((key) => {
      body[key] = form[key].trim();
    });
    NUMBER_FIELDS.forEach((key) => {
      body[key] = Number(form[key] || 0);
    });
    // Orders may change stock while this form is open, so send it only when it was edited here
    if (!isNew && body.stock === Number(product.stock)) delete body.stock;
    setBusy(true);
    setError('');
    try {
      if (isNew) await api.post('/admin/products', { ...body, sku: form.sku.trim() });
      else await api.put(`/admin/products/${product.id}`, body);
      await onSaved(form.name.trim());
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được sản phẩm. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'Thêm sản phẩm' : `Sửa sản phẩm ${product.sku}`}
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Quay lại</Button>
          <Button kind="primary" type="submit" form="product-form" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu sản phẩm'}</Button>
        </>
      }
    >
      <form id="product-form" onSubmit={submit} noValidate className="space-y-6">
        <section className="space-y-3">
          <h3 className="font-bold text-slate-900">Cơ bản và giá</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {isNew && <Field label="Mã SKU *" className="col-span-2 sm:col-span-1" maxLength={40} placeholder="SP081" {...bind('sku')} />}
            <Field label="Tên sản phẩm *" className={`col-span-2 ${isNew ? '' : 'sm:col-span-3'}`} maxLength={200} {...bind('name')} />
            <Field label="Danh mục *">
              <select className={fieldClass} {...bind('category_id')}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Phân loại *">
              <select
                className={fieldClass}
                value={form.item_type}
                onChange={(e) => set({ item_type: e.target.value, ...(isNew ? { low_stock_threshold: defaultThreshold(e.target.value) } : {}) })}
              >
                {['gift', ...PACKAGING].map((t) => <option key={t} value={t}>{getItemTypeMeta(t).label}</option>)}
              </select>
            </Field>
            <Field label="Báo sắp hết khi còn" type="number" min={0} {...bind('low_stock_threshold')} />
            <Field label="Giá vốn (đ) *" {...bindMoney('cost_price')} />
            <Field label="Giá bán (đ) *" {...bindMoney('price')} />
            <Field label={isNew ? 'Tồn kho ban đầu' : 'Tồn kho'} type="number" min={0} {...bind('stock')} />
          </div>
          {belowCost && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 cursor-pointer">
              <input type="checkbox" checked={belowCostOk} onChange={(e) => setBelowCostOk(e.target.checked)} className="w-5 h-5 accent-red-600 shrink-0" />
              <span>Mỗi sản phẩm bán ra lỗ <strong className="tabular-nums">{formatVND(loss)}</strong>. Tôi cố ý bán dưới giá vốn.</span>
            </label>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="font-bold text-slate-900">Hình ảnh</h3>
          <Field label="Ảnh chính (link hoặc /images/...)" placeholder="/images/products/SP081.jpg" {...bind('image_url')} />
          <Field label={`Ảnh phụ, mỗi dòng một link (${gallery.length}/${MAX_GALLERY})`}>
            <textarea rows={3} className={fieldClass} {...bind('gallery')} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {[form.image_url.trim(), ...gallery].filter(Boolean).map((src, index) => (
              <ProductImage key={`${src}-${index}`} src={src} alt={index ? `Ảnh phụ ${index}` : 'Ảnh chính'} className="w-16 h-16 rounded-xl object-cover border border-slate-200" />
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="font-bold text-slate-900">Mô tả và quy cách</h3>
          <Field label="Mô tả">
            <textarea rows={3} className={fieldClass} {...bind('description')} />
          </Field>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field label="Kích thước" placeholder="20 x 15 x 10 cm" {...bind('dimensions')} />
            <Field label="Chất liệu" {...bind('material')} />
            <Field label="Màu sắc" {...bind('color')} />
            <Field label="Trọng lượng (gram)" type="number" min={0} {...bind('weight_g')} />
            {form.item_type === 'box' ? (
              <Field label="Hộp chứa tối đa (đơn vị)" type="number" min={0} {...bind('max_capacity')} />
            ) : (
              <Field label="Chiếm chỗ trong hộp (đơn vị)" type="number" min={0} {...bind('capacity_units')} />
            )}
            <Field label="Hộp phù hợp" {...bind('box_suggestion')} />
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="font-bold text-slate-900">Gợi ý cho khách</h3>
          <TagChoice label="Người nhận" options={RECIPIENTS} value={form.recipients} onChange={(recipients) => set({ recipients })} />
          <TagChoice label="Dịp tặng" options={OCCASIONS} value={form.occasions} onChange={(occasions) => set({ occasions })} />
          <TagChoice label="Phong cách" options={HOBBIES} value={form.hobbies} onChange={(hobbies) => set({ hobbies })} />
        </section>
        {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}
