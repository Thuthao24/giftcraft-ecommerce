import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Heart, LogOut, Package } from 'lucide-react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { fieldClass, labelClass } from '../components/AddressFields';
import AddressBook from '../components/profile/AddressBook';
import LoyaltyCard from '../components/profile/LoyaltyCard';
import { isShopAccount } from '../utils/adminNav';
import { isValidPhone } from '../utils/recipient';

const cardClass = 'bg-white rounded-2xl border border-slate-200 p-4 sm:p-6';
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

function Feedback({ value }) {
  if (!value) return null;
  return <p role="status" className={`text-xs font-semibold ${value.ok ? 'text-emerald-700' : 'text-red-600'}`}>{value.text}</p>;
}

function PersonalForm({ user, onSaved }) {
  const [form, setForm] = useState({ full_name: user.full_name || '', phone: user.phone || '' });
  const [feedback, setFeedback] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    if (form.phone.trim() && !isValidPhone(form.phone)) {
      setFeedback({ ok: false, text: 'Số điện thoại cần 10–11 chữ số.' });
      return;
    }
    setFeedback(null);
    try {
      await api.put('/auth/profile', form);
      await onSaved();
      setFeedback({ ok: true, text: 'Đã lưu thông tin.' });
    } catch (err) {
      setFeedback({ ok: false, text: messageOf(err, 'Chưa lưu được thông tin. Vui lòng thử lại.') });
    }
  };

  return (
    <form onSubmit={save} className={`${cardClass} space-y-3`}>
      <h2 className="font-bold text-slate-900">Thông tin cá nhân</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className={labelClass}>
          Họ tên *
          <input required minLength={2} maxLength={120} autoComplete="name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className={fieldClass} />
        </label>
        <label className={labelClass}>
          Số điện thoại
          <input type="tel" maxLength={20} autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={fieldClass} />
        </label>
      </div>
      <Feedback value={feedback} />
      <button type="submit" className="min-h-[44px] px-5 rounded-xl bg-brand-600 text-white text-sm font-semibold">Lưu thông tin</button>
    </form>
  );
}

function PasswordForm({ onToken }) {
  const empty = { current: '', next: '', confirm: '' };
  const [form, setForm] = useState(empty);
  const [feedback, setFeedback] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    if (form.next !== form.confirm) {
      setFeedback({ ok: false, text: 'Hai mật khẩu mới chưa giống nhau.' });
      return;
    }
    setFeedback(null);
    try {
      const res = await api.put('/auth/password', { current_password: form.current, new_password: form.next });
      onToken(res.data?.data?.token);
      setForm(empty);
      setFeedback({ ok: true, text: 'Đã đổi mật khẩu. Các thiết bị khác cần đăng nhập lại.' });
    } catch (err) {
      setFeedback({ ok: false, text: messageOf(err, 'Chưa đổi được mật khẩu. Vui lòng thử lại.') });
    }
  };

  return (
    <form onSubmit={save} className={`${cardClass} space-y-3`}>
      <h2 className="font-bold text-slate-900">Đổi mật khẩu</h2>
      <div className="grid sm:grid-cols-3 gap-3">
        {[
          ['current', 'Mật khẩu hiện tại', 'current-password'],
          ['next', 'Mật khẩu mới (từ 6 ký tự)', 'new-password'],
          ['confirm', 'Nhập lại mật khẩu mới', 'new-password'],
        ].map(([key, label, autoComplete]) => (
          <label key={key} className={labelClass}>
            {label}
            <input
              required
              type="password"
              minLength={key === 'current' ? undefined : 6}
              autoComplete={autoComplete}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              className={fieldClass}
            />
          </label>
        ))}
      </div>
      <Feedback value={feedback} />
      <button type="submit" className="min-h-[44px] px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold">Đổi mật khẩu</button>
    </form>
  );
}

export default function ProfilePage() {
  const { user, refreshProfile, updateToken, logout } = useAuth();
  const navigate = useNavigate();

  // Order totals change after every completed order, so always show fresh numbers
  useEffect(() => {
    refreshProfile().catch(() => {});
  }, []);

  if (!user) return null;
  const shop = isShopAccount(user);
  const linkClass = 'min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:border-brand-500';
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Tài khoản của tôi</h1>
        <p className="mt-1 text-sm text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-all">{user.email}</span>
          {user.email_verified && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Đã xác thực email
            </span>
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {!shop && <Link to="/orders" className={linkClass}><Package className="w-4 h-4" aria-hidden="true" /> Đơn hàng</Link>}
        {!shop && <Link to="/products?view=wishlist" className={linkClass}><Heart className="w-4 h-4" aria-hidden="true" /> Yêu thích</Link>}
        <button
          type="button"
          onClick={async () => {
            await logout();
            navigate('/');
          }}
          className={linkClass}
        >
          <LogOut className="w-4 h-4" aria-hidden="true" /> Đăng xuất
        </button>
      </div>
      {!shop && user.loyalty_stats && <LoyaltyCard stats={user.loyalty_stats} />}
      <PersonalForm user={user} onSaved={refreshProfile} />
      {!shop && <AddressBook user={user} />}
      <PasswordForm onToken={updateToken} />
    </div>
  );
}
