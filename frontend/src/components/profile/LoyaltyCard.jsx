import React from 'react';
import { Award } from 'lucide-react';
import { formatVND } from '../../api/client';

export default function LoyaltyCard({ stats }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-full bg-rose-50 text-brand-600 inline-flex items-center justify-center shrink-0">
          <Award className="w-6 h-6" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-bold text-slate-900">Hạng {stats.tier}</h2>
          <p className="text-sm text-slate-600">{stats.completed_orders} đơn hoàn thành, tổng {formatVND(stats.total_spent)}</p>
        </div>
      </div>
      {stats.next_tier && (
        <div className="mt-4">
          <div
            role="progressbar"
            aria-label={`Tiến độ lên hạng ${stats.next_tier}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={stats.progress_percent}
            className="h-2 rounded-full bg-slate-100 overflow-hidden"
          >
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${stats.progress_percent}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-600">
            Mua thêm <strong className="text-slate-900">{formatVND(stats.amount_to_next_tier)}</strong> hoặc hoàn thành thêm{' '}
            <strong className="text-slate-900">{stats.orders_to_next_tier} đơn</strong> để lên hạng {stats.next_tier}.
          </p>
        </div>
      )}
    </section>
  );
}
