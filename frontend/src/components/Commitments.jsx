import React from 'react';
import { Gift, RotateCcw, Truck } from 'lucide-react';

const ITEMS = [
  { Icon: Gift, text: 'Kiểm tra từng món trước khi đóng gói' },
  { Icon: Truck, text: 'Đóng gói chống sốc, giao quà ẩn giá được' },
  { Icon: RotateCcw, text: 'Đổi trả khi hàng lỗi, vỡ hoặc giao nhầm' },
];

export default function Commitments() {
  return (
    <ul className="grid sm:grid-cols-3 gap-2 text-xs text-slate-600">
      {ITEMS.map(({ Icon, text }) => (
        <li key={text} className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100">
          <Icon className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" /> {text}
        </li>
      ))}
    </ul>
  );
}
