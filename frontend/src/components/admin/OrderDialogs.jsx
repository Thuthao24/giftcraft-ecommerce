import React, { useMemo, useState } from 'react';
import api, { formatVND } from '../../api/client';
import { DELIVERY_SLOTS, lastBookableDay, vietnamClock } from '../../utils/delivery';
import { cleanPhone, EMPTY_RECIPIENT, isValidPhone, recipientError } from '../../utils/recipient';
import { useShopSettings } from '../../utils/settings';
import AddressFields from '../AddressFields';
import Modal from '../Modal';
import { Button, Field, fieldClass } from './ui';

const isInnerCity = (order) => ['Ho Chi Minh', 'TP. Hồ Chí Minh'].includes(order.delivery_hub || 'Ho Chi Minh');
const ymd = (value) => String(value || '').slice(0, 10);

// Saves, keeps the dialog open when the server refuses, and shows its reason next to the buttons
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (problem, action) => {
    setError(problem || '');
    if (problem) return;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err.response?.data?.message || 'Thao tác chưa thành công. Vui lòng thử lại.');
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const ErrorLine = ({ error }) => (error ? <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{error}</p> : null);

function Actions({ busy, label, onClose, onSubmit }) {
  return (
    <>
      <Button onClick={onClose} disabled={busy}>Quay lại</Button>
      <Button kind="primary" disabled={busy} onClick={onSubmit}>{busy ? 'Đang lưu...' : label}</Button>
    </>
  );
}

function ScheduleFields({ inner, clock, date, slot, onDate, onSlot }) {
  const settings = useShopSettings();
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <Field label="Ngày giao *" type="date" min={clock.today} max={lastBookableDay(clock.today, settings.delivery_max_days)} value={date} onChange={(e) => onDate(e.target.value)} />
      {inner && (
        <Field label="Khung giờ *">
          <select value={slot} onChange={(e) => onSlot(e.target.value)} className={fieldClass}>
            <option value="">Chọn khung giờ</option>
            {DELIVERY_SLOTS.map((s) => (
              <option key={s.value} value={s.value} disabled={date === clock.today && clock.minutes >= s.cutoffMinutes}>{s.label}</option>
            ))}
          </select>
        </Field>
      )}
    </div>
  );
}

// FIX-38: the parcel is still with the shop or the carrier, so try again instead of closing the order
export function RedeliverDialog({ order, onSaved, onClose }) {
  const inner = isInnerCity(order);
  const clock = useMemo(() => vietnamClock(), []);
  const [date, setDate] = useState(clock.tomorrow);
  const [slot, setSlot] = useState(order.delivery_time_slot || '');
  const [note, setNote] = useState('');
  const { busy, error, run } = useSubmit();
  const done = Number(order.redelivery_count || 0);

  const submit = () =>
    run((!date && 'Chọn ngày giao lại.') || (inner && !slot && 'Chọn khung giờ giao lại.'), async () => {
      await api.post(`/orders/admin/${order.id}/redeliver`, { delivery_date: date, delivery_time_slot: inner ? slot : '', note: note.trim() });
      await onSaved(order, `Đã hẹn giao lại đơn ${order.order_code}. Đơn quay về bước đóng gói để bàn giao lại.`);
    });

  return (
    <Modal title={`Hẹn giao lại đơn ${order.order_code}`} size="sm" onClose={onClose} busy={busy} footer={<Actions busy={busy} label="Hẹn giao lại" onClose={onClose} onSubmit={submit} />}>
      <p className="mb-3">
        Người nhận: <strong className="text-slate-900">{order.recipient_name}, {order.recipient_phone}</strong>. Hãy gọi để chốt ngày trước khi hẹn.
        {done > 0 ? ' Đây là lần giao lại cuối cùng.' : ' Mỗi đơn được hẹn giao lại tối đa 2 lần.'}
      </p>
      {order.refund_status === 'PENDING_REFUND' && <p className="mb-3">Đơn sẽ rời danh sách chờ hoàn tiền vì khách vẫn nhận hàng.</p>}
      <ScheduleFields inner={inner} clock={clock} date={date} slot={slot} onDate={setDate} onSlot={setSlot} />
      <Field label="Ghi chú (không bắt buộc)" className="mt-3" maxLength={255} placeholder="Ví dụ: Gọi trước 30 phút" value={note} onChange={(e) => setNote(e.target.value)} />
      <ErrorLine error={error} />
    </Modal>
  );
}

