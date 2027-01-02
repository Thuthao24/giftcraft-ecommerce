import React, { useState } from 'react';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Loader2,
  Mail,
  PackagePlus,
  Send,
  X,
} from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { getOrderStatusMeta } from '../../utils/labels';
import AlertCenter from './AlertCenter';
import SalesInsights from './SalesInsights';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip);

const STATUS_CHART_OPTIONS = {
  scales: {
    y: { beginAtZero: true, ticks: { precision: 0 } },
    x: { grid: { display: false } },
  },
};

export function SmtpCheckModal({ open, onClose, smtpConfigured, mailLikelyBlocked, onStatusUpdate }) {
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState(null);

  if (!open) return null;

  const runSmtpTest = async (e, sendEmail = false) => {
    if (e) e.preventDefault();
    if (smtpTesting) return;
    setSmtpTesting(true);
    setSmtpResult(null);
    try {
      const payload = sendEmail && smtpTestEmail.trim() ? { test_email: smtpTestEmail.trim() } : {};
      const res = await api.post('/auth/admin/test-smtp', payload);
      setSmtpResult({
        ok: true,
        message: res.data?.message || 'Kết nối gửi thư thành công.',
        data: res.data?.data || null,
      });
      onStatusUpdate?.({ configured: true, likelyBlocked: false });
    } catch (e2) {
      setSmtpResult({
        ok: false,
        message: e2.response?.data?.message || e2.message || 'Kiểm tra gửi thư thất bại.',
      });
    } finally {
      setSmtpTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Kiểm tra gửi thư"
    >
      <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-brand-600" aria-hidden="true" /> Kiểm tra gửi thư
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Kiểm tra web có gửi được mã xác nhận và thư báo đơn cho khách không.
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={() => {
              setSmtpResult(null);
              onClose();
            }}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 space-y-1">
          <div>
            Trạng thái cấu hình:{' '}
            <strong className={smtpConfigured && !mailLikelyBlocked ? 'text-emerald-700' : 'text-amber-700'}>
              {mailLikelyBlocked
                ? 'Đang dùng Gmail, đường này bị gói máy chủ miễn phí chặn. Hãy chuyển sang Google Apps Script hoặc Brevo.'
                : smtpConfigured
                  ? 'Đã cấu hình gửi thư'
                  : 'Chưa cấu hình gửi thư, khách chưa đăng ký được'}
            </strong>
          </div>
          <div className="text-[11px] text-slate-500">
            Lưu ý: Khách cần nhận được thư chứa mã 6 chữ số ở bước <strong>Đăng ký / Quên mật khẩu</strong>.
          </div>
        </div>

        <form onSubmit={(e) => runSmtpTest(e, true)} className="space-y-3">
          <div>
            <label htmlFor="smtp-test-email" className="block font-semibold text-slate-700 mb-1">
              Địa chỉ email nhận thư thử (tùy chọn)
            </label>
            <input
              id="smtp-test-email"
              type="email"
              value={smtpTestEmail}
              onChange={(e) => setSmtpTestEmail(e.target.value)}
              placeholder="nhap_email_nhan@gmail.com"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-brand-500"
            />
          </div>

          {smtpResult && (
            <div
              className={`p-3 rounded-xl border text-xs leading-relaxed ${
                smtpResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <div className="font-semibold">{smtpResult.message}</div>
              {Boolean(smtpResult.data?.port_used && smtpResult.data?.host) && (
                <div className="text-[11px] mt-1 opacity-80">
                  Cổng SMTP sử dụng: {smtpResult.data.host}:{smtpResult.data.port_used}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              disabled={smtpTesting}
              onClick={() => runSmtpTest(null, false)}
              className="flex-1 py-2.5 px-3 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
              Kiểm tra kết nối
            </button>
            <button
              type="submit"
              disabled={smtpTesting || !smtpTestEmail.trim()}
              className="flex-1 py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" aria-hidden="true" />}
              Gửi email thử
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function DashboardTab({
  dash,
  actionCounts,
  simToggle,
  dateBasis,
  onDateBasisChange,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
  onFilter,
  onOpenAlert,
  onOpenOrderQueue,
  onOpenStockModal,
}) {
  if (!dash) return null;

  const summary = dash.summary || {};
  const netProductRevenue = Number(summary.net_product_revenue ?? summary.realized_revenue ?? 0);
  const shippingCollected = Number(summary.shipping_collected ?? 0);
  const shippingSubsidyTotal = Number(summary.shipping_subsidy_total ?? 0);
  const grossProfit = Number(summary.gross_profit ?? 0);
  const estimatedCogs = Number(summary.estimated_cogs ?? 0);
  const actualRefundedAmount = Number(summary.actual_refunded_amount ?? summary.refunded_amount ?? 0);
  const pendingRefundCount = Number(summary.pending_refund_count ?? 0);
  const pendingRefundAmount = Number(summary.pending_refund_amount ?? 0);

  const chartData = {
    labels: (dash.orders_by_status || []).map((x) => getOrderStatusMeta(x.status).label),
    datasets: [
      {
        label: 'Số lượng đơn hàng',
        data: (dash.orders_by_status || []).map((x) => Number(x.count)),
        backgroundColor: '#e11d48',
        borderRadius: 6,
      },
    ],
  };

  return (
    <div className="space-y-6">
      <AlertCenter counts={actionCounts} onOpen={onOpenAlert} />

      {/* FIX-01 & FIX-10 Control Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          {simToggle}
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dash-date-basis" className="font-semibold text-slate-600 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
              <span>Mốc lọc ngày:</span>
            </label>
            <select
              id="dash-date-basis"
              value={dateBasis}
              onChange={(e) => onDateBasisChange(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
            >
              <option value="completed">Theo ngày hoàn thành</option>
              <option value="created">Theo ngày đặt đơn</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="dash-date-from" className="block font-semibold text-slate-600 mb-1">Từ ngày</label>
            <input
              id="dash-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => onDateFromChange(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300"
            />
          </div>
          <div>
            <label htmlFor="dash-date-to" className="block font-semibold text-slate-600 mb-1">Đến ngày</label>
            <input
              id="dash-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => onDateToChange(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300"
            />
          </div>
          <button
            type="button"
            onClick={() => onFilter({ from: dateFrom, to: dateTo })}
            className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 min-h-[38px]"
          >
            Lọc báo cáo
          </button>
          <button
            type="button"
            onClick={() => {
              onDateFromChange('');
              onDateToChange('');
              onFilter({ from: '', to: '' });
            }}
            className="px-3 py-2 rounded-xl border border-slate-300 font-semibold hover:bg-slate-50 min-h-[38px]"
          >
            Đặt lại
          </button>
        </div>
      </div>

      {/* FIX-10: Standardized Accounting KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
          <div className="text-xs font-semibold text-slate-500">Doanh thu bán hàng thuần</div>
          <div className="text-lg sm:text-xl font-extrabold text-brand-700 mt-1 tabular-nums">
            {formatVND(netProductRevenue)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {summary.completed_orders ?? 0} đơn hoàn thành · Đã trừ voucher
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
          <div className="text-xs font-semibold text-slate-500">Phí vận chuyển thu hộ</div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {formatVND(shippingCollected)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Phí ship khách trả trên đơn hoàn thành
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-amber-200">
          <div className="text-xs font-semibold text-amber-700">Trợ giá Freeship</div>
          <div className="text-lg sm:text-xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {formatVND(shippingSubsidyTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Chi phí cửa hàng hỗ trợ miễn phí ship
          </div>
        </div>

        <div
          className={`bg-white p-4 sm:p-5 rounded-2xl border ${
            grossProfit < 0 ? 'border-red-300 bg-red-50/30' : 'border-emerald-200'
          }`}
        >
          <div
            className={`text-xs font-semibold ${
              grossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            Lợi nhuận gộp thực tế
          </div>
          <div
            className={`text-lg sm:text-xl font-extrabold mt-1 tabular-nums ${
              grossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatVND(grossProfit)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Đã trừ giá vốn ({formatVND(estimatedCogs)}) &amp; trợ giá ship ({formatVND(shippingSubsidyTotal)})
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
          <div className="text-xs font-semibold text-slate-500">Tiền thực hoàn</div>
          <div className="text-lg sm:text-xl font-extrabold text-teal-700 mt-1 tabular-nums">
            {formatVND(actualRefundedAmount)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {Number(summary.partial_refunded_amount) > 0
              ? `Trong đó hoàn một phần: ${formatVND(summary.partial_refunded_amount)}`
              : 'Tổng tiền đã xác nhận hoàn trả cho khách'}
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
          <div className="text-xs font-semibold text-slate-500">Tổng số đơn hàng</div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {summary.total_orders ?? 0}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Hoàn thành: {summary.completed_orders ?? 0} · Đã hủy: {summary.cancelled_orders ?? 0}
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-red-200">
          <div className="text-xs text-red-600 font-semibold flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Tồn kho dưới ngưỡng
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-red-700 mt-1 tabular-nums">
            {dash.low_stock_count} sản phẩm
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Theo ngưỡng riêng từng sản phẩm &amp; bao bì
          </div>
        </div>

        <div
          className={`p-4 sm:p-5 rounded-2xl border ${
            pendingRefundCount > 0 ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`text-xs font-semibold ${pendingRefundCount > 0 ? 'text-red-700' : 'text-slate-500'}`}>
            Chờ hoàn tiền
          </div>
          <div
            className={`text-lg sm:text-xl font-extrabold mt-1 tabular-nums ${
              pendingRefundCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {pendingRefundCount} đơn
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-2">
            <span>{formatVND(pendingRefundAmount)}</span>
            {pendingRefundCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenOrderQueue('pending_refund')}
                className="font-bold text-red-700 underline"
              >
                Xử lý ngay
              </button>
            )}
          </div>
        </div>
      </div>

      <SalesInsights trend={dash.daily_trend || []} channelMix={dash.channel_mix || {}} summary={summary} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="min-w-0 bg-white p-5 rounded-2xl border border-slate-200">
          <h2 className="font-bold text-slate-900 mb-4">Thống kê đơn hàng theo trạng thái</h2>
          <Bar data={chartData} options={STATUS_CHART_OPTIONS} />
        </div>
        <div className="min-w-0 bg-white p-5 rounded-2xl border border-slate-200 space-y-5">
          <div>
            <h2 className="font-bold text-slate-900 mb-3">Top sản phẩm bán chạy</h2>
            <div className="space-y-1.5 text-xs">
              {(dash.top_products || []).length === 0 ? (
                <p className="text-slate-500">Chưa có dữ liệu đơn hoàn thành trong khoảng lọc này.</p>
              ) : (
                (dash.top_products || []).slice(0, 5).map((tp) => (
                  <div key={tp.product_id} className="flex justify-between gap-2 p-2.5 rounded-xl bg-slate-50">
                    <span className="font-medium text-slate-800 truncate">{tp.product_name}</span>
                    <span className="font-bold text-brand-700 shrink-0 tabular-nums">
                      Đã bán {tp.total_sold} · {formatVND(tp.revenue)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
          <div>
            <h2 className="font-bold text-slate-900 mb-3">Sản phẩm sắp hết hàng (Dưới ngưỡng tồn)</h2>
            <div className="space-y-2 text-sm max-h-64 overflow-y-auto pr-1">
              {(dash.low_stock_products || []).length === 0 ? (
                <p className="text-xs text-slate-500">Tất cả sản phẩm đều đang đủ tồn kho an toàn.</p>
              ) : (
                dash.low_stock_products.map((p) => (
                  <div key={p.id} className="flex justify-between items-center gap-2 p-2.5 rounded-xl bg-red-50/70 border border-red-100">
                    <div className="min-w-0">
                      <span className="font-semibold text-xs sm:text-sm text-slate-900 truncate block">
                        {p.sku} – {p.name}
                      </span>
                      <span className="text-xs text-red-700 font-bold">
                        Tồn: {p.stock} / Ngưỡng: {p.low_stock_threshold ?? 5}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenStockModal(p)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
                    >
                      <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" /> Nhập kho
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
