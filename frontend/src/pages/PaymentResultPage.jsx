import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2, XCircle, AlertTriangle, Loader2 } from 'lucide-react';
import api, { formatVND } from '../api/client';

export default function PaymentResultPage() {
  const location = useLocation();
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!location.search) {
      setError('Không có tham số giao dịch VNPay.');
      return;
    }
    let cancelled = false;
    api
      .get(`/payments/vnpay/return${location.search}`)
      .then((r) => {
        if (!cancelled) setResult(r.data.data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.response?.data?.message || 'Xác thực giao dịch thất bại.');
      });
    return () => {
      cancelled = true;
    };
  }, [location.search]);

  return (
    <div className="max-w-xl mx-auto px-4 py-16">
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm">
        {error ? (
          <>
            <XCircle className="w-14 h-14 text-red-500 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">Lỗi xác thực thanh toán</h1>
            <p className="text-sm text-slate-600 mt-2">{error}</p>
          </>
        ) : !result ? (
          <div className="py-4 space-y-3">
            <Loader2 className="w-10 h-10 text-brand-600 animate-spin mx-auto" />
            <p className="text-slate-600 text-sm font-medium">Đang xác thực chữ ký HMAC-SHA512 từ VNPay Sandbox...</p>
          </div>
        ) : result.late_payment_needs_refund ? (
          <>
            <AlertTriangle className="w-14 h-14 text-amber-500 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">Đơn hàng đã hủy trước khi hoàn tất thanh toán</h1>
            <p className="text-sm text-slate-600 mt-2">
              Đơn hàng <strong>{result.order.order_code}</strong> đã đóng trước khi nhận phản hồi VNPay. Hệ thống đã ghi nhận đối soát hoàn tiền tự động.
            </p>
          </>
        ) : result.payment_status === 'SUCCESS' ? (
          <>
            <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">Thanh toán VNPay thành công!</h1>
            <p className="text-sm text-slate-600 mt-2">
              Mã đơn: <strong>{result.order.order_code}</strong> · Tổng thanh toán:{' '}
              <strong className="text-emerald-700">{formatVND(result.order.total_amount)}</strong>
            </p>
            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 mt-4 inline-block">
              Đơn hàng đã tự động chuyển sang trạng thái <strong>Đã xác nhận</strong> &amp; <strong>Đã thanh toán</strong>.
            </p>
          </>
        ) : (
          <>
            <XCircle className="w-14 h-14 text-red-500 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900 mt-4">Thanh toán thất bại hoặc bị hủy</h1>
            <p className="text-sm text-slate-600 mt-2">
              Đơn hàng <strong>{result.order.order_code}</strong> đã chuyển sang trạng thái <strong>Thanh toán lỗi</strong> và hệ thống đã tự động hoàn kho từng sản phẩm + hoàn lượt voucher.
            </p>
          </>
        )}
        <div className="mt-6 flex justify-center gap-3 flex-wrap">
          <Link to="/orders" className="px-6 py-2.5 rounded-xl bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 transition">
            Xem đơn hàng của tôi
          </Link>
          <Link to="/" className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition">
            Về trang chủ
          </Link>
        </div>
      </div>
    </div>
  );
}
