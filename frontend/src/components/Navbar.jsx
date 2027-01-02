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
  ExternalLink,
  Search,
  Store,
  History,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import api, { formatVND } from '../api/client';
import {
  STORE_VIEW_URL,
  getAdminNavItems,
  isShopAccount,
  isStoreView,
  notificationTarget,
  resolveAdminTab,
  tabBadgeCounts,
} from '../utils/adminNav';
import { formatDateTimeVN } from '../utils/labels';
import { freeshipSlogan, useShippingMethods } from '../utils/shipping';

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
  audit: History,
};

function TabBadge({ count, className = '' }) {
  if (!count) return null;
  return (
    <span
      className={`min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center ${className}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function SearchBox({ className = '', onDone, autoFocus = false }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  return (
    <form
      role="search"
      className={`relative ${className}`}
      onSubmit={(e) => {
        e.preventDefault();
        const q = text.trim();
        navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products');
        onDone?.();
      }}
    >
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
      <input
        type="search"
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Tìm quà tặng"
        placeholder="Tìm quà tặng..."
        className="w-full min-h-[40px] pl-9 pr-3 rounded-full border border-slate-200 bg-slate-50 text-base lg:text-sm focus:outline-none focus:border-brand-500 focus:bg-white"
      />
    </form>
  );
}

export default function Navbar() {
  const { user, logout } = useAuth();
  const { itemCount, hub, setHub } = useCart();
  const slogan = freeshipSlogan(useShippingMethods(), hub);
  const deliveryPromise = hub === 'Ho Chi Minh' ? 'Giao hỏa tốc 2–4h TP.HCM' : 'Giao chống sốc toàn quốc';
  const navigate = useNavigate();
  const location = useLocation();
  const isActive = (path) => location.pathname === path || location.pathname.startsWith(`${path}/`);
  const navLinkClass = (path) =>
    `whitespace-nowrap transition hover:text-brand-600 ${
      isActive(path) ? 'text-brand-600 underline decoration-2 underline-offset-8' : ''
    }`;
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [actionCounts, setActionCounts] = useState({});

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

  const isShopUser = isShopAccount(user);
  const isAdmin = user?.role === 'admin';
  const storeView = isShopUser && isStoreView();
  const navItems = getAdminNavItems(user?.role);
  const badges = tabBadgeCounts(actionCounts);
  const currentSearchTab = new URLSearchParams(location.search).get('tab');
  const activeAdminTab = location.pathname === '/admin' ? resolveAdminTab(currentSearchTab, user?.role) : '';

  const hasValidAdminSession = () => {
    try {
      const token = localStorage.getItem('giftcraft_token');
      const rawUser = localStorage.getItem('giftcraft_user');
      if (!token || !rawUser) return false;
      const parsed = JSON.parse(rawUser);
      return isShopAccount(parsed);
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
    if (!pollingActiveRef.current || !isShopUser || !hasValidAdminSession()) return;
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
      setActionCounts(data.action_counts || {});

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
    if (!isShopUser || storeView) {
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
    // A hidden tab stops asking for new orders and catches up as soon as it is opened again
    const pollIfVisible = () => {
      if (!document.hidden) fetchAdminNotifications({ silentToast: false });
    };
    notifIntervalRef.current = setInterval(pollIfVisible, 15000);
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
    document.addEventListener('visibilitychange', pollIfVisible);

    return () => {
      stopAdminPolling();
      window.removeEventListener('giftcraft:refresh-admin-notifications', onExternalRefresh);
      window.removeEventListener('giftcraft:auth-logout', onAuthLogout);
      window.removeEventListener('storage', onStorageChange);
      document.removeEventListener('visibilitychange', pollIfVisible);
    };
  }, [isShopUser, storeView, user?.id]);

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
    navigate(notificationTarget(notif));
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

  if (isShopUser && !storeView) {
    return (
      <>
        <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200 shadow-sm">
          {/* Top Admin Utility Strip */}
          <div className="bg-slate-900 text-slate-200 text-[11px] sm:text-xs">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 py-1.5 max-lg:py-0 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold truncate">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">Hệ thống Quản trị GiftCraft</span>
              </div>
              <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                {/* Admin New-Order Notification Bell */}
                <div className="relative" ref={notifPanelRef}>
                  <button
                    type="button"
                    aria-label="Thông báo cần xử lý"
                    onClick={() => {
                      const next = !notifOpen;
                      setNotifOpen(next);
                      if (next) fetchAdminNotifications({ silentToast: true });
                    }}
                    className="relative inline-flex items-center gap-1 px-2 py-0.5 max-lg:min-h-[44px] max-lg:min-w-[44px] justify-center rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold transition"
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
                          <span>Thông báo</span>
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
                            Chưa có thông báo nào.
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
                                  {Number(n.total_amount) > 0 && (
                                    <span className="text-[11px] font-extrabold text-brand-700 shrink-0">
                                      {formatVND(n.total_amount)}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                                <div className="text-[10px] text-slate-500 mt-1">{formatDateTimeVN(n.created_at)}</div>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <a
                  href={STORE_VIEW_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Xem cửa hàng (mở tab mới)"
                  className="inline-flex items-center gap-1 px-2 py-0.5 max-lg:min-h-[44px] max-lg:min-w-[44px] justify-center rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold transition"
                >
                  <Store className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Xem cửa hàng</span>
                </a>
                <Link
                  to="/profile"
                  className="inline-flex items-center gap-1 max-lg:min-h-[44px] text-slate-200 hover:text-white font-medium transition"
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
                  className="inline-flex items-center justify-center gap-1 max-lg:min-h-[44px] max-lg:min-w-[44px] text-rose-300 hover:text-rose-200 font-semibold transition"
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
              to={isAdmin ? '/admin?tab=dashboard' : '/admin?tab=orders'}
              className="flex items-center gap-1.5 sm:gap-2 font-bold text-lg text-brand-700 shrink-0"
            >
              <Gift className="w-5 h-5 sm:w-6 sm:h-6 text-brand-600" />
              <span>GiftCraft</span>
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-slate-900 text-white">
                {isAdmin ? 'Admin' : 'Nhân viên'}
              </span>
            </Link>

            <nav
              aria-label="Điều hướng quản trị"
              className="hidden xl:flex items-center gap-1 py-1"
            >
              {navItems.map((item) => {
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
                    <Icon className="hidden 2xl:block w-3.5 h-3.5 shrink-0" />
                    <span>{item.shortLabel}</span>
                    <TabBadge count={badges[item.key]} />
                  </Link>
                );
              })}
            </nav>

            <button
              type="button"
              aria-label="Mở menu quản trị"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="xl:hidden inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-w-[44px] min-h-[44px] rounded-lg text-slate-700 hover:bg-slate-100 border border-slate-200/80 sm:border-slate-200 text-xs font-semibold shrink-0 transition"
            >
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              <span className="hidden sm:inline">Menu quản trị ({navItems.length})</span>
            </button>
          </div>

          {/* Mobile & Tablet Full Admin Drawer */}
          {open && (
            <div className="xl:hidden bg-white border-t border-slate-200 px-4 py-3 shadow-lg space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 text-xs font-semibold">
                {navItems.map((item) => {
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
                      <TabBadge count={badges[item.key]} className="ml-auto" />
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
          <div className="fixed top-20 md:top-auto md:bottom-5 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700 p-4 flex items-start gap-3">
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
                  Xem ngay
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
          className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-flow-col auto-cols-fr text-[10px] font-semibold text-slate-600 pb-[env(safe-area-inset-bottom)]"
        >
          {navItems.filter((item) => !isAdmin || ['dashboard', 'orders', 'products', 'vouchers'].includes(item.key)).map((item) => {
            const Icon = ADMIN_TAB_ICONS[item.key];
            return (
              <Link
                key={item.key}
                to={`/admin?tab=${item.key}`}
                onClick={() => setOpen(false)}
                className={`relative flex flex-col items-center justify-center py-2 gap-0.5 ${activeAdminTab === item.key ? 'text-slate-900 font-bold' : ''}`}
              >
                <span className="relative">
                  <Icon className="w-5 h-5" />
                  <TabBadge count={badges[item.key]} className="absolute -top-1.5 left-3" />
                </span>
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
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
      <header className="sticky -top-12 lg:top-0 z-40 bg-white/95 backdrop-blur border-b border-rose-100 shadow-sm">
        {/* Top Delivery Hub & Same-Day Banner (Customer Storefront) */}
        <div className="bg-brand-700 text-white text-[11px] sm:text-xs">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2">
            <div className="min-w-0 font-semibold">
              {slogan || deliveryPromise}
              {slogan && <span className="hidden sm:inline"> · {deliveryPromise}</span>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <MapPin className="w-3.5 h-3.5 text-rose-200 hidden sm:block" />
              <span className="text-rose-100 hidden sm:inline">Khu vực:</span>
              <select
                aria-label="Khu vực giao hàng"
                value={hub}
                onChange={(e) => setHub(e.target.value)}
                className="bg-brand-900/70 text-white border border-rose-400/40 rounded-md px-1.5 sm:px-2 py-0.5 max-lg:min-h-[44px] max-lg:-my-1 text-[11px] sm:text-xs font-semibold focus:outline-none"
              >
                <option value="Ho Chi Minh">TP.HCM</option>
                <option value="Ha Noi">Hà Nội</option>
                <option value="Tinh khac">Tỉnh khác</option>
              </select>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="min-h-[44px] flex items-center gap-1.5 sm:gap-2 font-bold text-lg sm:text-xl text-brand-700 shrink-0">
            <Gift className="w-5 h-5 sm:w-6 sm:h-6 text-brand-600" />
            <span>GiftCraft</span>
          </Link>

          <SearchBox className="hidden lg:block flex-1 min-w-[120px] max-w-[240px]" />

          <nav aria-label="Điều hướng cửa hàng" className="hidden lg:flex items-center gap-3 xl:gap-5 text-[13px] xl:text-sm font-medium text-slate-700">
            <Link to="/combos" aria-current={isActive('/combos') ? 'page' : undefined} className={`flex items-center gap-1 font-semibold ${navLinkClass('/combos')}`}>
              <Package className="hidden xl:block w-4 h-4 text-brand-500 shrink-0" /> Hộp Quà Có Sẵn
            </Link>
            <Link to="/builder" aria-current={isActive('/builder') ? 'page' : undefined} className={`flex items-center gap-1 font-semibold ${navLinkClass('/builder')}`}>
              <Gift className="hidden xl:block w-4 h-4 text-brand-500 shrink-0" /> Tự Thiết Kế Hộp
            </Link>
            <Link to="/products" aria-current={isActive('/products') ? 'page' : undefined} className={navLinkClass('/products')}>Quà Tặng Lẻ</Link>
            <Link to="/recommend" aria-current={isActive('/recommend') ? 'page' : undefined} className={`flex items-center gap-1 ${navLinkClass('/recommend')}`}>
              <Sparkles className="hidden xl:block w-4 h-4 text-amber-500 shrink-0" /> Gợi ý Quà
            </Link>
            {user && !storeView && <Link to="/orders" aria-current={isActive('/orders') ? 'page' : undefined} className={navLinkClass('/orders')}>Đơn hàng</Link>}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              aria-label="Tìm kiếm"
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen((v) => !v);
                setOpen(false);
              }}
              className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full hover:bg-rose-50 text-slate-700"
            >
              <Search className="w-5 h-5" />
            </button>
            {!storeView && (
            <Link to="/cart" aria-label={`Giỏ hàng (${itemCount} món)`} className="relative min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full hover:bg-rose-50 text-slate-700">
              <ShoppingBag className="w-5 h-5" />
              {itemCount > 0 && (
                <span className="absolute top-0.5 right-0.5 bg-brand-600 text-white text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center">
                  {itemCount}
                </span>
              )}
            </Link>
            )}

            {storeView ? (
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-full bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Trang quản trị
              </Link>
            ) : user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link to="/profile" aria-label="Tài khoản" className="flex items-center gap-1.5 min-h-[40px] text-sm font-medium text-slate-700 hover:text-brand-600">
                  <User className="w-4 h-4 shrink-0" />
                  <span className="hidden md:inline max-w-[90px] xl:max-w-[140px] truncate">{user.full_name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Đăng xuất"
                  title="Đăng xuất"
                  className="p-1.5 max-lg:min-w-[44px] max-lg:min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-brand-600 hover:bg-rose-50 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <Link to="/auth" className="inline-flex items-center min-h-[44px] lg:min-h-0 px-3 sm:px-4 py-1.5 rounded-full bg-brand-600 text-white text-xs sm:text-sm font-medium hover:bg-brand-700 transition whitespace-nowrap">
                Đăng nhập
              </Link>
            )}

            <button
              type="button"
              aria-label="Mở menu điều hướng"
              aria-expanded={open}
              onClick={() => {
                setOpen(!open);
                setSearchOpen(false);
              }}
              className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-rose-50"
            >
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {searchOpen && (
          <SearchBox className="lg:hidden mx-3 mb-3" autoFocus onDone={() => setSearchOpen(false)} />
        )}

        {/* Mobile & Tablet Slide-Down Menu (Customer Storefront) */}
        {open && (
          <div className="lg:hidden bg-white border-t border-rose-100 px-4 py-3 space-y-1 text-sm font-medium shadow-lg">
            <Link to="/combos" aria-current={isActive('/combos') ? 'page' : undefined} onClick={() => setOpen(false)} className={`flex items-center gap-2.5 py-3 border-b border-slate-100 font-semibold ${isActive('/combos') ? 'text-brand-600' : ''}`}>
              <Package className="w-4 h-4 text-brand-600" /> Hộp Quà Có Sẵn
            </Link>
            <Link to="/builder" aria-current={isActive('/builder') ? 'page' : undefined} onClick={() => setOpen(false)} className={`flex items-center gap-2.5 py-3 border-b border-slate-100 font-semibold ${isActive('/builder') ? 'text-brand-600' : ''}`}>
              <Gift className="w-4 h-4 text-brand-600" /> Tự Thiết Kế Hộp Quà
            </Link>
            <Link to="/products" aria-current={isActive('/products') ? 'page' : undefined} onClick={() => setOpen(false)} className={`flex items-center gap-2.5 py-3 border-b border-slate-100 ${isActive('/products') ? 'text-brand-600 font-semibold' : ''}`}>
              <Grid className="w-4 h-4 text-slate-500" /> Danh mục Quà Tặng Lẻ
            </Link>
            <Link to="/recommend" aria-current={isActive('/recommend') ? 'page' : undefined} onClick={() => setOpen(false)} className={`flex items-center gap-2.5 py-3 border-b border-slate-100 ${isActive('/recommend') ? 'text-brand-600 font-semibold' : ''}`}>
              <Sparkles className="w-4 h-4 text-amber-500" /> Gợi ý Quà Tặng theo ngân sách
            </Link>
            {user && !storeView && (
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
      <nav
        aria-label="Điều hướng nhanh"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 text-[10px] font-semibold text-slate-600 pb-[env(safe-area-inset-bottom)]"
      >
        {[
          { to: '/', label: 'Trang chủ', Icon: Home, match: ['/'] },
          { to: '/products', label: 'Cửa hàng', Icon: Grid, match: ['/products', '/combos'] },
          { to: '/builder', label: 'Thiết kế', Icon: Gift, match: ['/builder'] },
          { to: '/recommend', label: 'Gợi ý', Icon: Sparkles, match: ['/recommend'] },
          { to: user ? '/profile' : '/auth', label: 'Tài khoản', Icon: User, match: ['/profile', '/auth', '/orders'] },
        ].map(({ to, label, Icon, match }) => {
          const active = match.some((m) => (m === '/' ? location.pathname === '/' : location.pathname.startsWith(m)));
          return (
            <Link
              key={label}
              to={to}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[56px] gap-0.5 ${active ? 'text-brand-600' : ''}`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
