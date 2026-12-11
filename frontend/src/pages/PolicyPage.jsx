import React from 'react';
import { useParams, Link } from 'react-router-dom';

const POLICIES = {
  'dieu-khoan': {
    title: '1. Điều khoản sử dụng Website GiftCraft',
    body: 'Website GiftCraft phục vụ kinh doanh quà tặng cá nhân hóa theo mô hình B2C (môi trường thử nghiệm học thuật môn Thương mại điện tử). Khách hàng cam kết cung cấp thông tin giao nhận chính xác và không thực hiện hành vi can thiệp hệ thống.',
  },
  'bao-mat': {
    title: '2. Chính sách bảo mật thông tin & Dữ liệu cá nhân',
    body: 'Tuân thủ Luật Bảo vệ dữ liệu cá nhân: GiftCraft chỉ thu thập họ tên, email, số điện thoại và địa chỉ giao quà khi khách đặt hàng; mật khẩu được mã hóa bcrypt; không chia sẻ dữ liệu cho bên thứ ba ngoài mục đích giao nhận.',
  },
  'thanh-toan': {
    title: '3. Chính sách thanh toán',
    body: 'Hỗ trợ 2 hình thức: Thanh toán khi nhận hàng (COD) và Thanh toán trực tuyến qua VNPay Sandbox. Riêng các đơn hàng gửi tặng trực tiếp có tích chọn Ẩn giá tiền trên phiếu giao hàng bắt buộc thanh toán trước qua VNPay (không áp dụng COD) để tránh thu tiền người được tặng. Mọi giá trị đơn hàng, phí thiệp, phí gói quà và mã giảm giá được xác thực tập trung tại máy chủ.',
  },
  'giao-hang': {
    title: '4. Chính sách giao hàng & Đóng gói chống sốc',
    body: 'Nội thành TP.HCM: Tiêu chuẩn 20.000đ (1–2 ngày) hoặc Hỏa tốc 45.000đ (2–4 giờ). Ngoại tỉnh: 35.000đ (3–5 ngày). Miễn phí vận chuyển cho đơn từ 500.000đ. Các sản phẩm dễ vỡ (nến thơm, ly sứ, hoa khô) được bọc chống sốc 2 lớp và hỗ trợ ẩn giá tiền trên phiếu giao hàng.',
  },
  'doi-tra': {
    title: '5. Chính sách đổi trả & Hoàn tiền',
    body: 'Khách hàng được yêu cầu đổi trả/hoàn tiền trong vòng 48 giờ kể từ khi nhận hàng nếu hộp quà bị móp vỡ, thiếu món hoặc sai lời chúc thiệp (khuyến khích cung cấp ảnh/video mở hộp). Tồn kho chỉ được nhập lại sau khi cửa hàng kiểm tra hàng hoàn.',
  },
  'hop-qua-ca-nhan-hoa': {
    title: '6. Chính sách đặt & Hủy hộp quà cá nhân hóa',
    body: 'Khách hàng chỉ được tự hủy đơn hàng TRƯỚC KHI cửa hàng bấm Xác nhận đơn hàng (trạng thái Chờ xác nhận, trong vòng 30 phút kể từ lúc đặt) hoặc khi đơn đang Chờ thanh toán VNPay. Sau khi cửa hàng đã xác nhận đơn để chuẩn bị thiệp/gói quà, khách không thể tự hủy mà cần liên hệ CSKH. Đơn thanh toán VNPay quá 15 phút chưa hoàn tất sẽ tự động hủy và hoàn lại tồn kho từng sản phẩm cùng lượt voucher.',
  },
  'khieu-nai': {
    title: '7. Chính sách giải quyết khiếu nại',
    body: 'Mọi khiếu nại gửi qua trang Đơn hàng của tôi sẽ được Quản trị viên tiếp nhận, đối soát và phản hồi phương án hoàn tiền hoặc gửi bù trong vòng 24 giờ làm việc.',
  },
};

export default function PolicyPage() {
  const { slug } = useParams();
  const item = POLICIES[slug] || POLICIES['dieu-khoan'];

  return (
    <div className="max-w-4xl mx-auto px-4 py-10">
      <div className="bg-white rounded-2xl border border-slate-200 p-8">
        <h1 className="text-2xl font-bold text-slate-900 mb-4">{item.title}</h1>
        <p className="text-slate-700 leading-relaxed">{item.body}</p>
        <div className="mt-8 pt-4 border-t border-slate-100 flex flex-wrap gap-2 text-xs">
          {Object.entries(POLICIES).map(([k, v]) => (
            <Link key={k} to={`/policy/${k}`} className={`px-3 py-1.5 rounded-lg border ${k === slug ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-200 hover:bg-slate-50'}`}>
              {v.title}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