// FIX-39: fix a typo or a date before packing; the server writes every change into the order history
export function EditOrderDialog({ order, onSaved, onClose }) {
  const inner = isInnerCity(order);
  const clock = useMemo(() => vietnamClock(), []);
  const [recipient, setRecipient] = useState({ ...EMPTY_RECIPIENT, recipient_name: order.recipient_name || '', recipient_phone: order.recipient_phone || '' });
  const [newAddress, setNewAddress] = useState(false);
  const [date, setDate] = useState(ymd(order.delivery_date));
  const [slot, setSlot] = useState(order.delivery_time_slot || '');
  const [note, setNote] = useState(order.delivery_note || '');
  const [messages, setMessages] = useState(() => [
    ...(order.gift_boxes || []).filter((b) => b.card_product_id).map((b) => ({ kind: 'box', id: b.id, label: b.box_name, original: b.card_message || '', text: b.card_message || '' })),
    ...(order.combos || []).map((c) => ({ kind: 'combo', id: c.id, label: c.combo_name, original: c.card_message || '', text: c.card_message || '' })),
  ]);
  const { busy, error, run } = useSubmit();
  const change = (patch) => setRecipient((prev) => ({ ...prev, ...patch }));

  const submit = () => {
    const body = {};
    const name = recipient.recipient_name.trim();
    const phone = cleanPhone(recipient.recipient_phone);
    if (name !== order.recipient_name) body.recipient_name = name;
    if (phone !== order.recipient_phone) body.recipient_phone = phone;
    if (newAddress) {
      Object.assign(body, {
        shipping_province: recipient.province,
        shipping_ward: recipient.ward,
        shipping_district: recipient.district,
        shipping_street: recipient.street.trim(),
      });
    }
    if (date !== ymd(order.delivery_date)) body.delivery_date = date || null;
    if (inner && slot !== (order.delivery_time_slot || '')) body.delivery_time_slot = slot;
    if (note.trim() !== (order.delivery_note || '')) body.delivery_note = note.trim();
    const changed = messages.filter((m) => m.text.trim() !== m.original);
    if (changed.length) body.card_messages = changed.map(({ kind, id, text }) => ({ kind, id, card_message: text.trim() }));

    const problem =
      (name.length < 2 && 'Nhập tên người nhận.') ||
      (!isValidPhone(phone) && 'Số điện thoại người nhận cần 10–11 chữ số.') ||
      (newAddress && recipientError(recipient)) ||
      (!Object.keys(body).length && 'Bạn chưa thay đổi thông tin nào.');
    run(problem, async () => {
      await api.patch(`/orders/admin/${order.id}/details`, body);
      await onSaved(order, `Đã sửa đơn ${order.order_code} và báo cho khách.`);
    });
  };

  return (
    <Modal title={`Sửa thông tin đơn ${order.order_code}`} onClose={onClose} busy={busy} footer={<Actions busy={busy} label="Lưu thay đổi" onClose={onClose} onSubmit={submit} />}>
      <div className="space-y-4">
        {newAddress ? (
          <AddressFields value={recipient} onChange={change} />
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Tên người nhận *" maxLength={120} value={recipient.recipient_name} onChange={(e) => change({ recipient_name: e.target.value })} />
            <Field label="Số điện thoại người nhận *" type="tel" maxLength={20} value={recipient.recipient_phone} onChange={(e) => change({ recipient_phone: e.target.value })} />
          </div>
        )}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
          Địa chỉ hiện tại: <strong className="text-slate-900">{order.shipping_address}</strong>
          <button type="button" onClick={() => setNewAddress((v) => !v)} className="block min-h-[40px] font-semibold text-brand-700 hover:underline">
            {newAddress ? 'Giữ địa chỉ hiện tại' : 'Đổi địa chỉ giao'}
          </button>
          {newAddress && <p>Địa chỉ mới phải cùng khu vực phí giao hàng. Khác khu vực thì cần hủy và đặt lại đơn.</p>}
        </div>
        <ScheduleFields inner={inner} clock={clock} date={date} slot={slot} onDate={setDate} onSlot={setSlot} />
        <Field label="Ghi chú giao hàng" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        {messages.map((m, i) => (
          <Field key={`${m.kind}-${m.id}`} label={`Lời chúc: ${m.label} (${m.text.length}/100)`}>
            <textarea
              rows={2}
              maxLength={100}
              value={m.text}
              onChange={(e) => setMessages((prev) => prev.map((x, n) => (n === i ? { ...x, text: e.target.value } : x)))}
              className={fieldClass}
            />
          </Field>
        ))}
        <p className="text-xs">Mọi thay đổi được ghi vào lịch sử đơn kèm tên người sửa, khách nhận email báo.</p>
      </div>
      <ErrorLine error={error} />
    </Modal>
  );
}

