import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Clock, ExternalLink, Headphones, Mail, MessageCircle, Phone, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import STORE_CONTACT from '../config/storeContact';

export default function SupportFloatingButton() {
  const { user } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  const isStaffOrAdmin = user?.role === 'admin' || user?.role === 'staff';
  const isHiddenRoute =
    location.pathname.startsWith('/admin') || location.pathname.startsWith('/vnpay-sandbox');
  const isBuilder = location.pathname === '/builder';

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (isStaffOrAdmin || isHiddenRoute) {
    return null;
  }

  // Keep strictly above mobile bottom nav (~56px) and Builder sticky summary bar (~76px on <lg)
  const positionClass = isBuilder
    ? 'bottom-[calc(140px+env(safe-area-inset-bottom))] right-3 md:bottom-[88px] md:right-5 lg:bottom-6 lg:right-6'
    : 'bottom-[calc(72px+env(safe-area-inset-bottom))] right-3 md:bottom-6 md:right-6';

  return (
    <div ref={containerRef} className={`fixed ${positionClass} z-30 flex flex-col items-end gap-2.5`}>
      {open && (
        <div
          id="giftcraft-support-panel"
          role="dialog"
          aria-label="Hỗ trợ khách hàng GiftCraft"
          className="w-72 max-w-[calc(100vw-24px)] rounded-2xl bg-white border border-rose-200 shadow-xl shadow-slate-900/10 overflow-hidden"
        >
          <div className="px-4 py-3 bg-gradient-to-r from-brand-600 to-rose-500 text-white flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-sm leading-tight">Hỗ trợ {STORE_CONTACT.brandName}</div>
              <div className="text-[11px] text-rose-100 flex items-center gap-1 mt-0.5">
                <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{STORE_CONTACT.workingHours}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Đóng hộp thoại hỗ trợ"
              className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-3 space-y-2">
            <a
              href={STORE_CONTACT.zaloUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-900 transition-colors flex items-center justify-between gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-sky-600 text-white flex items-center justify-center shrink-0">
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold leading-tight">Chat Zalo tư vấn quà</span>
                  <span className="block text-[11px] text-sky-700 leading-tight mt-0.5">
                    Phản hồi nhanh · {STORE_CONTACT.hotlineDisplay}
                  </span>
                </span>
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-sky-600 shrink-0" aria-hidden="true" />
            </a>

            <a
              href={STORE_CONTACT.hotlineHref}
              className="min-h-[44px] w-full px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-brand-900 transition-colors flex items-center justify-between gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center shrink-0">
                  <Phone className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold leading-tight">Gọi Hotline đặt gấp</span>
                  <span className="block text-[11px] text-brand-700 font-semibold leading-tight mt-0.5">
                    {STORE_CONTACT.hotlineDisplay}
                  </span>
                </span>
              </span>
            </a>

            <a
              href={STORE_CONTACT.emailHref}
              className="min-h-[40px] w-full px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors flex items-center gap-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span className="truncate">{STORE_CONTACT.email}</span>
            </a>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="giftcraft-support-panel"
        aria-label={open ? 'Đóng menu hỗ trợ GiftCraft' : 'Mở hỗ trợ GiftCraft qua Zalo và Hotline'}
        className="min-w-[48px] min-h-[48px] px-3.5 md:px-4 rounded-full bg-brand-600 hover:bg-brand-700 text-white shadow-lg shadow-rose-900/20 border border-rose-500/30 transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
      >
        {open ? (
          <X className="w-5 h-5 shrink-0" aria-hidden="true" />
        ) : (
          <Headphones className="w-5 h-5 shrink-0" aria-hidden="true" />
        )}
        <span className="hidden md:inline text-xs font-bold tracking-wide">
          {open ? 'Đóng' : 'Hỗ trợ'}
        </span>
      </button>
    </div>
  );
}
