import React from 'react';
import { formatDay } from '../../utils/delivery';

// delivery_date may arrive as "YYYY-MM-DD" or as a full timestamp
export function deliverySchedule(order) {
  const day = order.delivery_date ? formatDay(order.delivery_date) : '';
  return [day, order.delivery_time_slot].filter(Boolean).join(', ') || 'Theo lịch của đơn vị vận chuyển';
}

export default function DeliveryInfo({ order }) {
  const rows = [
    ['Người nhận', `${order.recipient_name}, ${order.recipient_phone}`],
    ['Địa chỉ', order.shipping_address],
    ['Lịch giao', deliverySchedule(order)],
    ['Gói giao hàng', order.shipping_method_name],
    Number(order.is_gift_for_other) && ['Người gửi', `${order.sender_name}, ${order.sender_phone}`],
    order.delivery_note && ['Ghi chú', order.delivery_note],
    Number(order.hide_price) && ['Phiếu giao', 'Không in giá tiền'],
    Number(order.redelivery_count) > 0 && ['Giao lại', `Lần ${order.redelivery_count}`],
    order.tracking_code && ['Mã vận đơn', `${order.carrier_name || ''} ${order.tracking_code}`.trim()],
  ].filter(Boolean);
  return (
    <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className="text-slate-600">{label}</dt>
          <dd className="min-w-0 break-words text-slate-900">{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