// FIX-49: completing an order counts its money as revenue, so ask once and show what was collected
export function CompleteDialog({ order, onSaved, onClose }) {
  const { busy, error, run } = useSubmit();
  const cash = order.payment_method === 'COD' && order.payment_status !== 'PAID' ? Number(order.total_amount) : 0;
  const submit = () =>
    run('', async () => {
      await api.patch(`/orders/admin/${order.id}/status`, {
        status: 'COMPLETED',
        location_note: cash ? `Đã giao hàng và thu đủ ${cash.toLocaleString('vi-VN')}đ tiền mặt.` : 'Đã giao hàng cho người nhận.',
      });
      await onSaved(order, `Đơn ${order.order_code} đã hoàn thành.`);
    });
  return (
    <Modal
      title={`Hoàn thành đơn ${order.order_code}?`}
      size="sm"
      onClose={onClose}
      busy={busy}
      footer={<Actions busy={busy} label={cash ? 'Đã giao và thu đủ tiền' : 'Đã giao hàng'} onClose={onClose} onSubmit={submit} />}
    >
      {cash ? (
        <p>Tiền mặt phải thu của người nhận: <strong className="block mt-1 text-2xl text-slate-900 tabular-nums">{formatVND(cash)}</strong></p>
      ) : (
        <p>Đơn đã trả tiền trước, không thu thêm của người nhận.</p>
      )}
      <p className="mt-3">Sau bước này, đơn được tính vào doanh thu và khách có 48 giờ để yêu cầu đổi trả.</p>
      <ErrorLine error={error} />
    </Modal>
  );
}

// Confirm many waiting orders one after another; one failure does not stop the others
export function BulkConfirmDialog({ orders, onDone, onClose }) {
  const [progress, setProgress] = useState(null);
  const submit = async () => {
    const failed = [];
    for (const [index, order] of orders.entries()) {
      setProgress(index + 1);
      try {
        await api.patch(`/orders/admin/${order.id}/status`, { status: 'CONFIRMED', location_note: 'Cửa hàng đã xác nhận đơn.' });
      } catch (err) {
        failed.push(`${order.order_code}: ${err.response?.data?.message || 'chưa lưu được'}`);
      }
    }
    await onDone(orders.length - failed.length, failed);
  };
  const busy = progress !== null;
  return (
    <Modal
      title={`Xác nhận ${orders.length} đơn?`}
      size="sm"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Quay lại</Button>
          <Button kind="primary" disabled={busy} onClick={submit}>{busy ? `Đang xác nhận ${progress}/${orders.length}...` : 'Xác nhận tất cả'}</Button>
        </>
      }
    >
      <ul className="space-y-1.5">
        {orders.map((o) => (
          <li key={o.id} className="flex justify-between gap-3">
            <span><strong className="text-slate-900">{o.order_code}</strong>, {o.recipient_name}</span>
            <span className="tabular-nums shrink-0">{formatVND(o.total_amount)}</span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
