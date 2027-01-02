import React, { useEffect, useRef, useState } from 'react';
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
  RotateCcw,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useReorder } from '../hooks/useReorder';

const SANDBOX_BANKS = [
  { code: 'NCB', name: 'Ngân hàng NCB (Thẻ test chuẩn VNPay)' },
  { code: 'VNPAYQR', name: 'Cổng thanh toán VNPAY-QR' },
  { code: 'EXIMBANK', name: 'Ngân hàng Eximbank (ATM nội địa)' },
];

export default function VnpaySandboxPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const reorder = useReorder();
  const params = new URLSearchParams(location.search);

  const txnRef = params.get('vnp_TxnRef') || '';
  const rawAmount = Number(params.get('vnp_Amount') || 0);
  const urlAmountVnd = Math.round(rawAmount / 100);
  const orderInfo = params.get('vnp_OrderInfo') || 'Thanh toan don hang GiftCraft';
  const tmnCode = params.get('vnp_TmnCode') || 'DEMO_TMN_CODE';

  const [bankCode, setBankCode] = useState('NCB');
  const [cardNumber, setCardNumber] = useState('9704198526191432198');
  const [cardHolder, setCardHolder] = useState('NGUYEN VAN A');
  const [issueDate, setIssueDate] = useState('07/15');
  const [otpCode, setOtpCode] = useState('123456');

  const [sessionLoading, setSessionLoading] = useState(Boolean(txnRef));
  const [sessionInfo, setSessionInfo] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const expiresAtMsRef = useRef(null);

  const [submittingCode, setSubmittingCode] = useState('');
  const [reordering, setReordering] = useState(false);
  const [error, setError] = useState('');
  const [authRequired, setAuthRequired] = useState(null);

  const authPromptFor = (status) => ({
    status,
    message:
      status === 403
        ? 'Tài khoản hiện tại không phải chủ đơn hàng này. Vui lòng đăng nhập đúng tài khoản đã đặt đơn để tiếp tục thanh toán.'
        : 'Vui lòng đăng nhập bằng tài khoản đã đặt đơn hàng này để tiếp tục thanh toán VNPay.',
  });

  useEffect(() => {
    if (!txnRef) {
      setSessionLoading(false);
      return undefined;
    }
    let cancelled = false;
    setSessionLoading(true);
    setAuthRequired(null);
    setError('');
    api
      .get(`/payments/vnpay/session/${encodeURIComponent(txnRef)}`)
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data || {};
        setSessionInfo(data);
        const closedByStatus = Boolean(data.order_status && data.order_status !== 'PENDING_PAYMENT');
        const remaining = data.is_expired || closedByStatus
          ? 0
          : Math.max(0, Math.floor(Number(data.remaining_seconds ?? 0)));
        const parsedExpires = data.expires_at ? Date.parse(data.expires_at) : NaN;
        expiresAtMsRef.current =
          remaining <= 0
            ? Date.now()
            : !Number.isNaN(parsedExpires)
              ? parsedExpires
              : Date.now() + remaining * 1000;
        setSecondsLeft(remaining);
      })
      .catch((err) => {
        if (cancelled) return;
        const status = err.response?.status;
        if (status === 401 || status === 403) {
          setAuthRequired(authPromptFor(status));
          return;
        }
        setError(err.response?.data?.message || 'Không thể tải trạng thái phiên thanh toán VNPay.');
        expiresAtMsRef.current = Date.now();
        setSecondsLeft(0);
        setSessionInfo({ is_expired: true });
      })
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [txnRef, user?.id]);

  useEffect(() => {
    if (sessionLoading || expiresAtMsRef.current === null) return undefined;
    const syncRemaining = () => {
      const next = Math.max(0, Math.ceil((expiresAtMsRef.current - Date.now()) / 1000));
      setSecondsLeft(next);
    };
    syncRemaining();
    const timer = setInterval(syncRemaining, 1000);
    return () => clearInterval(timer);
  }, [sessionLoading, sessionInfo]);

  const amountVnd = urlAmountVnd > 0 ? urlAmountVnd : Number(sessionInfo?.amount || 0);
  const isClosedByStatus = Boolean(sessionInfo?.order_status && sessionInfo.order_status !== 'PENDING_PAYMENT');
  const isExpired = !sessionLoading && (Boolean(sessionInfo?.is_expired) || isClosedByStatus || secondsLeft <= 0);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const completeTransaction = async (responseCode) => {
    if (submittingCode || isExpired || sessionLoading) return;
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
      const status = err.response?.status;
      if (status === 401 || status === 403) {
        setAuthRequired(authPromptFor(status));
        setSubmittingCode('');
        return;
      }
      const msg = err.response?.data?.message || 'Không thể xử lý giao dịch VNPay. Kiểm tra mạng rồi thử lại nhé.';
      setError(msg);
      if (status === 400) {
        setSecondsLeft(0);
        setSessionInfo((prev) => ({ ...(prev || {}), is_expired: true }));
      }
      setSubmittingCode('');
    }
  };

  const handleSwitchAccount = async () => {
    const authState = {
      from: location.pathname + location.search,
      reason: authRequired?.message || 'Vui lòng đăng nhập bằng tài khoản chủ đơn hàng để thanh toán.',
    };
    if (user) await logout();
    navigate('/auth', { state: authState });
  };

  const handleReorderExpired = async () => {
    if (!sessionInfo?.order_id || reordering) return;
    setReordering(true);
    setError('');
    try {
      await reorder(sessionInfo.order_id);
    } catch (err) {
      setError(err.message);
      setReordering(false);
    }
  };

  if (authRequired) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-4">
          <Lock className="w-12 h-12 text-brand-600 mx-auto" aria-hidden="true" />
          <h1 className="text-xl font-bold text-slate-900">
            {authRequired.status === 403
              ? 'Không có quyền truy cập phiên thanh toán'
              : 'Vui lòng đăng nhập để thanh toán'}
          </h1>
          <p className="text-sm text-slate-600">{authRequired.message}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleSwitchAccount}
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 transition-colors"
            >
              {authRequired.status === 403 ? 'Đăng nhập bằng tài khoản khác' : 'Đăng nhập ngay'}
            </button>
            <Link
              to="/orders"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
            >
              Về đơn hàng của tôi
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!txnRef || (!sessionLoading && amountVnd <= 0)) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-4">
          <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto" aria-hidden="true" />
          <h1 className="text-xl font-bold text-slate-900">Phiên thanh toán VNPay không hợp lệ</h1>
          <p className="text-sm text-slate-600">
            Thiếu thông tin giao dịch hoặc số tiền thanh toán. Vui lòng quay lại đơn hàng để thanh toán lại.
          </p>
          <Link to="/orders" className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 transition-colors">
            Về danh sách đơn hàng
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-8">
      {/* Banner */}
      <div className="mb-6 rounded-2xl bg-gradient-to-r from-[#005BAA] to-[#0074D9] text-white p-5 sm:p-6 shadow-md flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-white text-[#005BAA] font-black text-sm tracking-tight">
              VNPAY
            </span>
            {sessionInfo?.order_code && (
              <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-white text-[11px] font-semibold">
                Đơn {sessionInfo.order_code}
              </span>
            )}
          </div>
          <h1 className="text-lg sm:text-xl font-bold mt-2">Cổng Thanh Toán VNPay</h1>
          <p className="text-xs text-blue-100 mt-0.5">
            Môi trường thanh toán thử nghiệm VNPay Sandbox — Không trừ tiền thật
          </p>
        </div>
        <div
          className={`backdrop-blur rounded-xl px-4 py-2.5 text-center border shrink-0 ${
            isExpired
              ? 'bg-red-500/25 border-red-200/50'
              : 'bg-white/15 border-white/20'
          }`}
          aria-live="polite"
        >
          <div className="text-[11px] text-blue-100 flex items-center justify-center gap-1">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            {isExpired ? 'Phiên đã hết hạn' : 'Giao dịch hết hạn sau'}
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums tracking-wider mt-0.5">
            {sessionLoading ? '--:--' : `${mm}:${ss}`}
          </div>
        </div>
      </div>

      {/* Expired / Closed Payment Notice */}
      {isExpired && (
        <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-4 sm:p-5 text-red-900 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <h2 className="font-bold text-sm sm:text-base">
                {sessionInfo?.order_status && sessionInfo.order_status !== 'PENDING_PAYMENT'
                  ? 'Đơn hàng này không còn ở trạng thái chờ thanh toán'
                  : 'Phiên thanh toán VNPay (15 phút) đã hết hạn'}
              </h2>
              <p className="text-xs sm:text-sm text-red-800">
                Bạn chưa bị trừ tiền ở lần thanh toán này. Mở Đơn hàng để xem đơn còn được giữ hay không, hoặc đưa lại các món vào giỏ để đặt đơn mới.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Link
              to="/orders"
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Xem đơn hàng
            </Link>
            {sessionInfo?.order_id && (
              <button
                type="button"
                disabled={reordering}
                onClick={handleReorderExpired}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-rose-50 border border-rose-300 text-brand-700 text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {reordering ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                )}
                Đưa lại vào giỏ hàng
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-5 gap-6 items-start">
        {/* Order & Transaction Summary */}
        <div className="min-w-0 md:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-sm">
          <div className="font-bold text-slate-900 pb-2 border-b border-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#005BAA]" aria-hidden="true" /> Thông tin đơn hàng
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

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">Số tiền thanh toán</span>
            <span className="text-xl font-extrabold text-[#005BAA] tabular-nums">{formatVND(amountVnd)}</span>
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
        <div className="min-w-0 md:col-span-3 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
          <div className="font-bold text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-100">
            <CreditCard className="w-4 h-4 text-[#005BAA]" aria-hidden="true" /> Thông tin thẻ nội địa / Tài khoản test
          </div>

          <div className="space-y-3 text-sm">
            <div>
              <label htmlFor="vnpay-bank" className="text-xs font-semibold text-slate-600 mb-1 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" aria-hidden="true" /> Ngân hàng thanh toán
              </label>
              <select
                id="vnpay-bank"
                value={bankCode}
                disabled={isExpired}
                onChange={(e) => setBankCode(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm disabled:bg-slate-100 disabled:text-slate-500"
              >
                {SANDBOX_BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vnpay-card" className="block text-xs font-semibold text-slate-600 mb-1">Số thẻ</label>
              <input
                id="vnpay-card"
                value={cardNumber}
                disabled={isExpired}
                onChange={(e) => setCardNumber(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="vnpay-holder" className="block text-xs font-semibold text-slate-600 mb-1">Tên chủ thẻ (không dấu)</label>
                <input
                  id="vnpay-holder"
                  value={cardHolder}
                  disabled={isExpired}
                  onChange={(e) => setCardHolder(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 uppercase text-sm disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div>
                <label htmlFor="vnpay-issue" className="block text-xs font-semibold text-slate-600 mb-1">Ngày phát hành (MM/YY)</label>
                <input
                  id="vnpay-issue"
                  value={issueDate}
                  disabled={isExpired}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="vnpay-otp" className="block text-xs font-semibold text-slate-600 mb-1">Mã OTP xác thực ngân hàng</label>
              <input
                id="vnpay-otp"
                inputMode="numeric"
                value={otpCode}
                disabled={isExpired}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm tracking-widest disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div className="pt-2 space-y-2.5">
            <button
              type="button"
              disabled={Boolean(submittingCode) || sessionLoading || isExpired}
              onClick={() => completeTransaction('00')}
              className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-[#005BAA] hover:bg-[#004684] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submittingCode === '00' || sessionLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              )}
              Xác nhận Thanh toán thành công (Mã 00)
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(submittingCode) || sessionLoading || isExpired}
                onClick={() => completeTransaction('24')}
                className="min-h-[44px] py-2.5 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submittingCode === '24' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <XCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                Hủy thanh toán (Mã 24)
              </button>
              <button
                type="button"
                disabled={Boolean(submittingCode) || sessionLoading || isExpired}
                onClick={() => completeTransaction('51')}
                className="min-h-[44px] py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submittingCode === '51' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
                Thẻ không đủ số dư (Mã 51)
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Cửa hàng đối chiếu mã giao dịch và số tiền trước khi ghi nhận đơn đã thanh toán.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
