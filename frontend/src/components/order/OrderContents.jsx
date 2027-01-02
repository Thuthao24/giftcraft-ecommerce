import React from 'react';
import { formatVND } from '../../api/client';

const names = (items) => (items || []).map((x) => `${x.product_name} ×${x.quantity}`).join(', ');

function Line({ name, total, detail, message, extras = [] }) {
  return (
    <li className="py-2.5">
      <div className="flex justify-between gap-3 font-semibold text-slate-900">
        <span className="min-w-0 break-words">{name}</span>
        <span className="shrink-0 tabular-nums">{formatVND(total)}</span>
      </div>
      {detail && <p className="text-xs text-slate-600 mt-0.5 break-words">{detail}</p>}
      {extras.map((x) => (
        <div key={x.id} className="flex justify-between gap-3 mt-0.5 text-xs text-slate-700">
          <span className="min-w-0 break-words">+ {x.product_name} ×{x.quantity} (trong hộp này)</span>
          <span className="shrink-0 tabular-nums">{formatVND(x.line_total)}</span>
        </div>
      ))}
      {message && <p className="text-xs italic text-brand-700 mt-0.5 break-words">Lời chúc: {message}</p>}
    </li>
  );
}

export default function OrderContents({ order }) {
  return (
    <div className="text-sm">
      <ul className="divide-y divide-slate-100">
        {(order.gift_boxes || []).map((b) => (
          <Line
            key={`b-${b.id}`}
            name={`${b.box_name} ×${b.quantity}`}
            total={b.total_box_price * b.quantity}
            detail={[names(b.items), b.card_name, b.wrap_name].filter(Boolean).join(' · ')}
            message={b.card_message}
          />
        ))}
        {(order.combos || []).map((c) => (
          <Line
            key={`c-${c.id}`}
            name={`${c.combo_name} ×${c.quantity}`}
            total={c.line_total}
            detail={[names(c.items), c.card_name && !(c.upgrades || []).some((u) => u.product_name === c.card_name) && `Thiệp: ${c.card_name}`].filter(Boolean).join(' · ')}
            extras={c.upgrades}
            message={c.card_message}
          />
        ))}
        {(order.items || []).map((i) => (
          <Line key={`p-${i.id}`} name={`${i.product_name} ×${i.quantity}`} total={i.line_total} />
        ))}
      </ul>
      <div className="pt-2.5 border-t border-slate-200 space-y-1 text-slate-600">
        <div className="flex justify-between gap-3"><span>Tạm tính</span><span className="tabular-nums">{formatVND(order.subtotal)}</span></div>
        {Number(order.discount_amount) > 0 && (
          <div className="flex justify-between gap-3 text-emerald-700">
            <span>Giảm giá {order.voucher_code}</span><span className="tabular-nums">-{formatVND(order.discount_amount)}</span>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <span>Phí giao hàng</span>
          <span className="tabular-nums">{Number(order.shipping_fee) > 0 ? formatVND(order.shipping_fee) : 'Miễn phí'}</span>
        </div>
        <div className="flex justify-between items-baseline gap-3 pt-1.5 font-bold text-slate-900">
          <span>Tổng thanh toán</span><span className="text-lg text-brand-700 tabular-nums">{formatVND(order.total_amount)}</span>
        </div>
      </div>
    </div>
  );
}
