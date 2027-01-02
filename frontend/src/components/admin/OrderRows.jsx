import React from 'react';
import { CreditCard, Eye, Pencil, RotateCcw, Truck } from 'lucide-react';
import { formatVND } from '../../api/client';
import { formatDay } from '../../utils/delivery';
import { formatHubLabel, getOrderStatusMeta, getPaymentStatusMeta } from '../../utils/labels';
import { Button, Empty } from './ui';

const CANCELLABLE = ['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'];
const EDITABLE = ['PENDING_CONFIRMATION', 'CONFIRMED'];
export const MAX_REDELIVERIES = 2;

/** Every next step for an order; `onAction(kind, order)` opens the matching dialog. */
export function OrderActions({ order: o, isAdmin, onAction, showEdit = false }) {
  const act = (kind) => () => onAction(kind, o);
  const parcelWaiting = o.status === 'DELIVERY_FAILED' && Number(o.return_stock_pending) === 1;
  const canRedeliver = parcelWaiting && Number(o.redelivery_count || 0) < MAX_REDELIVERIES;
  return (
    <div className="flex gap-2 flex-wrap">
      {o.status === 'PENDING_CONFIRMATION' && <Button kind="primary" onClick={act('confirm')}>Xác nhận</Button>}
      {o.status === 'CONFIRMED' && <Button kind="primary" onClick={act('pack')}>Đóng gói</Button>}
      {o.status === 'PACKING' && <Button kind="primary" onClick={act('ship')}><Truck className="w-3.5 h-3.5" aria-hidden="true" /> Giao cho bên vận chuyển</Button>}
      {o.status === 'SHIPPING' && (
        <>
          <Button kind="primary" onClick={act('complete')}>Hoàn thành</Button>
          <Button kind="danger" onClick={act('fail')}>Giao thất bại</Button>
        </>
      )}
      {canRedeliver && <Button kind="primary" onClick={act('redeliver')}><Truck className="w-3.5 h-3.5" aria-hidden="true" /> Hẹn giao lại</Button>}
      {parcelWaiting && <Button kind={canRedeliver ? 'plain' : 'primary'} onClick={act('receipt')}><RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Nhận hàng về kho</Button>}
      {isAdmin && o.refund_status === 'PENDING_REFUND' && <Button kind={parcelWaiting ? 'plain' : 'primary'} onClick={act('refund')}><CreditCard className="w-3.5 h-3.5" aria-hidden="true" /> Ghi nhận hoàn tiền</Button>}
      {showEdit && EDITABLE.includes(o.status) && <Button onClick={act('edit')}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa thông tin</Button>}
      {CANCELLABLE.includes(o.status) && <Button kind="danger" onClick={act('cancel')}>Hủy đơn</Button>}
    </div>
  );
}

const flag = 'px-1.5 py-0.5 rounded border text-[11px] font-bold';

function OrderFlags({ order: o }) {
  const late = Number(o.days_late || 0);
  return (
    <>
      {late > 0 && <span className={`${flag} bg-red-600 border-red-600 text-white`}>Trễ {late} ngày</span>}
      {Number(o.hide_price) === 1 && <span className={`${flag} bg-slate-900 border-slate-900 text-white`}>Ẩn giá</span>}
      {o.refund_status === 'PENDING_REFUND' && <span className={`${flag} bg-red-50 border-red-300 text-red-700`}>Chờ hoàn tiền</span>}
      {o.refund_status === 'PARTIAL_REFUNDED' && <span className={`${flag} bg-amber-50 border-amber-200 text-amber-800`}>Đã hoàn một phần</span>}
      {o.status === 'DELIVERY_FAILED' && Number(o.return_stock_pending) === 1 && <span className={`${flag} bg-orange-50 border-orange-300 text-orange-700`}>Hàng chưa về kho</span>}
      {Number(o.redelivery_count) > 0 && <span className={`${flag} bg-indigo-50 border-indigo-200 text-indigo-700`}>Giao lại lần {o.redelivery_count}</span>}
      {o.replacement_for_order_id && <span className={`${flag} bg-emerald-50 border-emerald-200 text-emerald-700`}>Đơn gửi bù</span>}
      {Number(o.is_simulated) === 1 && <span className={`${flag} bg-slate-100 border-slate-200 text-slate-600`}>Mẫu</span>}
    </>
  );
}

function OrderCode({ order, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(order.id)} className="inline-flex items-center gap-1.5 min-h-[32px] font-mono font-bold text-brand-700 hover:underline text-sm">
      <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {order.order_code}
    </button>
  );
}

function Schedule({ order: o }) {
  if (!o.delivery_date && !o.delivery_time_slot) return null;
  return (
    <div className={Number(o.days_late) > 0 ? 'font-semibold text-red-700' : 'text-slate-600'}>
      Hẹn {o.delivery_date ? formatDay(o.delivery_date) : 'sau'}{o.delivery_time_slot ? `, ${o.delivery_time_slot}` : ''}
    </div>
  );
}

