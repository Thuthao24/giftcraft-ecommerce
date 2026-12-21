import React from 'react';
import { Link } from 'react-router-dom';
import { Gift } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Footer() {
  const { user } = useAuth();

  if (user?.role === 'admin') {
    return (
      <footer className="bg-slate-900 text-slate-400 mt-12 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-200 font-semibold">
            <Gift className="w-4 h-4 text-brand-500" />
            <span>GiftCraft Admin Portal</span>
          </div>
          <div>© 2026 GiftCraft – Hệ thống quản trị thương mại điện tử quà tặng cá nhân hóa.</div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-slate-900 text-slate-300 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
        <div>
          <div className="flex items-center gap-2 text-white font-bold text-lg mb-3">
            <Gift className="w-5 h-5 text-brand-500" /> GiftCraft
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">
            Website thương mại điện tử quà tặng cá nhân hóa – Tự thiết kế hộp quà theo sức chứa,
            viết thiệp chúc mừng và gợi ý quà tặng thông minh theo quy tắc.
          </p>
          <p className="text-xs text-slate-500 mt-3">
            * Lưu ý: Website phục vụ đồ án môn Thương mại điện tử (dữ liệu giao dịch & thanh toán VNPay Sandbox ở chế độ thử nghiệm).
          </p>
        </div>

        <div>
          <h3 className="text-white font-semibold mb-3">Khám phá</h3>
          <ul className="space-y-2 text-sm">
            <li><Link to="/products" className="hover:text-white">Tất cả sản phẩm quà tặng</Link></li>
            <li><Link to="/builder" className="hover:text-white">Gift Box Builder – Tự thiết kế hộp</Link></li>
            <li><Link to="/recommend" className="hover:text-white">Gợi ý quà tặng theo ngân sách</Link></li>
            <li><Link to="/orders" className="hover:text-white">Tra cứu & theo dõi đơn hàng</Link></li>
          </ul>
        </div>

        <div>
          <h3 className="text-white font-semibold mb-3">7 Chính sách & Pháp lý</h3>
          <ul className="space-y-1.5 text-sm">
            <li><Link to="/policy/dieu-khoan" className="hover:text-white">1. Điều khoản sử dụng</Link></li>
            <li><Link to="/policy/bao-mat" className="hover:text-white">2. Chính sách bảo mật thông tin</Link></li>
            <li><Link to="/policy/thanh-toan" className="hover:text-white">3. Chính sách thanh toán</Link></li>
            <li><Link to="/policy/giao-hang" className="hover:text-white">4. Chính sách giao hàng & chống sốc</Link></li>
            <li><Link to="/policy/doi-tra" className="hover:text-white">5. Chính sách đổi trả & hoàn tiền</Link></li>
            <li><Link to="/policy/hop-qua-ca-nhan-hoa" className="hover:text-white">6. Chính sách đặt & hủy hộp quà cá nhân hóa</Link></li>
            <li><Link to="/policy/khieu-nai" className="hover:text-white">7. Chính sách giải quyết khiếu nại</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        © 2026 GiftCraft – Đồ án Thương mại điện tử (Nhóm 4 thành viên, ĐH SPKT TP.HCM).
      </div>
    </footer>
  );
}
