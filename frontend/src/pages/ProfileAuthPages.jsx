import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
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
    return 'Chưa kết nối được tới cửa hàng. Kiểm tra mạng rồi thử lại nhé.';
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
  const [mode, setMode] = useState(location.state?.initialMode === 'register' ? 'register' : 'login'); // 'login' | 'register' | 'forgot'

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
  const [deliveryMode, setDeliveryMode] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [expiresLeft, setExpiresLeft] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Forgot Password (2-Step Gmail OTP Reset — FIX-12) states
  const [forgotStep, setForgotStep] = useState('email'); // 'email' | 'reset'
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtpDigits, setForgotOtpDigits] = useState(['', '', '', '', '', '']);
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [showForgotConfirmPassword, setShowForgotConfirmPassword] = useState(false);
  const [forgotDeliveryMode, setForgotDeliveryMode] = useState('');
  const [forgotInfoMessage, setForgotInfoMessage] = useState('');
  const [forgotExpiresLeft, setForgotExpiresLeft] = useState(0);
  const [forgotResendCooldown, setForgotResendCooldown] = useState(0);
  const [loginSuccessMessage, setLoginSuccessMessage] = useState('');

  // Status & double-submit guards
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  const otpRefs = useRef([]);
  const forgotOtpRefs = useRef([]);
  const { login, requestRegisterOtp, resendRegisterOtp, verifyRegisterOtp } = useAuth();
  const navigate = useNavigate();

  // Countdown timers while on Register Step 2 (OTP input)
  useEffect(() => {
    if (mode !== 'register' || registerStep !== 'otp') return undefined;
    const timer = setInterval(() => {
      setExpiresLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, registerStep]);

  // Countdown timers while on Forgot Password Step 2 (OTP + new password)
  useEffect(() => {
    if (mode !== 'forgot' || forgotStep !== 'reset') return undefined;
    const timer = setInterval(() => {
      setForgotExpiresLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setForgotResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, forgotStep]);

  // Auto-focus first OTP input box when entering Register Step 2
  useEffect(() => {
    if (mode === 'register' && registerStep === 'otp') {
      setTimeout(() => {
        otpRefs.current[0]?.focus();
      }, 60);
    }
  }, [mode, registerStep]);

  // Auto-focus first OTP input box when entering Forgot Step 2
  useEffect(() => {
    if (mode === 'forgot' && forgotStep === 'reset') {
      setTimeout(() => {
        forgotOtpRefs.current[0]?.focus();
      }, 60);
    }
  }, [mode, forgotStep]);

  const switchMode = (nextMode, { preserveSuccess = false } = {}) => {
    setMode(nextMode);
    setRegisterStep('form');
    setOtpDigits(['', '', '', '', '', '']);
    setForgotStep('email');
    setForgotOtpDigits(['', '', '', '', '', '']);
    setError('');
    setInfoMessage('');
    setForgotInfoMessage('');
    if (!preserveSuccess) {
      setLoginSuccessMessage('');
    }
  };

  const openForgotMode = () => {
    setForgotEmail((prev) => prev || email.trim().toLowerCase());
    switchMode('forgot');
  };

  const handleOtpInputChange = (digits, setDigits, refs, index, rawValue) => {
    const digitsOnly = String(rawValue || '').replace(/\D/g, '');
    if (!digitsOnly) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    if (digitsOnly.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6 && index + i < 6; i += 1) {
        if (digitsOnly[i]) {
          next[index + i] = digitsOnly[i];
        }
      }
      setDigits(next);
      const focusIdx = Math.min(5, index + digitsOnly.length);
      refs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = digitsOnly[0];
    setDigits(next);
    if (index < 5) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleOtpInputKeyDown = (digits, setDigits, refs, index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      setDigits(next);
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleOtpInputPaste = (setDigits, refs, e) => {
    const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i += 1) {
      next[i] = pasted[i];
    }
    setDigits(next);
    refs.current[Math.min(5, pasted.length)]?.focus();
  };

  const submitLogin = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setLoginSuccessMessage('');

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const u = await login(cleanEmail, password);
      if (u.role === 'admin' || u.role === 'staff') {
        const adminTarget =
          redirectFrom && (redirectFrom.startsWith('/admin') || redirectFrom.startsWith('/profile'))
            ? redirectFrom
            : '/admin?tab=dashboard';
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
      setDeliveryMode(data.delivery_mode || '');
      setExpiresLeft(Number(data.expires_in_seconds || 600));
      setResendCooldown(Number(data.resend_cooldown_seconds || 60));
      setInfoMessage(res?.message || 'Đã gửi mã xác nhận 6 chữ số qua email.');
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

  // FIX-12: Forgot Password Step 1 — request OTP
  const submitForgotRequestOtp = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setForgotInfoMessage('');

    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Vui lòng nhập địa chỉ email hợp lệ đã đăng ký tài khoản.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post('/auth/forgot-password/request-otp', { email: cleanEmail });
      const data = res.data?.data || {};
      setForgotEmail(data.email || cleanEmail);
      setForgotDeliveryMode(data.delivery_mode || '');
      setForgotExpiresLeft(Number(data.expires_in_seconds || 600));
      setForgotResendCooldown(Number(data.resend_cooldown_seconds || 60));
      setForgotInfoMessage(
        res.data?.message || 'Đã gửi mã OTP đặt lại mật khẩu (6 chữ số) tới hộp thư của bạn.'
      );
      setForgotOtpDigits(['', '', '', '', '', '']);
      setForgotNewPassword('');
      setForgotConfirmPassword('');
      setForgotStep('reset');
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể gửi mã đặt lại mật khẩu. Vui lòng thử lại.'));
    } finally {
      setSubmitting(false);
    }
  };

  // FIX-12: Forgot Password Step 2 — resend OTP
  const handleForgotResendOtp = async () => {
    if (resending || forgotResendCooldown > 0) return;
    setError('');
    setResending(true);
    try {
      const res = await api.post('/auth/forgot-password/request-otp', { email: forgotEmail });
      const data = res.data?.data || {};
      setForgotDeliveryMode(data.delivery_mode || forgotDeliveryMode);
      setForgotExpiresLeft(Number(data.expires_in_seconds || 600));
      setForgotResendCooldown(Number(data.resend_cooldown_seconds || 60));
      setForgotInfoMessage(res.data?.message || 'Đã gửi lại mã OTP đặt lại mật khẩu mới.');
      setForgotOtpDigits(['', '', '', '', '', '']);
      forgotOtpRefs.current[0]?.focus();
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể gửi lại mã OTP.'));
    } finally {
      setResending(false);
    }
  };

  // FIX-12: Forgot Password Step 2 — verify OTP & set new password
  const submitForgotReset = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const otpCode = forgotOtpDigits.join('');
    if (!/^\d{6}$/.test(otpCode)) {
      setError('Vui lòng nhập đủ 6 chữ số mã OTP.');
      return;
    }
    if (forgotNewPassword.length < 6) {
      setError('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post('/auth/forgot-password/reset', {
        email: forgotEmail,
        otp_code: otpCode,
        new_password: forgotNewPassword,
      });
      setEmail(forgotEmail);
      setPassword('');
      setForgotNewPassword('');
      setForgotConfirmPassword('');
      setLoginSuccessMessage(
        res.data?.message || 'Đặt lại mật khẩu thành công! Vui lòng đăng nhập bằng mật khẩu mới.'
      );
      switchMode('login', { preserveSuccess: true });
    } catch (err) {
      setError(extractErrorMessage(err, 'Đặt lại mật khẩu thất bại. Vui lòng kiểm tra mã OTP và thử lại.'));
    } finally {
      setSubmitting(false);
    }
  };

  const otpComplete = otpDigits.every((d) => /^\d$/.test(d));
  const forgotOtpComplete = forgotOtpDigits.every((d) => /^\d$/.test(d));

  return (
    <div className="max-w-md mx-auto px-4 py-8 sm:py-12">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm">
        {authReason && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-brand-800 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />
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
            {loginSuccessMessage && (
              <div
                role="status"
                className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{loginSuccessMessage}</span>
              </div>
            )}

            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-600 mb-1">
                Email
              </label>
              <input
                id="login-email"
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
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="login-password" className="block text-xs font-semibold text-slate-600">
                  Mật khẩu
                </label>
                <button
                  type="button"
                  onClick={openForgotMode}
                  className="min-h-[44px] sm:min-h-0 text-xs font-semibold text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 rounded"
                >
                  Quên mật khẩu?
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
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
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {submitting ? 'Đang đăng nhập...' : 'Đăng nhập & Tiếp tục'}
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD STEP INDICATOR */}
        {mode === 'forgot' && (
          <div className="mb-5 space-y-3">
            <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
              <KeyRound className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              <span>Khôi phục mật khẩu qua email</span>
            </div>
            <div className="flex items-center justify-between text-xs font-semibold">
              <div className={`flex items-center gap-1.5 ${forgotStep === 'email' ? 'text-brand-700' : 'text-emerald-700'}`}>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    forgotStep === 'email' ? 'bg-brand-600 text-white' : 'bg-emerald-600 text-white'
                  }`}
                >
                  {forgotStep === 'reset' ? '✓' : '1'}
                </span>
                <span>Nhập email</span>
              </div>
              <div className="flex-1 h-0.5 bg-slate-200 mx-2.5 rounded-full overflow-hidden">
                <div className={`h-full transition-all duration-300 ${forgotStep === 'reset' ? 'w-full bg-brand-600' : 'w-0'}`} />
              </div>
              <div className={`flex items-center gap-1.5 ${forgotStep === 'reset' ? 'text-brand-700' : 'text-slate-500'}`}>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    forgotStep === 'reset' ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  2
                </span>
                <span>OTP & Mật khẩu mới</span>
              </div>
            </div>
          </div>
        )}

        {/* FORGOT PASSWORD STEP 1: ENTER EMAIL */}
        {mode === 'forgot' && forgotStep === 'email' && (
          <form onSubmit={submitForgotRequestOtp} className="space-y-3.5 text-base sm:text-sm">
            <p className="text-xs text-slate-600 leading-relaxed">
              Nhập địa chỉ email đã đăng ký tài khoản GiftCraft. Chúng tôi sẽ gửi mã xác nhận OTP gồm 6 chữ số qua email để bạn đặt lại mật khẩu.
            </p>
            <div>
              <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-600 mb-1">
                Email đã đăng ký *
              </label>
              <input
                id="forgot-email"
                required
                type="email"
                autoComplete="email"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="tenban@gmail.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Mail className="w-4 h-4" aria-hidden="true" />}
              {submitting ? 'Đang gửi mã OTP...' : 'Gửi mã OTP đặt lại mật khẩu'}
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="w-full min-h-[44px] rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Quay lại Đăng nhập
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD STEP 2: 6-DIGIT OTP + NEW PASSWORD */}
        {mode === 'forgot' && forgotStep === 'reset' && (
          <form onSubmit={submitForgotReset} className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-brand-100 text-brand-700 mb-2">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-xs text-slate-600">Nhập mã OTP 6 chữ số đã gửi tới:</p>
              <p className="font-bold text-slate-900 break-all mt-0.5">{forgotEmail}</p>
            </div>

            {forgotInfoMessage && (
              <div
                className={`p-3 rounded-xl border text-xs leading-relaxed ${
                  forgotDeliveryMode === 'dev_console'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {forgotInfoMessage}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 text-center mb-2.5">
                Mã OTP đặt lại mật khẩu (6 chữ số)
              </label>
              <div
                className="flex items-center justify-center gap-1.5 sm:gap-2.5"
                onPaste={(e) => handleOtpInputPaste(setForgotOtpDigits, forgotOtpRefs, e)}
              >
                {forgotOtpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      forgotOtpRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    aria-label={`Chữ số OTP đặt lại mật khẩu thứ ${idx + 1}`}
                    value={digit}
                    onChange={(e) =>
                      handleOtpInputChange(forgotOtpDigits, setForgotOtpDigits, forgotOtpRefs, idx, e.target.value)
                    }
                    onKeyDown={(e) =>
                      handleOtpInputKeyDown(forgotOtpDigits, setForgotOtpDigits, forgotOtpRefs, idx, e)
                    }
                    className="w-10 h-12 sm:w-12 sm:h-14 text-center text-xl font-extrabold text-slate-900 rounded-xl border-2 border-slate-300 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none transition"
                  />
                ))}
              </div>
              <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 px-1">
                <span>
                  {forgotExpiresLeft > 0 ? (
                    <>
                      Hiệu lực còn: <strong className="text-slate-800">{formatTimer(forgotExpiresLeft)}</strong>
                    </>
                  ) : (
                    <span className="text-red-600 font-semibold">Mã đã hết hạn, vui lòng gửi lại</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleForgotResendOtp}
                  disabled={forgotResendCooldown > 0 || resending}
                  className="inline-flex items-center gap-1 min-h-[44px] px-1 font-semibold text-brand-600 hover:underline disabled:text-slate-500 disabled:no-underline disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {resending
                    ? 'Đang gửi...'
                    : forgotResendCooldown > 0
                    ? `Gửi lại (${forgotResendCooldown}s)`
                    : 'Gửi lại mã'}
                </button>
              </div>
            </div>

            <div className="space-y-3 text-base sm:text-sm">
              <div>
                <label htmlFor="forgot-new-password" className="block text-xs font-semibold text-slate-600 mb-1">
                  Mật khẩu mới *
                </label>
                <div className="relative">
                  <input
                    id="forgot-new-password"
                    required
                    minLength={6}
                    type={showForgotPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={forgotNewPassword}
                    onChange={(e) => setForgotNewPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowForgotPassword((v) => !v)}
                    aria-label={showForgotPassword ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                    className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700"
                  >
                    {showForgotPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="forgot-confirm-password" className="block text-xs font-semibold text-slate-600 mb-1">
                  Xác nhận mật khẩu mới *
                </label>
                <div className="relative">
                  <input
                    id="forgot-confirm-password"
                    required
                    minLength={6}
                    type={showForgotConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={forgotConfirmPassword}
                    onChange={(e) => setForgotConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowForgotConfirmPassword((v) => !v)}
                    aria-label={showForgotConfirmPassword ? 'Ẩn xác nhận mật khẩu mới' : 'Hiện xác nhận mật khẩu mới'}
                    className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700"
                  >
                    {showForgotConfirmPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !forgotOtpComplete}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              {submitting ? 'Đang đặt lại mật khẩu...' : 'Xác nhận đổi mật khẩu'}
            </button>

            <button
              type="button"
              onClick={() => {
                setForgotStep('email');
                setError('');
                setForgotInfoMessage('');
              }}
              className="w-full min-h-[44px] rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Quay lại nhập email khác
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
              <div className={`flex items-center gap-1.5 ${registerStep === 'otp' ? 'text-brand-700' : 'text-slate-500'}`}>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    registerStep === 'otp' ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  2
                </span>
                <span>Xác nhận email</span>
              </div>
            </div>
          </div>
        )}

        {/* REGISTER STEP 1: INFO FORM */}
        {mode === 'register' && registerStep === 'form' && (
          <form onSubmit={submitRequestOtp} className="space-y-3.5 text-base sm:text-sm">
            <div>
              <label htmlFor="register-name" className="block text-xs font-semibold text-slate-600 mb-1">Họ và tên *</label>
              <input
                id="register-name"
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
              <label htmlFor="register-phone" className="block text-xs font-semibold text-slate-600 mb-1">Số điện thoại *</label>
              <input
                id="register-phone"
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
              <label htmlFor="register-email" className="block text-xs font-semibold text-slate-600 mb-1">Email nhận mã xác nhận *</label>
              <input
                id="register-email"
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tenban@gmail.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:border-brand-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-brand-500 shrink-0" aria-hidden="true" />
                Mã xác nhận 6 chữ số sẽ được gửi tới email này.
              </p>
            </div>

            <div>
              <label htmlFor="register-password" className="block text-xs font-semibold text-slate-600 mb-1">Mật khẩu *</label>
              <div className="relative">
                <input
                  id="register-password"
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
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="register-confirm-password" className="block text-xs font-semibold text-slate-600 mb-1">Xác nhận mật khẩu *</label>
              <div className="relative">
                <input
                  id="register-confirm-password"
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
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-700"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Mail className="w-4 h-4" aria-hidden="true" />}
              {submitting ? 'Đang gửi mã xác nhận...' : 'Gửi mã xác nhận qua email'}
            </button>
          </form>
        )}

        {/* REGISTER STEP 2: 6-DIGIT OTP VERIFICATION */}
        {mode === 'register' && registerStep === 'otp' && (
          <form onSubmit={submitVerifyOtp} className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-brand-100 text-brand-700 mb-2">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-xs text-slate-600">Nhập mã xác nhận 6 chữ số đã gửi tới:</p>
              <p className="font-bold text-slate-900 break-all mt-0.5">{pendingEmail}</p>
            </div>

            {infoMessage && (
              <div
                className={`p-3 rounded-xl border text-xs leading-relaxed ${
                  deliveryMode === 'dev_console'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {infoMessage}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 text-center mb-2.5">
                Mã xác nhận (6 chữ số)
              </label>
              <div
                className="flex items-center justify-center gap-1.5 sm:gap-2.5"
                onPaste={(e) => handleOtpInputPaste(setOtpDigits, otpRefs, e)}
              >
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
                    onChange={(e) => handleOtpInputChange(otpDigits, setOtpDigits, otpRefs, idx, e.target.value)}
                    onKeyDown={(e) => handleOtpInputKeyDown(otpDigits, setOtpDigits, otpRefs, idx, e)}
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
                  className="inline-flex items-center gap-1 min-h-[44px] px-1 font-semibold text-brand-600 hover:underline disabled:text-slate-500 disabled:no-underline disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {resending
                    ? 'Đang gửi...'
                    : resendCooldown > 0
                    ? `Gửi lại (${resendCooldown}s)`
                    : 'Gửi lại mã'}
                </button>
              </div>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !otpComplete}
              className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              {submitting ? 'Đang xác thực...' : 'Xác nhận & Tạo tài khoản'}
            </button>

            <button
              type="button"
              onClick={() => {
                setRegisterStep('form');
                setError('');
                setInfoMessage('');
              }}
              className="w-full min-h-[44px] rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Quay lại sửa thông tin
            </button>
          </form>
        )}

        <div className="mt-4 pt-3 border-t border-slate-100 text-center text-xs text-slate-600">
          {mode === 'login' ? (
            <>
              Chưa có tài khoản GiftCraft?{' '}
              <button type="button" onClick={() => switchMode('register')} className="min-h-[44px] sm:min-h-0 text-brand-600 font-bold hover:underline">
                Đăng ký ngay tại đây
              </button>
            </>
          ) : (
            <>
              Đã có tài khoản?{' '}
              <button type="button" onClick={() => switchMode('login')} className="min-h-[44px] sm:min-h-0 text-brand-600 font-bold hover:underline">
                Quay lại Đăng nhập
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
