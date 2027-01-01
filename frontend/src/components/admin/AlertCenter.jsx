import React from 'react';
import { CreditCard, Package, RotateCcw, Star } from 'lucide-react';

// Four queues that need a person; each card opens the list already filtered
export default function AlertCenter({ counts, onOpen }) {
  const groups = [
    { key: 'pending_refund', label: 'Chờ hoàn tiền', Icon: CreditCard, count: counts.pending_refund },
    {
      key: 'returns', label: 'Hàng hoàn, đổi trả', Icon: RotateCcw,
      count: Number(counts.returns || 0) + Number(counts.return_stock_pending || 0),
      detail: counts.return_stock_pending ? `${counts.return_stock_pending} đơn chờ kho nhận lại` : '',
    },
    { key: 'low_ratings', label: 'Đánh giá thấp chưa trả lời', Icon: Star, count: counts.low_ratings },
    { key: 'low_stock', label: 'Sắp hết hàng', Icon: Package, count: counts.low_stock },
  ];
  return (
    <section aria-label="Việc cần xử lý" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {groups.map(({ key, label, Icon, count, detail }) => {
        const waiting = Number(count || 0) > 0;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onOpen(key)}
            className={`p-3.5 rounded-2xl border text-left ${waiting ? 'bg-red-50 border-red-200 hover:border-red-400' : 'bg-white border-slate-200 hover:border-slate-400'}`}
          >
            <span className={`flex items-center gap-1.5 text-xs font-semibold ${waiting ? 'text-red-800' : 'text-slate-600'}`}>
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" /> {label}
            </span>
            <span className="block mt-1 text-xl font-bold text-slate-900 tabular-nums">{Number(count || 0)}</span>
            <span className="block text-xs text-slate-600">{detail || (waiting ? 'Mở danh sách' : 'Không có việc chờ')}</span>
          </button>
        );
      })}
    </section>
  );
}
