import React from 'react';
import { Link } from 'react-router-dom';
import { Clock, Gift, Mail, MapPin, MessageCircle, Phone, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import STORE_CONTACT from '../config/storeContact';

export default function Footer() {
  const { user } = useAuth();

  if (user?.role === 'admin' || user?.role === 'staff') {
    return (
      <footer className="bg-slate-900 text-slate-400 mt-12 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-200 font-semibold">
            <Gift className="w-4 h-4 text-brand-500" aria-hidden="true" />
            <span>{STORE_CONTACT.brandName} Admin Portal</span>
          </div>
          <div>© 2026 {STORE_CONTACT.brandName} — Quà tặng cá nhân hóa. Bảo lưu mọi quyền.</div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-slate-900 text-slate-300 mt-16 border-t border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        {/* Column 1: Brand & D2C Promise */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-white font-bold text-lg">
            <Gift className="w-5 h-5 text-brand-500 shrink-0" aria-hidden="true" />
            <span>{STORE_CONTACT.brandName}</span>
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">
            Thương hiệu quà tặng cá nhân hóa thủ công — Tự thiết kế hộp quà theo sức chứa,
            viết thiệp chúc mừng và gợi ý món quà tinh tế cho từng dịp đặc biệt.
          </p>
          <div className="pt-1 space-y-1.5 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>Đóng gói chống sốc · Hỗ trợ giao quà ẩn giá</span>
            </div>
            <div className="flex items-center gap-2">
              <Gift className="w-4 h-4 text-brand-500 shrink-0" aria-hidden="true" />
              <span>Kiểm duyệt từng món quà & viết thiệp thủ công</span>
            </div>
          </div>
        </div>

        {/* Column 2: Contact & Channels */}
        <div className="space-y-3">
          <h3 className="text-white font-semibold">Liên hệ & Hỗ trợ</h3>
          <ul className="space-y-2.5 text-sm text-slate-300">
            <li>
              <a
                href={STORE_CONTACT.hotlineHref}
                className="max-lg:min-h-[44px] inline-flex items-center gap-2 hover:text-white transition-colors"
              >
                <Phone className="w-4 h-4 text-brand-500 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="text-slate-400">Hotline:</span>{' '}
                  <strong className="text-white">{STORE_CONTACT.hotlineDisplay}</strong>
                </span>
              </a>
            </li>
            <li>
              <a
                href={STORE_CONTACT.emailHref}
                className="max-lg:min-h-[44px] inline-flex items-center gap-2 hover:text-white transition-colors break-all"
              >
                <Mail className="w-4 h-4 text-brand-500 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{STORE_CONTACT.email}</span>
              </a>
            </li>
            <li className="flex items-start gap-2">
              <MapPin className="w-4 h-4 text-brand-500 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="leading-snug text-slate-300">{STORE_CONTACT.address}</span>
            </li>
            <li className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-brand-500 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="text-slate-300">{STORE_CONTACT.workingHours}</span>
            </li>
          </ul>
          <div className="pt-1 flex flex-wrap gap-2 text-xs font-semibold">
            <a
              href={STORE_CONTACT.zaloUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="max-lg:min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600/20 border border-sky-500/40 text-sky-300 hover:bg-sky-600 hover:text-white transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Zalo CSKH
            </a>
            <a
              href={STORE_CONTACT.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="max-lg:min-h-[44px] inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
            >
              Facebook
            </a>
            <a
              href={STORE_CONTACT.instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="max-lg:min-h-[44px] inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
            >
              Instagram
            </a>
          </div>
        </div>

        {/* Column 3: Explore */}
        <div>
          <h3 className="text-white font-semibold mb-3">Khám phá</h3>
          <ul className="lg:space-y-2 text-sm max-lg:[&_a]:min-h-[44px] max-lg:[&_a]:inline-flex max-lg:[&_a]:items-center">
            <li><Link to="/combos" className="hover:text-white transition-colors">Bộ sưu tập Hộp Quà Có Sẵn</Link></li>
            <li><Link to="/products" className="hover:text-white transition-colors">Tất cả sản phẩm quà tặng</Link></li>
            <li><Link to="/builder" className="hover:text-white transition-colors">Tự thiết kế hộp quà</Link></li>
            <li><Link to="/recommend" className="hover:text-white transition-colors">Gợi ý quà tặng theo ngân sách</Link></li>
            <li><Link to="/orders" className="hover:text-white transition-colors">Tra cứu & theo dõi đơn hàng</Link></li>
          </ul>
        </div>

        {/* Column 4: 7 Policies */}
        <div>
          <h3 className="text-white font-semibold mb-3">7 Chính sách & Quy định</h3>
          <ul className="lg:space-y-1.5 text-sm max-lg:[&_a]:min-h-[44px] max-lg:[&_a]:inline-flex max-lg:[&_a]:items-center">
            <li><Link to="/policy/dieu-khoan" className="hover:text-white transition-colors">1. Điều khoản sử dụng</Link></li>
            <li><Link to="/policy/bao-mat" className="hover:text-white transition-colors">2. Chính sách bảo mật thông tin</Link></li>
            <li><Link to="/policy/thanh-toan" className="hover:text-white transition-colors">3. Chính sách thanh toán</Link></li>
            <li><Link to="/policy/giao-hang" className="hover:text-white transition-colors">4. Chính sách giao hàng & chống sốc</Link></li>
            <li><Link to="/policy/doi-tra" className="hover:text-white transition-colors">5. Chính sách đổi trả & hoàn tiền</Link></li>
            <li><Link to="/policy/hop-qua-ca-nhan-hoa" className="hover:text-white transition-colors">6. Chính sách đặt & hủy hộp quà cá nhân hóa</Link></li>
            <li><Link to="/policy/khieu-nai" className="hover:text-white transition-colors">7. Chính sách giải quyết khiếu nại</Link></li>
          </ul>
        </div>
      </div>

      <div className="border-t border-slate-800 py-4 px-4 text-center text-xs text-slate-400">
        © 2026 {STORE_CONTACT.brandName} — Quà tặng cá nhân hóa. Bảo lưu mọi quyền.
      </div>
    </footer>
  );
}
