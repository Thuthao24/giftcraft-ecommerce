import React, { useState } from 'react';
import { Line } from 'react-chartjs-2';
import { formatVND } from '../../api/client';
import { formatDay } from '../../utils/delivery';

const CHANNELS = [
  { key: 'custom_box', label: 'Hộp tự thiết kế' },
  { key: 'combo', label: 'Hộp có sẵn' },
  { key: 'single', label: 'Quà lẻ' },
];
const shortMoney = (v) => (v >= 1000000 ? `${(v / 1000000).toLocaleString('vi-VN')}tr` : `${Math.round(v / 1000)}k`);
const LINE_COLOR = '#e11d48';

export default function SalesInsights({ trend, channelMix, summary }) {
  const [asTable, setAsTable] = useState(false);
  const channels = CHANNELS.map((c) => ({ ...c, revenue: Number(channelMix?.[c.key]?.revenue || 0), quantity: Number(channelMix?.[c.key]?.quantity || 0) }));
  const channelTotal = channels.reduce((sum, c) => sum + c.revenue, 0);
  const percent = (v) => `${Number(v || 0).toLocaleString('vi-VN')}%`;
  const stats = [
    ['Giá trị trung bình mỗi đơn', formatVND(summary.aov || 0)],
    ['Tỷ lệ hủy', percent(summary.cancel_rate)],
    ['Tỷ lệ đổi trả', percent(summary.return_rate)],
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <section className="min-w-0 lg:col-span-2 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
          <h2 className="font-bold text-slate-900">Doanh thu theo ngày</h2>
          <button type="button" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)} className="min-h-[40px] text-xs font-semibold text-brand-700 hover:underline">
            {asTable ? 'Xem biểu đồ' : 'Xem dạng bảng'}
          </button>
        </div>
        {asTable ? (
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="sticky top-0 bg-white text-slate-600"><tr><th className="py-2">Ngày</th><th className="py-2 text-right">Số đơn</th><th className="py-2 text-right">Doanh thu</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {trend.map((d) => (
                  <tr key={d.date}><td className="py-1.5">{formatDay(d.date)}</td><td className="text-right">{d.orders}</td><td className="text-right">{formatVND(d.net_revenue)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="h-64">
            <Line
              aria-label="Biểu đồ đường doanh thu theo ngày"
              data={{
                labels: trend.map((d) => formatDay(d.date).slice(0, 5)),
                datasets: [{
                  data: trend.map((d) => Number(d.net_revenue)),
                  borderColor: LINE_COLOR, backgroundColor: LINE_COLOR, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 16,
                }],
              }}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                  legend: { display: false },
                  tooltip: {
                    displayColors: false,
                    callbacks: {
                      title: ([p]) => formatDay(trend[p.dataIndex].date),
                      label: (p) => [formatVND(p.parsed.y), `${trend[p.dataIndex].orders} đơn`],
                    },
                  },
                },
                scales: {
                  x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } },
                  y: { beginAtZero: true, suggestedMax: 100000, border: { display: false }, grid: { color: '#f1f5f9' }, ticks: { maxTicksLimit: 5, callback: shortMoney } },
                },
              }}
            />
          </div>
        )}
      </section>

      <section className="min-w-0 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 space-y-5">
        <dl className="space-y-2 text-sm">
          {stats.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-slate-600">{label}</dt><dd className="font-bold text-slate-900 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div>
          <h2 className="font-bold text-slate-900 mb-3">Khách mua theo cách nào</h2>
          <ul className="space-y-3 text-xs">
            {channels.map((c) => {
              const share = channelTotal ? Math.round((c.revenue / channelTotal) * 100) : 0;
              return (
                <li key={c.key}>
                  <div className="flex justify-between gap-2"><span className="font-semibold text-slate-800">{c.label}</span><span className="tabular-nums text-slate-600">{c.quantity} phần, {share}%</span></div>
                  <div className="mt-1 h-2 rounded-r bg-slate-100"><div className="h-full rounded-r" style={{ width: `${share}%`, backgroundColor: LINE_COLOR }} /></div>
                  <div className="mt-0.5 tabular-nums text-slate-600">{formatVND(c.revenue)}</div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </div>
  );
}