function StatusBadge({ status }) {
  const meta = getOrderStatusMeta(status);
  return <span className={`px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${meta.badge}`}>{meta.label}</span>;
}

/** Table on wide screens, cards with the same buttons on phones. */
export default function OrderRows({ orders, selectedIds, isAdmin, onToggle, onToggleAll, onOpen, onAction }) {
  const allSelected = orders.length > 0 && orders.every((o) => selectedIds.includes(o.id));
  const tone = (o) => (selectedIds.includes(o.id) ? 'bg-rose-50' : Number(o.days_late) > 0 ? 'bg-red-50' : '');
  const pick = (o) => (
    <input type="checkbox" aria-label={`Chọn đơn ${o.order_code}`} checked={selectedIds.includes(o.id)} onChange={() => onToggle(o.id)} className="w-5 h-5 md:w-4 md:h-4 rounded accent-brand-600 shrink-0" />
  );
  const pickAll = (
    <input type="checkbox" aria-label="Chọn tất cả đơn trên trang" checked={allSelected} onChange={onToggleAll} className="w-5 h-5 md:w-4 md:h-4 rounded accent-brand-600" />
  );
  const payment = (o) => {
    const pay = getPaymentStatusMeta(o.payment_status);
    return <>{o.payment_method}, <span className={`font-semibold ${pay.className}`}>{pay.label.toLowerCase()}</span></>;
  };

  if (!orders.length) return <div className="bg-white rounded-2xl border border-slate-200"><Empty>Không có đơn hàng nào khớp với bộ lọc hiện tại.</Empty></div>;
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <label className="md:hidden p-3 flex items-center gap-2.5 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">{pickAll} Chọn tất cả {orders.length} đơn trên trang</label>
      <ul className="md:hidden divide-y divide-slate-200">
        {orders.map((o) => (
          <li key={o.id} className={`p-3 space-y-2 text-xs text-slate-600 ${tone(o)}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2.5">{pick(o)}<OrderCode order={o} onOpen={onOpen} /></span>
              <StatusBadge status={o.status} />
            </div>
            <div className="flex flex-wrap gap-1 empty:hidden"><OrderFlags order={o} /></div>
            <div className="flex justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-sm text-slate-900">{o.recipient_name || o.customer_name}</div>
                <a href={`tel:${o.recipient_phone}`} className="inline-flex items-center min-h-[32px] font-semibold text-brand-700">{o.recipient_phone}</a>
                <Schedule order={o} />
              </div>
              <div className="text-right shrink-0">
                <div className="font-bold text-sm text-slate-900 tabular-nums">{formatVND(o.total_amount)}</div>
                <div>{payment(o)}</div>
                <div>{formatHubLabel(o.delivery_hub)}</div>
              </div>
            </div>
            <OrderActions order={o} isAdmin={isAdmin} onAction={onAction} />
          </li>
        ))}
      </ul>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm text-left">
          <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
            <tr>
              <th className="p-3 w-10">{pickAll}</th>
              <th className="p-3">Mã đơn</th>
              <th className="p-3">Người nhận</th>
              <th className="p-3">Lịch hẹn và thanh toán</th>
              <th className="p-3">Tổng tiền</th>
              <th className="p-3">Trạng thái</th>
              <th className="p-3">Xử lý</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {orders.map((o) => (
              <tr key={o.id} className={`align-top ${tone(o) || 'hover:bg-slate-50'}`}>
                <td className="p-3">{pick(o)}</td>
                <td className="p-3">
                  <OrderCode order={o} onOpen={onOpen} />
                  <div className="flex flex-wrap gap-1 mt-1"><OrderFlags order={o} /></div>
                </td>
                <td className="p-3 text-xs text-slate-600">
                  <div className="font-semibold text-slate-900">{o.recipient_name || o.customer_name}</div>
                  <div>{o.recipient_phone}</div>
                  {o.customer_name && o.customer_name !== o.recipient_name && <div>Người đặt: {o.customer_name}</div>}
                </td>
                <td className="p-3 text-xs text-slate-600 whitespace-nowrap space-y-0.5">
                  <div><strong className="text-slate-900">{formatHubLabel(o.delivery_hub)}</strong>, {payment(o)}</div>
                  <Schedule order={o} />
                  {o.tracking_code && <div className="font-mono text-indigo-700">{o.carrier_name ? `${o.carrier_name}: ` : ''}{o.tracking_code}</div>}
                </td>
                <td className="p-3 font-bold text-brand-700 tabular-nums whitespace-nowrap">{formatVND(o.total_amount)}</td>
                <td className="p-3"><StatusBadge status={o.status} /></td>
                <td className="p-3"><OrderActions order={o} isAdmin={isAdmin} onAction={onAction} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
