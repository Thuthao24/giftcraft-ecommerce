import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Gift,
  ShoppingBag,
  Sparkles,
  User,
  LogOut,
  LayoutDashboard,
  Menu,
  X,
  MapPin,
  Package,
  Home,
  Grid,
  ClipboardList,
  Ticket,
  Users,
  Truck,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  Bell,
  CheckCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import api, { formatVND } from '../api/client';
import { ADMIN_NAV_ITEMS, normalizeAdminTab } from '../utils/adminNav';
import { formatDateTimeVN } from '../utils/labels';

const ADMIN_TAB_ICONS = {
  dashboard: LayoutDashboard,
  orders: ClipboardList,
  products: Package,
  combos: Gift,
  vouchers: Ticket,
  crm: Users,
  shipping: Truck,
  rules: Sparkles,
  reviews: MessageSquare,
  returns: RotateCcw,
};

export default function Navbar() {
  const { user, logout } = useAuth();
  const { itemCount, hub, setHub } = useCart();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  // Admin live new-order notification states
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [liveToastOrder, setLiveToastOrder] = useState(null);
  const latestSeenNotifIdRef = useRef(null);
  const notifPanelRef = useRef(null);
  const toastTimerRef = useRef(null);
  const notifAbortRef = useRef(null);
  const notifIntervalRef = useRef(null);
  const pollingActiveRef = useRef(false);

  const isAdmin = user?.role === 'admin';
  const currentSearchTab = new URLSearchParams(location.search).get('tab');
  const activeAdminTab = location.pathname === '/admin' ? normalizeAdminTab(currentSearchTab) : '';

  const hasValidAdminSession = () => {
    try {
      const token = localStorage.getItem('giftcraft_token');
      const rawUser = localStorage.getItem('giftcraft_user');
      if (!token || !rawUser) return false;
      const parsed = JSON.parse(rawUser);
      return parsed?.role === 'admin';
    } catch {
      return false;
    }
  };

  const stopAdminPolling = () => {
    pollingActiveRef.current = false;
    if (notifIntervalRef.current) {
      clearInterval(notifIntervalRef.current);
      notifIntervalRef.current = null;
    }
    if (notifAbortRef.current) {
      notifAbortRef.current.abort();
      notifAbortRef.current = null;
    }
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  };

  const fetchAdminNotifications = async ({ silentToast = false } = {}) => {
    if (!pollingActiveRef.current || !isAdmin || !hasValidAdminSession()) return;
    if (notifAbortRef.current) {
      notifAbortRef.current.abort();
    }
    const controller = new AbortController();
    notifAbortRef.current = controller;

    try {
      const res = await api.get('/orders/admin/notifications?limit=20', { signal: controller.signal });
      if (!pollingActiveRef.current || controller.signal.aborted) return;
      const data = res.data?.data || {};
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      const unread = Number(data.unread_count || 0);
      setNotifications(list);
      setUnreadCount(unread);

      const newest = list[0];
      if (newest) {
        if (latestSeenNotifIdRef.current !== null && !silentToast && newest.id > latestSeenNotifIdRef.current && !newest.is_read) {
          setLiveToastOrder(newest);
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
          toastTimerRef.current = setTimeout(() => setLiveToastOrder(null), 9000);
        }
        if (latestSeenNotifIdRef.current === null || newest.id > latestSeenNotifIdRef.current) {
          latestSeenNotifIdRef.current = newest.id;
        }
      } else if (latestSeenNotifIdRef.current === null) {
        latestSeenNotifIdRef.current = 0;
      }
    } catch (err) {
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        stopAdminPolling();
      }
    }
  };

  useEffect(() => {
    if (!isAdmin) {
      stopAdminPolling();
      setNotifications([]);
      setUnreadCount(0);
      setNotifOpen(false);
      setLiveToastOrder(null);
      latestSeenNotifIdRef.current = null;
      return undefined;
    }

    pollingActiveRef.current = true;
    fetchAdminNotifications({ silentToast: true });
    notifIntervalRef.current = setInterval(() => fetchAdminNotifications({ silentToast: false }), 15000);
    const onExternalRefresh = () => fetchAdminNotifications({ silentToast: true });
    const onAuthLogout = () => stopAdminPolling();
    const onStorageChange = (e) => {
      if ((e.key === 'giftcraft_token' || e.key === 'giftcraft_user') && !hasValidAdminSession()) {
        stopAdminPolling();
      }
    };
    window.addEventListener('giftcraft:refresh-admin-notifications', onExternalRefresh);
    window.addEventListener('giftcraft:auth-logout', onAuthLogout);
    window.addEventListener('storage', onStorageChange);

    return () => {
      stopAdminPolling();
      window.removeEventListener('giftcraft:refresh-admin-notifications', onExternalRefresh);
      window.removeEventListener('giftcraft:auth-logout', onAuthLogout);
      window.removeEventListener('storage', onStorageChange);
    };
  }, [isAdmin, user?.id]);

  // Close notification dropdown on outside click
  useEffect(() => {
    if (!notifOpen) return undefined;
    const onClickOutside = (e) => {
      if (notifPanelRef.current && !notifPanelRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [notifOpen]);

  const handleOpenNotification = async (notif) => {
    setNotifOpen(false);
    setLiveToastOrder(null);
    if (!notif.is_read) {
      try {
        await api.patch(`/orders/admin/notifications/${notif.id}/read`);
        setNotifications((prev) => prev.map((x) => (x.id === notif.id ? { ...x, is_read: true } : x)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch (_) {}
    }
    if (notif.order_id) {
      navigate(`/admin?tab=orders&orderId=${notif.order_id}`);
    } else {
      navigate('/admin?tab=orders');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.patch('/orders/admin/notifications/read-all');
      setNotifications((prev) => prev.map((x) => ({ ...x, is_read: true })));
      setUnreadCount(0);
    } catch (_) {}
  };

  const handleLogout = async () => {
    stopAdminPolling();
    setOpen(false);
    setNotifOpen(false);
    setLiveToastOrder(null);
    await logout();
    navigate('/auth');
  };

  const isActive = (path) => location.pathname === path;

  if (isAdmin) {
    return (
      <>
        <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200 shadow-sm">
          {/* Top Admin Utility Strip */}
          <div className="bg-slate-900 text-slate-200 text-[11px] sm:text-xs">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold truncate">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">Hệ thống Quản trị GiftCraft</span>
              </div>
              <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                {/* Admin New-Order Notification Bell */}
                <div className="relative" ref={notifPanelRef}>
                  <button
                    type="button"
                    aria-label="Thông báo đơn hàng mới"
                    onClick={() => {
                      const next = !notifOpen;
                      setNotifOpen(next);
                      if (next) fetchAdminNotifications({ silentToast: true });
                    }}
                    className="relative inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold transition"
                  >
                    <Bell className={`w-3.5 h-3.5 ${unreadCount > 0 ? 'text-amber-400' : 'text-slate-300'}`} />
                    <span className="hidden sm:inline">Thông báo</span>
                    {unreadCount > 0 && (
                      <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center">
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="fixed sm:absolute right-2 sm:right-0 top-10 sm:top-full sm:mt-2 w-[calc(100vw-16px)] sm:w-96 max-w-[384px] bg-white text-slate-800 rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-50">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <div className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5 text-brand-600" />
                          <span>Thông báo đơn hàng mới</span>
                          {unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-extrabold">
                              {unreadCount} mới
                            </span>
                          )}
                        </div>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={handleMarkAllRead}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 hover:underline"
                          >
                            <CheckCheck className="w-3.5 h-3.5" /> Đọc tất cả
                          </button>
                        )}
                      </div>

                      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                        {notifications.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            Chưa có thông báo đơn hàng mới nào.
                          </div>
                        ) : (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => handleOpenNotification(n)}
                              className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition flex items-start gap-2.5 ${
                                !n.is_read ? 'bg-rose-50/50' : 'bg-white'
                              }`}
                            >
                              <span
                                className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                                  !n.is_read ? 'bg-brand-600' : 'bg-slate-300'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-xs text-slate-900 truncate">{n.title}</span>
                                  <span className="text-[11px] font-extrabold text-brand-700 shrink-0">
                                    {formatVND(n.total_amount)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                                <div className="text-[10px] text-slate-400 mt-1">{formatDateTimeVN(n.created_at)}</div>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <Link
                  to="/profile"
                  className="inline-flex items-center gap-1 text-slate-200 hover:text-white font-medium transition"
                >
                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="max-w-[100px] sm:max-w-[180px] truncate">{user.full_name}</span>
                </Link>
                <span className="text-slate-600">|</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Đăng xuất"
                  title="Đăng xuất"
                  className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200 font-semibold transition"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            </div>
          </div>

          {/* Main Admin Navigation Row (Replaces all storefront links & removes cart) */}
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
            <Link
              to="/admin?tab=dashboard"
              className="flex items-center gap-1.5 sm:gap-2 font-bold text-lg text-brand-700 shrink-0"
            >
              <Gift className="w-5 h-5 sm:w-6 sm:h-6 text-brand-600" />
              <span>GiftCraft</span>
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-slate-900 text-white">
                Admin
              </span>
            </Link>

            <nav
              aria-label="Điều hướng quản trị"
              className="hidden xl:flex items-center gap-1 py-1"
            >
              {ADMIN_NAV_ITEMS.map((item) => {
                const Icon = ADMIN_TAB_ICONS[item.key] || LayoutDashboard;
                const active = activeAdminTab === item.key;
                return (
                  <Link
                    key={item.key}
                    to={`/admin?tab=${item.key}`}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                      active
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.shortLabel}</span>
                    {item.key === 'orders' && unreadCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            <button
              type="button"
              aria-label="Mở menu quản trị"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="xl:hidden inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-slate-700 hover:bg-slate-100 border border-slate-200/80 sm:border-slate-200 text-xs font-semibold shrink-0 transition"
            >
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              <span className="hidden sm:inline">Menu quản trị ({ADMIN_NAV_ITEMS.length})</span>
            </button>
          </div>

          {/* Mobile & Tablet Full Admin Drawer */}
          {open && (
            <div className="xl:hidden bg-white border-t border-slate-200 px-4 py-3 shadow-lg space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 text-xs font-semibold">
                {ADMIN_NAV_ITEMS.map((item) => {
                  const Icon = ADMIN_TAB_ICONS[item.key] || LayoutDashboard;
                  const active = activeAdminTab === item.key;
                  return (
                    <Link
                      key={item.key}
                      to={`/admin?tab=${item.key}`}
                      onClick={() => setOpen(false)}
                      className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border transition ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-semibold">
                <Link
                  to="/profile"
                  onClick={() => setOpen(false)}
                  className="inline-flex items-center gap-1.5 text-slate-700 py-1.5"
                >
                  <User className="w-4 h-4 text-slate-500" /> Hồ sơ quản trị
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 text-red-600 py-1.5"
                >
                  <LogOut className="w-4 h-4" /> Đăng xuất
                </button>
              </div>
            </div>
          )}
        </header>

        {/* Live Floating Toast when a brand-new order arrives */}
        {liveToastOrder && (
          <div className="fixed bottom-20 md:bottom-5 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700 p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 text-xs">
              <div className="font-bold text-sm text-white">{liveToastOrder.title}</div>
              <div className="text-slate-300 mt-0.5 line-clamp-2">{liveToastOrder.message}</div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenNotification(liveToastOrder)}
                  className="px-3 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold"
                >
                  Xem đơn ngay
                </button>
                <button
                  type="button"
                  onClick={() => setLiveToastOrder(null)}
                  className="px-2 py-1 rounded-lg text-slate-400 hover:text-white"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Admin Fixed Bottom Bar (No storefront links, no Cart) */}
        <nav
          aria-label="Thanh điều hướng nhanh quản trị"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 text-[10px] font-semibold text-slate-600 pb-[env(safe-area-inset-bottom)]"
        >
          <Link
            to="/admin?tab=dashboard"
            onClick={() => setOpen(false)}
            className={`flex flex-col items-center justify-center py-2 gap-0.5 ${activeAdminTab === 'dashboard' ? 'text-slate-900 font-bold' : ''}`}
          >
            <LayoutDashboard className="w-5 h-5" />
            <span>Tổng quan</span>
          </Link>
          <Link
            to="/admin?tab=orders"
            onClick={() => setOpen(false)}
            className={`relative flex flex-col items-center justify-center py-2 gap-0.5 ${activeAdminTab === 'orders' ? 'text-slate-900 font-bold' : ''}`}
          >
            <div className="relative">
              <ClipboardList className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-2 bg-rose-600 text-white text-[9px] font-bold min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </div>
            <span>Đơn hàng</span>
          </Link>
          <Link
            to="/admin?tab=products"
            onClick={() => setOpen(false)}
            className={`flex flex-col items-center justify-center py-2 gap-0.5 ${activeAdminTab === 'products' ? 'text-slate-900 font-bold' : ''}`}
          >
            <Package className="w-5 h-5" />
            <span>Sản phẩm</span>
          </Link>
          <Link
            to="/admin?tab=vouchers"
            onClick={() => setOpen(false)}
            className={`flex flex-col items-center justify-center py-2 gap-0.5 ${activeAdminTab === 'vouchers' ? 'text-slate-900 font-bold' : ''}`}
          >
            <Ticket className="w-5 h-5" />
            <span>Khuyến mãi</span>
          </Link>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={`flex flex-col items-center justify-center py-2 gap-0.5 ${open ? 'text-brand-600 font-bold' : ''}`}
          >
            {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            <span>Thêm</span>
          </button>
        </nav>
      </>
    );
  }

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-rose-100 shadow-sm">
        {/* Top Delivery Hub & Same-Day Banner (Customer Storefront) */}
        <div className="bg-brand-700 text-white text-[11px] sm:text-xs">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2">
            <div className="truncate font-semibold">
              {hub === 'Ho Chi Minh'
                ? '🚀 Giao 2–4h TP.HCM · Freeship 500k'
                : '📦 Giao chống sốc toàn quốc · Freeship 500k'}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <MapPin className="w-3.5 h-3.5 text-rose-200 hidden sm:block" />
              <span className="text-rose-100 hidden sm:inline">Khu vực:</span>
              <select
                aria-label="Khu vực giao hàng"
                value={hub}
                onChange={(e) => setHub(e.target.value)}
                className="bg-brand-900/70 text-white border border-rose-400/40 rounded-md px-1.5 sm:px-2 py-0.5 text-[11px] sm:text-xs font-semibold focus:outline-none"
              >
                <option value="Ho Chi Minh">TP.HCM</option>
                <option value="Ha Noi">Hà Nội</option>
                <option value="Tinh khac">Tỉnh khác</option>
              </select>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="flex items-center gap-1.5 sm:gap-2 font-bold text-lg sm:text-xl text-brand-700 shrink-0">
            <Gift className="w-5 h-5 sm:w-6 sm:h-6 text-brand-600" />
            <span>GiftCraft</span>
          </Link>

          <nav className="hidden lg:flex items-center gap-4 xl:gap-5 text-sm font-medium text-slate-700">
            <Link to="/combos" className="flex items-center gap-1 hover:text-brand-600 transition font-semibold whitespace-nowrap">
              <Package className="w-4 h-4 text-brand-500 shrink-0" /> Hộp Quà Có Sẵn
            </Link>
            <Link to="/builder" className="flex items-center gap-1 text-brand-600 font-semibold hover:text-brand-700 whitespace-nowrap">
              <Gift className="w-4 h-4 shrink-0" /> Tự Thiết Kế Hộp
            </Link>
            <Link to="/products" className="hover:text-brand-600 transition whitespace-nowrap">Quà Tặng Lẻ</Link>
            <Link to="/recommend" className="flex items-center gap-1 hover:text-brand-600 transition whitespace-nowrap">
              <Sparkles className="w-4 h-4 text-amber-500 shrink-0" /> Gợi ý Quà
            </Link>
            {user && <Link to="/orders" className="hover:text-brand-600 transition whitespace-nowrap">Đơn hàng</Link>}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <Link to="/cart" aria-label="Giỏ hàng" className="relative p-2 rounded-full hover:bg-rose-50 text-slate-700">
              <ShoppingBag className="w-5 h-5" />
              {itemCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 bg-brand-600 text-white text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center">
                  {itemCount}
                </span>
              )}
            </Link>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link to="/profile" className="flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-brand-600">
                  <User className="w-4 h-4 shrink-0" />
                  <span className="max-w-[120px] xl:max-w-[150px] truncate">{user.full_name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Đăng xuất"
                  title="Đăng xuất"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-rose-50 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <Link to="/auth" className="inline-flex px-3 sm:px-4 py-1.5 rounded-full bg-brand-600 text-white text-xs sm:text-sm font-medium hover:bg-brand-700 transition whitespace-nowrap">
                Đăng nhập
              </Link>
            )}

            <button
              type="button"
              aria-label="Mở menu điều hướng"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-rose-50"
            >
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile & Tablet Slide-Down Menu (Customer Storefront) */}
        {open && (
          <div className="lg:hidden bg-white border-t border-rose-100 px-4 py-3 space-y-1 text-sm font-medium shadow-lg">
            <Link to="/combos" onClick={() => setOpen(false)} className="flex items-center gap-2.5 py-3 border-b border-slate-100 font-semibold">
              <Package className="w-4 h-4 text-brand-600" /> Hộp Quà Có Sẵn
            </Link>
            <Link to="/builder" onClick={() => setOpen(false)} className="flex items-center gap-2.5 py-3 border-b border-slate-100 text-brand-600 font-semibold">
              <Gift className="w-4 h-4" /> Tự Thiết Kế Hộp Quà
            </Link>
            <Link to="/products" onClick={() => setOpen(false)} className="flex items-center gap-2.5 py-3 border-b border-slate-100">
              <Grid className="w-4 h-4 text-slate-500" /> Danh mục Quà Tặng Lẻ
            </Link>
            <Link to="/recommend" onClick={() => setOpen(false)} className="flex items-center gap-2.5 py-3 border-b border-slate-100">
              <Sparkles className="w-4 h-4 text-amber-500" /> Gợi ý Quà Tặng theo ngân sách
            </Link>
            {user && (
              <>
                <Link to="/orders" onClick={() => setOpen(false)} className="block py-2.5 border-b border-slate-100">Đơn hàng của tôi</Link>
                <Link to="/profile" onClick={() => setOpen(false)} className="block py-2.5 border-b border-slate-100">Hồ sơ ({user.full_name})</Link>
              </>
            )}
            {user ? (
              <button type="button" onClick={handleLogout} className="w-full text-left py-2.5 text-red-600 font-semibold">
                Đăng xuất
              </button>
            ) : (
              <Link to="/auth" onClick={() => setOpen(false)} className="block py-2.5 text-brand-600 font-semibold">
                Đăng nhập / Đăng ký
              </Link>
            )}
          </div>
        )}
      </header>

      {/* Mobile App-like Fixed Bottom Navigation Bar (Customer Storefront) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 text-[10px] font-semibold text-slate-600 pb-[env(safe-area-inset-bottom)]">
        <Link to="/" className={`flex flex-col items-center justify-center py-2 gap-0.5 ${isActive('/') ? 'text-brand-600' : ''}`}>
          <Home className="w-5 h-5" />
          <span>Trang chủ</span>
        </Link>
        <Link to="/combos" className={`flex flex-col items-center justify-center py-2 gap-0.5 ${isActive('/combos') ? 'text-brand-600' : ''}`}>
          <Package className="w-5 h-5" />
          <span>Combo</span>
        </Link>
        <Link to="/builder" className={`flex flex-col items-center justify-center py-2 gap-0.5 ${isActive('/builder') ? 'text-brand-600' : ''}`}>
          <Gift className="w-5 h-5" />
          <span>Thiết kế</span>
        </Link>
        <Link to="/products" className={`flex flex-col items-center justify-center py-2 gap-0.5 ${isActive('/products') ? 'text-brand-600' : ''}`}>
          <Grid className="w-5 h-5" />
          <span>Sản phẩm</span>
        </Link>
        <Link to="/cart" className={`relative flex flex-col items-center justify-center py-2 gap-0.5 ${isActive('/cart') ? 'text-brand-600' : ''}`}>
          <div className="relative">
            <ShoppingBag className="w-5 h-5" />
            {itemCount > 0 && (
              <span className="absolute -top-1.5 -right-2 bg-brand-600 text-white text-[9px] font-bold min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center">
                {itemCount}
              </span>
            )}
          </div>
          <span>Giỏ hàng</span>
        </Link>
      </nav>
    </>
  );
}
