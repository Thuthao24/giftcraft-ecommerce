import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../api/client';

function extractErrorMessage(err, fallback = 'Thao tác thất bại. Vui lòng thử lại.') {
  if (err?.response?.data?.message) {
    return err.response.data.message;
  }
  if (!err?.response) {
    return 'Không thể kết nối tới máy chủ Backend. Vui lòng kiểm tra Backend đang chạy và thử lại.';
  }
  return fallback;
}

function formatTimer(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AuthPage() {
  const location = useLocation();
  const redirectFrom = location.state?.from || '';
  const authReason = location.state?.reason || '';
  const [mode, setMode] = useState(location.state?.initialMode === 'register' ? 'register' : 'login');

  // Shared & Registration Step 1 states (always blank by default)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Registration Step 2 (Gmail OTP Verification) states
  const [registerStep, setRegisterStep] = useState('form'); // 'form' | 'otp'
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [pendingEmail, setPendingEmail] = useState('');
  const [deliveryMode, setDeliveryMode] = useState('gmail_smtp');
  const [infoMessage, setInfoMessage] = useState('');
  const [expiresLeft, setExpiresLeft] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Status & double-submit guards
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  const otpRefs = useRef([]);
  const { login, requestRegisterOtp, resendRegisterOtp, verifyRegisterOtp } = useAuth();
  const navigate = useNavigate();

  // Countdown timers while on Step 2 (OTP input)
  useEffect(() => {
    if (registerStep !== 'otp') return undefined;
    const timer = setInterval(() => {
      setExpiresLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [registerStep]);

  // Auto-focus first OTP input box when entering Step 2
  useEffect(() => {
    if (registerStep === 'otp') {
      setTimeout(() => {
        otpRefs.current[0]?.focus();
      }, 60);
    }
  }, [registerStep]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setRegisterStep('form');
    setOtpDigits(['', '', '', '', '', '']);
    setError('');
    setInfoMessage('');
  };

  const handleOtpChange = (index, rawValue) => {
    const digitsOnly = String(rawValue || '').replace(/\D/g, '');
    if (!digitsOnly) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    // Handle pasting or auto-filling multiple digits into one box
    if (digitsOnly.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6 && index + i < 6; i += 1) {
        if (digitsOnly[i]) {
          next[index + i] = digitsOnly[i];
        }
      }
      setOtpDigits(next);
      const focusIdx = Math.min(5, index + digitsOnly.length);
      otpRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...otpDigits];
    next[index] = digitsOnly[0];
    setOtpDigits(next);
    if (index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      e.preventDefault();
      const next = [...otpDigits];
      next[index - 1] = '';
      setOtpDigits(next);
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e) => {
    const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i += 1) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    otpRefs.current[Math.min(5, pasted.length)]?.focus();
  };

  const submitLogin = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const u = await login(cleanEmail, password);
      if (u.role === 'admin') {
        const adminTarget = redirectFrom && (redirectFrom.startsWith('/admin') || redirectFrom.startsWith('/profile')) ? redirectFrom : '/admin?tab=dashboard';
        navigate(adminTarget, { replace: true });
      } else if (redirectFrom) {
        navigate(redirectFrom, { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Đăng nhập thất bại.'));
    } finally {
      setSubmitting(false);
    }
  };

  const submitRequestOtp = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setInfoMessage('');

    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (cleanName.length < 2) {
      setError('Họ và tên phải có ít nhất 2 ký tự.');
      return;
    }
    const compactPhone = cleanPhone.replace(/[\s.-]/g, '');
    if (!compactPhone) {
      setError('Vui lòng nhập số điện thoại để đăng ký tài khoản.');
      return;
    }
    if (!/^\+?\d{9,15}$/.test(compactPhone) || (compactPhone.startsWith('0') && (compactPhone.length < 10 || compactPhone.length > 11))) {
      setError('Số điện thoại không hợp lệ (cần đúng định dạng 10–11 chữ số, VD: 0912345678).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Địa chỉ email không hợp lệ.');
      return;
    }
    if (password.length < 6) {
      setError('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestRegisterOtp({
        full_name: cleanName,
        email: cleanEmail,
        password,
        phone: cleanPhone,
      });
      const data = res?.data || {};
      setPendingEmail(data.email || cleanEmail);
      setDeliveryMode(data.delivery_mode || 'gmail_smtp');
      setExpiresLeft(Number(data.expires_in_seconds || 600));
      setResendCooldown(Number(data.resend_cooldown_seconds || 60));
      setInfoMessage(res?.message || 'Đã gửi mã xác nhận 6 chữ số qua Gmail.');
      setOtpDigits(['', '', '', '', '', '']);
      setRegisterStep('otp');
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể gửi mã xác nhận. Vui lòng thử lại.'));
    } finally {
      setSubmitting(false);
    }
  };

  const submitVerifyOtp = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const otpCode = otpDigits.join('');
    if (!/^\d{6}$/.test(otpCode)) {
      setError('Vui lòng nhập đủ 6 chữ số mã xác nhận.');
      return;
    }

    setSubmitting(true);
    try {
      await verifyRegisterOtp({ email: pendingEmail, otp_code: otpCode });
      navigate(redirectFrom || '/', { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, 'Xác nhận mã OTP thất bại.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (resending || resendCooldown > 0) return;
    setError('');
    setResending(true);
    try {
      const res = await resendRegisterOtp(pendingEmail);
      const data = res?.data || {};
      setDeliveryMode(data.delivery_mode || deliveryMode);
      setExpiresLeft(Number(data.expires_in_seconds || 600));
      setResendCooldown(Number(data.resend_cooldown_seconds || 60));
      setInfoMessage(res?.message || 'Đã gửi lại mã xác nhận mới.');
      setOtpDigits(['', '', '', '', '', '']);
      otpRefs.current[0]?.focus();
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể gửi lại mã xác nhận.'));
    } finally {
      setResending(false);
    }
  };

  const otpComplete = otpDigits.every((d) => /^\d$/.test(d));

  return (
    <div className="max-w-md mx-auto px-4 py-8 sm:py-12">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm">
        {authReason && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-brand-800 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
            <span>{authReason}</span>
          </div>
        )}

        <div className="flex gap-2 mb-5 bg-slate-100 p-1 rounded-xl text-sm font-semibold">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`flex-1 py-2.5 rounded-lg transition ${mode === 'login' ? 'bg-white shadow text-brand-700' : 'text-slate-600'}`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`flex-1 py-2.5 rounded-lg transition ${mode === 'register' ? 'bg-white shadow text-brand-700' : 'text-slate-600'}`}
          >
            Đăng ký
          </button>
        </div>

        {/* LOGIN FORM */}
        {mode === 'login' && (
          <form onSubmit={submitLogin} className="space-y-3.5 text-base sm:text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Nhập email của bạn"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mật khẩu</label>
              <div className="relative">
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                  className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {submitting ? 'Đang đăng nhập...' : 'Đăng nhập & Tiếp tục'}
            </button>
          </form>
        )}

        {/* REGISTER STEP INDICATOR */}
        {mode === 'register' && (
          <div className="mb-5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <div className={`flex items-center gap-1.5 ${registerStep === 'form' ? 'text-brand-700' : 'text-emerald-700'}`}>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    registerStep === 'form' ? 'bg-brand-600 text-white' : 'bg-emerald-600 text-white'
                  }`}
                >
                  {registerStep === 'otp' ? '✓' : '1'}
                </span>
                <span>Thông tin tài khoản</span>
              </div>
              <div className="flex-1 h-0.5 bg-slate-200 mx-2.5 rounded-full overflow-hidden">
                <div className={`h-full transition-all duration-300 ${registerStep === 'otp' ? 'w-full bg-brand-600' : 'w-0'}`} />
              </div>
              <div className={`flex items-center gap-1.5 ${registerStep === 'otp' ? 'text-brand-700' : 'text-slate-400'}`}>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    registerStep === 'otp' ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  2
                </span>
                <span>Xác nhận Gmail</span>
              </div>
            </div>
          </div>
        )}

        {/* REGISTER STEP 1: INFO FORM */}
        {mode === 'register' && registerStep === 'form' && (
          <form onSubmit={submitRequestOtp} className="space-y-3.5 text-base sm:text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Họ và tên *</label>
              <input
                required
                minLength={2}
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Nguyễn Văn A"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại *</label>
              <input
                required
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="VD: 0912345678"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Địa chỉ Gmail nhận mã xác nhận *</label>
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tenban@gmail.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                Mã xác nhận 6 chữ số sẽ được gửi tới hộp thư Gmail này.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mật khẩu *</label>
              <div className="relative">
                <input
                  required
                  minLength={6}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự"
                  className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Xác nhận mật khẩu *</label>
              <div className="relative">
                <input
                  required
                  minLength={6}
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại mật khẩu"
                  className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  aria-label={showConfirmPassword ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
              {submitting ? 'Đang gửi mã qua Gmail...' : 'Gửi mã xác nhận qua Gmail'}
            </button>
          </form>
        )}

        {/* REGISTER STEP 2: 6-DIGIT OTP VERIFICATION */}
        {mode === 'register' && registerStep === 'otp' && (
          <form onSubmit={submitVerifyOtp} className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-brand-100 text-brand-700 mb-2">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-600">Nhập mã xác nhận 6 chữ số đã gửi tới:</p>
              <p className="font-bold text-slate-900 break-all mt-0.5">{pendingEmail}</p>
            </div>

            {infoMessage && (
              <div
                className={`p-3 rounded-xl border text-xs leading-relaxed ${
                  deliveryMode === 'gmail_smtp'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {infoMessage}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 text-center mb-2.5">
                Mã xác nhận (6 chữ số)
              </label>
              <div className="flex items-center justify-center gap-1.5 sm:gap-2.5" onPaste={handleOtpPaste}>
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    aria-label={`Chữ số OTP thứ ${idx + 1}`}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    className="w-10 h-12 sm:w-12 sm:h-14 text-center text-xl font-extrabold text-slate-900 rounded-xl border-2 border-slate-300 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none transition"
                  />
                ))}
              </div>
              <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 px-1">
                <span>
                  {expiresLeft > 0 ? (
                    <>
                      Hiệu lực còn: <strong className="text-slate-800">{formatTimer(expiresLeft)}</strong>
                    </>
                  ) : (
                    <span className="text-red-600 font-semibold">Mã đã hết hạn, vui lòng gửi lại</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resendCooldown > 0 || resending}
                  className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                  {resending
                    ? 'Đang gửi...'
                    : resendCooldown > 0
                    ? `Gửi lại (${resendCooldown}s)`
                    : 'Gửi lại mã'}
                </button>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !otpComplete}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {submitting ? 'Đang xác thực...' : 'Xác nhận & Tạo tài khoản'}
            </button>

            <button
              type="button"
              onClick={() => {
                setRegisterStep('form');
                setError('');
                setInfoMessage('');
              }}
              className="w-full py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Quay lại sửa thông tin / đổi Gmail
            </button>
          </form>
        )}

        <div className="mt-4 pt-3 border-t border-slate-100 text-center text-xs text-slate-600">
          {mode === 'login' ? (
            <>
              Chưa có tài khoản GiftCraft?{' '}
              <button type="button" onClick={() => switchMode('register')} className="text-brand-600 font-bold hover:underline">
                Đăng ký ngay tại đây
              </button>
            </>
          ) : (
            <>
              Đã có tài khoản?{' '}
              <button type="button" onClick={() => switchMode('login')} className="text-brand-600 font-bold hover:underline">
                Quay lại Đăng nhập
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { user, refreshProfile, updateToken } = useAuth();
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [address, setAddress] = useState(user?.default_address || '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || '');
      setPhone(user.phone || '');
      setAddress(user.default_address || '');
    }
  }, [user]);

  const save = async (e) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      await api.put('/auth/profile', { full_name: fullName, phone, default_address: address });
      await refreshProfile();
      setMsg('Cập nhật thông tin cá nhân thành công.');
    } catch (e2) {
      setErr(extractErrorMessage(e2, 'Cập nhật hồ sơ thất bại.'));
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    if (newPassword.length < 6) {
      setPwErr('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr('Mật khẩu xác nhận không khớp.');
      return;
    }
    try {
      const res = await api.put('/auth/password', { current_password: currentPassword, new_password: newPassword });
      if (res.data?.data?.token) {
        updateToken(res.data.data.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg('Đổi mật khẩu thành công. Các phiên đăng nhập cũ đã được thu hồi.');
    } catch (e2) {
      setPwErr(extractErrorMessage(e2, 'Đổi mật khẩu thất bại.'));
    }
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-8 sm:py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <h1 className="text-xl font-bold text-slate-900 break-all">Hồ sơ cá nhân ({user?.email})</h1>
          {user?.email_verified && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Đã xác thực Gmail
            </span>
          )}
        </div>
        <form onSubmit={save} className="space-y-3 text-base sm:text-sm">
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Họ tên" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Số điện thoại" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          <textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Địa chỉ mặc định" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          {msg && <p className="text-xs text-emerald-600 font-semibold">{msg}</p>}
          {err && <p className="text-xs text-red-600 font-semibold">{err}</p>}
          <button type="submit" className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-brand-600 text-white font-semibold">Lưu thay đổi</button>
        </form>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-4">Đổi mật khẩu</h2>
        <form onSubmit={changePassword} className="space-y-3 text-base sm:text-sm">
          <input required type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Mật khẩu hiện tại" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          <input required type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Mật khẩu mới (>= 6 ký tự)" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          <input required type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Nhập lại mật khẩu mới" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
          {pwMsg && <p className="text-xs text-emerald-600 font-semibold">{pwMsg}</p>}
          {pwErr && <p className="text-xs text-red-600 font-semibold">{pwErr}</p>}
          <button type="submit" className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-900 text-white font-semibold">Cập nhật mật khẩu</button>
        </form>
      </div>
    </div>
  );
}
