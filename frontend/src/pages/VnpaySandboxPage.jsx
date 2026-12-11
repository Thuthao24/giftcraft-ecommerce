import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  CreditCard,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Building2,
  Loader2,
  Lock,
} from 'lucide-react';
import api, { formatVND } from '../api/client';

const SANDBOX_BANKS = [
  { code: 'NCB', name: 'Ngân hàng NCB (Thẻ test chuẩn VNPay)' },
  { code: 'VNPAYQR', name: 'Cổng thanh toán VNPAY-QR' },
  { code: 'EXIMBANK', name: 'Ngân hàng Eximbank (ATM nội địa)' },
];

export default function VnpaySandboxPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);

  const txnRef = params.get('vnp_TxnRef') || '';
  const rawAmount = Number(params.get('vnp_Amount') || 0);
  const amountVnd = Math.round(rawAmount / 100);
  const orderInfo = params.get('vnp_OrderInfo') || 'Thanh toan don hang GiftCraft';
  const tmnCode = params.get('vnp_TmnCode') || 'DEMO_TMN_CODE';

  const [bankCode, setBankCode] = useState('NCB');
  const [cardNumber, setCardNumber] = useState('9704198526191432198');
  const [cardHolder, setCardHolder] = useState('NGUYEN VAN A');
  const [issueDate, setIssueDate] = useState('07/15');
  const [otpCode, setOtpCode] = useState('123456');
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);
  const [submittingCode, setSubmittingCode] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const completeTransaction = async (responseCode) => {
    if (submittingCode) return;
    setError('');

    if (responseCode === '00') {
      const cleanCard = cardNumber.replace(/\s+/g, '');
      if (cleanCard.length < 12) {
        setError('Số thẻ test không hợp lệ (dùng thẻ NCB chuẩn: 9704198526191432198).');
        return;
      }
      if (!cardHolder.trim()) {
        setError('Vui lòng nhập tên chủ thẻ (VD: NGUYEN VAN A).');
        return;
      }
      if (!/^\d{6}$/.test(otpCode.trim())) {
        setError('Mã OTP ngân hàng test phải gồm 6 chữ số (VD: 123456).');
        return;
      }
    }

    setSubmittingCode(responseCode);
    try {
      const res = await api.post('/payments/vnpay/sandbox-complete', {
        vnp_TxnRef: txnRef,
        vnp_BankCode: bankCode,
        vnp_ResponseCode: responseCode,
      });
      const returnUrl = res.data?.data?.return_url;
      if (!returnUrl) {
        throw new Error('Không nhận được đường dẫn phản hồi từ máy chủ.');
      }
      navigate(returnUrl, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Không thể xử lý giao dịch VNPay Sandbox.');
      setSubmittingCode('');
    }
  };

  if (!txnRef || amountVnd <= 0) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-4">
          <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">Phiên thanh toán VNPay không hợp lệ</h1>
          <p className="text-sm text-slate-600">
            Thiếu thông tin giao dịch hoặc số tiền thanh toán. Vui lòng quay lại đơn hàng để thanh toán lại.
          </p>
          <Link to="/orders" className="inline-block px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
            Về danh sách đơn hàng
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      {/* Banner */}
      <div className="mb-6 rounded-2xl bg-gradient-to-r from-[#005BAA] to-[#0074D9] text-white p-5 sm:p-6 shadow-md flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-white text-[#005BAA] font-black text-sm tracking-tight">
              VNPAY
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-100 text-[11px] font-bold">
              ĐỒ ÁN THỰC NGHIỆM · SANDBOX MÔ PHỎNG
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold mt-2">Cổng Thanh Toán Thử Nghiệm VNPay Sandbox</h1>
          <p className="text-xs text-blue-100 mt-0.5">
            Xác thực chữ ký bảo mật HMAC-SHA512 thật ở máy chủ · Không trừ tiền thật.
          </p>
        </div>
        <div className="bg-white/15 backdrop-blur rounded-xl px-4 py-2.5 text-center border border-white/20">
          <div className="text-[11px] text-blue-100 flex items-center justify-center gap-1">
            <Clock className="w-3.5 h-3.5" /> Giao dịch hết hạn sau
          </div>
          <div className="text-2xl font-extrabold font-mono tracking-wider mt-0.5">
            {mm}:{ss}
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-5 gap-6 items-start">
        {/* Order & Transaction Summary */}
        <div className="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-sm">
          <div className="font-bold text-slate-900 pb-2 border-b border-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#005BAA]" /> Thông tin đơn hàng
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Đơn vị chấp nhận:</span>
              <span className="font-bold text-slate-900">GiftCraft Vietnam</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Mã website (TMN):</span>
              <span className="font-mono font-semibold text-slate-800">{tmnCode}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Mã giao dịch:</span>
              <span className="font-mono font-bold text-slate-900 break-all text-right">{txnRef}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Nội dung:</span>
              <span className="font-medium text-slate-800 text-right">{orderInfo}</span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Số tiền thanh toán</span>
            <span className="text-xl font-extrabold text-[#005BAA]">{formatVND(amountVnd)}</span>
          </div>

          <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-[11px] text-blue-900 space-y-1">
            <div className="font-bold">Thẻ test chuẩn VNPay Sandbox:</div>
            <div>• Ngân hàng: <strong>NCB</strong></div>
            <div>• Số thẻ: <strong className="font-mono">9704198526191432198</strong></div>
            <div>• Chủ thẻ: <strong>NGUYEN VAN A</strong> · Ngày PH: <strong>07/15</strong></div>
            <div>• Mã OTP: <strong className="font-mono">123456</strong></div>
          </div>
        </div>

        {/* Sandbox Card Form & Result Controls */}
        <div className="md:col-span-3 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
          <div className="font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
            <CreditCard className="w-4 h-4 text-[#005BAA]" /> Thông tin thẻ nội địa / Tài khoản test
          </div>

          <div className="space-y-3 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" /> Ngân hàng thanh toán
              </label>
              <select
                value={bankCode}
                onChange={(e) => setBankCode(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm"
              >
                {SANDBOX_BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Số thẻ</label>
              <input
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Tên chủ thẻ (không dấu)</label>
                <input
                  value={cardHolder}
                  onChange={(e) => setCardHolder(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 uppercase text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Ngày phát hành (MM/YY)</label>
                <input
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mã OTP xác thực ngân hàng (Sandbox)</label>
              <input
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm tracking-widest"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div className="pt-2 space-y-2.5">
            <button
              type="button"
              disabled={Boolean(submittingCode)}
              onClick={() => completeTransaction('00')}
              className="w-full py-3 px-4 rounded-xl bg-[#005BAA] hover:bg-[#004684] text-white font-bold text-sm transition flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {submittingCode === '00' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              Xác nhận Thanh toán thành công (Mã 00)
            </button>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(submittingCode)}
                onClick={() => completeTransaction('24')}
                className="py-2.5 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-semibold text-xs transition flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {submittingCode === '24' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <XCircle className="w-3.5 h-3.5" />}
                Hủy thanh toán (Mã 24)
              </button>
              <button
                type="button"
                disabled={Boolean(submittingCode)}
                onClick={() => completeTransaction('51')}
                className="py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-semibold text-xs transition flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {submittingCode === '51' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                Thẻ không đủ số dư (Mã 51)
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            <span>Mọi callback trả về /payment-result đều được Backend xác thực chữ ký HMAC-SHA512 và đối chiếu số tiền.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
