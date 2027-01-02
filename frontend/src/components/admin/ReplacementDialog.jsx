import React, { useEffect, useMemo, useState } from 'react';
import api from '../../api/client';
import { DELIVERY_SLOTS, lastBookableDay, vietnamClock } from '../../utils/delivery';
import { extractOrderRestockableItems, restockPayload } from '../../utils/restock';
import { useShopSettings } from '../../utils/settings';
import Modal from '../Modal';
import ProductPicker from './ProductPicker';
import RestockChecklist from './RestockChecklist';
import { Button, Field, fieldClass } from './ui';

// FIX-37: send the customer replacement goods as a 0đ order linked to the original one
export default function ReplacementDialog({ request, faulty, products, onSaved, onClose }) {
  const exchange = request.resolution === 'EXCHANGE';
  const settings = useShopSettings();
  const { today } = useMemo(() => vietnamClock(), []);
  const [order, setOrder] = useState(null);
  // A resend starts with the broken items; for an exchange the shop picks what the customer agreed to
  const [items, setItems] = useState(exchange ? [] : faulty.map((f) => ({ product_id: Number(f.product_id), quantity: Number(f.quantity || 1) })));
  const [restock, setRestock] = useState([]);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get(`/orders/${request.order_id}`)
      .then((r) => {
        setOrder(r.data.data);
        setRestock(extractOrderRestockableItems(r.data.data).map((it) => ({ ...it, selected: false, faulty: faulty.some((f) => Number(f.product_id) === it.product_id) })));
        setSlot(DELIVERY_SLOTS.some((s) => s.value === r.data.data.delivery_time_slot) ? r.data.data.delivery_time_slot : '');
      })
      .catch((err) => setError(err.response?.data?.message || 'Chưa tải được đơn gốc. Vui lòng đóng và mở lại.'));
  }, [request.order_id]);

  const short = items.map((i) => ({ ...i, product: products.find((p) => Number(p.id) === i.product_id) })).filter((i) => !i.product || Number(i.product.stock) < i.quantity);

  const submit = async () => {
    const problem =
      (!items.length && 'Chọn ít nhất một món để gửi cho khách.') ||
      (short.length > 0 && `Không đủ hàng: ${short.map((i) => i.product?.name || `món số ${i.product_id}`).join(', ')}. Chọn món khác hoặc nhập thêm kho.`);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/returns/admin/${request.id}/replacement`, {
        items,
        admin_note: note.trim(),
        delivery_date: date || null,
        delivery_time_slot: slot || null,
        restock_items: restockPayload(restock),
      });
      await onSaved(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa tạo được đơn gửi bù. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${exchange ? 'Đổi món' : 'Gửi bù'} cho đơn ${request.order_code}`}
      size="lg"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Quay lại</Button>
          <Button kind="primary" disabled={busy || !order} onClick={submit}>{busy ? 'Đang tạo...' : 'Tạo đơn gửi bù 0đ'}</Button>
        </>
      }
    >
      <div className="space-y-5">
        <p>Hệ thống tạo một đơn 0đ giao tới địa chỉ của đơn gốc và trừ kho các món bạn chọn. Khách không phải trả thêm tiền.</p>
        <section className="space-y-2">
          <h3 className="font-bold text-slate-900">Món gửi cho khách *</h3>
          {faulty.length > 0 && <p className="text-xs">Khách báo lỗi: {faulty.map((f) => `${f.name} ×${f.quantity}`).join(', ')}.</p>}
          {short.length > 0 && <p role="status" className="text-xs font-semibold text-amber-800">Kho không đủ: {short.map((i) => i.product?.name || `món số ${i.product_id}`).join(', ')}. Bớt món này rồi chọn món khác, hoặc nhập thêm kho.</p>}
          <ProductPicker products={products} items={items} onChange={(next) => { setItems(next); setError(''); }} />
        </section>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Ngày giao (có thể hẹn sau)" type="date" min={today} max={lastBookableDay(today, settings.delivery_max_days)} value={date} onChange={(e) => setDate(e.target.value)} />
          <Field label="Khung giờ">
            <select value={slot} onChange={(e) => setSlot(e.target.value)} className={fieldClass}>
              <option value="">Theo đơn vị vận chuyển</option>
              {DELIVERY_SLOTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Nhắn khách (không bắt buộc)" className="sm:col-span-2" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <details className="rounded-xl border border-slate-200 p-3">
          <summary className="min-h-[40px] flex items-center font-semibold text-slate-900 cursor-pointer">Khách đã gửi lại món cũ? Chọn món nhập lại kho</summary>
          <p className="my-2 text-xs">Chỉ tích món shop đã nhận về và còn bán được.</p>
          <RestockChecklist items={restock} onChange={setRestock} />
        </details>
        {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}
