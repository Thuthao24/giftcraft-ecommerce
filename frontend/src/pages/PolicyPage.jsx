import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Gift,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquareWarning,
  Phone,
  RotateCcw,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import STORE_CONTACT from '../config/storeContact';
import { useShopSettings } from '../utils/settings';

const POLICY_LIST = [
  { slug: 'dieu-khoan', shortTitle: '1. Điều khoản sử dụng', icon: FileText },
  { slug: 'bao-mat', shortTitle: '2. Bảo mật thông tin', icon: ShieldCheck },
  { slug: 'thanh-toan', shortTitle: '3. Thanh toán', icon: CreditCard },
  { slug: 'giao-hang', shortTitle: '4. Giao hàng & chống sốc', icon: Truck },
  { slug: 'doi-tra', shortTitle: '5. Đổi trả & hoàn tiền', icon: RotateCcw },
  { slug: 'hop-qua-ca-nhan-hoa', shortTitle: '6. Đặt & hủy hộp quà', icon: Gift },
  { slug: 'khieu-nai', shortTitle: '7. Giải quyết khiếu nại', icon: MessageSquareWarning },
];

function formatZoneLabel(zone) {
  if (zone === 'inner_city') return 'Nội thành TP.HCM';
  if (zone === 'outer_province') return 'Ngoại tỉnh';
  return 'Toàn quốc';
}

function ContactSupportCard({ heading = 'Thông tin liên hệ & Kho tiếp nhận GiftCraft' }) {
  return (
    <div className="mt-5 p-4 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2 text-xs sm:text-sm text-slate-700">
      <div className="font-bold text-slate-900">{heading}</div>
      <div className="grid sm:grid-cols-2 gap-2">
        <a
          href={STORE_CONTACT.hotlineHref}
          className="inline-flex items-center gap-2 text-brand-700 font-semibold hover:underline"
        >
          <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Hotline: {STORE_CONTACT.hotlineDisplay}</span>
        </a>
        <a
          href={STORE_CONTACT.emailHref}
          className="inline-flex items-center gap-2 text-brand-700 font-semibold hover:underline break-all"
        >
          <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Email: {STORE_CONTACT.email}</span>
        </a>
        <div className="inline-flex items-start gap-2 sm:col-span-2">
          <MapPin className="w-4 h-4 text-brand-600 mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            <strong>Địa chỉ kho & tiếp nhận hoàn:</strong> {STORE_CONTACT.address}
          </span>
        </div>
        <div className="inline-flex items-center gap-2">
          <Clock className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
          <span>Giờ làm việc: {STORE_CONTACT.workingHours}</span>
        </div>
        <a
          href={STORE_CONTACT.zaloUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sky-700 font-semibold hover:underline"
        >
          <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Zalo CSKH: zalo.me/{STORE_CONTACT.hotlineRaw}</span>
        </a>
      </div>
    </div>
  );
}

// A threshold of 0 waives the fee on every order, the same rule the checkout uses
function freeshipText(method) {
  const cap = Number(method.max_freeship_discount);
  const capText = cap ? ` (giảm tối đa ${formatVND(cap)})` : '';
  const threshold = Number(method.free_shipping_threshold || 0);
  if (Number(method.fee) === 0 || !threshold) return `Mọi đơn hàng${capText}`;
  return `Đơn sau giảm từ ${formatVND(threshold)}${capText}`;
}

export default function PolicyPage() {
  const { slug } = useParams();
  const activeSlug = POLICY_LIST.some((p) => p.slug === slug) ? slug : 'dieu-khoan';
  const [shippingMethods, setShippingMethods] = useState([]);
  const [loadingShipping, setLoadingShipping] = useState(true);
  const settings = useShopSettings();

  useEffect(() => {
    let active = true;
    setLoadingShipping(true);
    api
      .get('/shipping/methods')
      .then((r) => {
        if (active) setShippingMethods(r.data?.data || []);
      })
      .catch(() => {
        if (active) setShippingMethods([]);
      })
      .finally(() => {
        if (active) setLoadingShipping(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const renderPolicyBody = () => {
    switch (activeSlug) {
      case 'dieu-khoan':
        return {
          title: '1. Điều khoản sử dụng Website GiftCraft',
          subtitle: 'Quy định chung khi mua sắm quà tặng cá nhân hóa tại GiftCraft',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">1.1. Phạm vi áp dụng</h2>
                <p>
                  Website <strong>{STORE_CONTACT.brandName}</strong> cung cấp dịch vụ đặt mua quà tặng chọn lọc,
                  bộ hộp quà phối sẵn (Combo) và tự thiết kế hộp quà cá nhân hóa (Gift Box Builder) kèm dịch vụ
                  viết thiệp chúc mừng, gói quà chống sốc và giao quà trực tiếp đến người nhận.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">1.2. Trách nhiệm của khách hàng</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Cung cấp đầy đủ, chính xác thông tin người nhận (họ tên, số điện thoại và địa chỉ đến phường, xã) để việc giao quà diễn ra đúng hẹn.</li>
                  <li>Chịu trách nhiệm về tính hợp pháp và lịch sự của nội dung lời chúc ghi trên thiệp (tối đa 100 ký tự).</li>
                  <li>Không sử dụng công cụ tự động gây quá tải, can thiệp mã nguồn, gian lận mã giảm giá hoặc làm sai lệch đánh giá sản phẩm.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">1.3. Minh bạch giá bán & tồn kho</h2>
                <p>
                  Mọi đơn giá sản phẩm, phí vỏ hộp, phí thiệp, phí gói quà, ưu đãi voucher và phí vận chuyển đều
                  được kiểm tra lại khi bạn bấm đặt hàng. Nếu giá vừa thay đổi, web sẽ hiện giá cũ và giá mới để bạn
                  đồng ý trước khi tạo đơn. Mỗi món trong hộp đều được giữ hàng riêng nên shop không nhận quá số đang có.
                </p>
              </section>
            </div>
          ),
        };

      case 'bao-mat':
        return {
          title: '2. Chính sách bảo mật thông tin & Dữ liệu cá nhân',
          subtitle: 'Cam kết bảo vệ quyền riêng tư khách hàng và người nhận quà',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">2.1. Thông tin thu thập</h2>
                <p>
                  GiftCraft chỉ thu thập các thông tin cần thiết để xử lý đơn hàng và chăm sóc khách hàng, bao gồm:
                  họ tên, email, số điện thoại, địa chỉ giao hàng, thông tin người nhận quà (nếu gửi tặng) và lịch sử giao dịch.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">2.2. Biện pháp bảo vệ dữ liệu</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Mật khẩu của bạn được lưu ở dạng đã che. Nhân viên GiftCraft cũng không đọc được.</li>
                  <li>Khi đăng ký hoặc quên mật khẩu, bạn cần nhập mã 6 số gửi qua email để xác nhận đúng chủ tài khoản.</li>
                  <li>Khi bạn đổi mật khẩu, mọi thiết bị đang đăng nhập sẽ bị đăng xuất.</li>
                  <li>Tài khoản ngân hàng bạn nhập để nhận tiền hoàn chỉ quản lý cửa hàng xem được.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">2.3. Phạm vi chia sẻ thông tin</h2>
                <p>
                  GiftCraft tuyệt đối không bán hoặc trao đổi dữ liệu cá nhân cho bên thứ ba. Thông tin giao nhận
                  chỉ được cung cấp có giới hạn cho đơn vị vận chuyển và cổng thanh toán nhằm hoàn tất giao đơn
                  theo yêu cầu của khách hàng.
                </p>
              </section>

              <ContactSupportCard heading="Liên hệ về quyền dữ liệu cá nhân" />
            </div>
          ),
        };

      case 'thanh-toan':
        return {
          title: '3. Chính sách thanh toán',
          subtitle: 'Linh hoạt COD, thanh toán trực tuyến VNPay và quy định đơn Quà tặng Ẩn giá',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">3.1. Các phương thức thanh toán được hỗ trợ</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Thanh toán khi nhận hàng (COD):</strong> Khách hàng thanh toán tiền mặt trực tiếp cho nhân
                    viên giao hàng khi nhận hộp quà. Áp dụng cho các đơn hàng thông thường không bật tùy chọn Ẩn giá.
                  </li>
                  <li>
                    <strong>Thanh toán trước qua VNPay:</strong> Trả tiền trực tuyến ngay sau khi đặt hàng.
                  </li>
                </ul>
                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs sm:text-sm">
                  <strong>Lưu ý:</strong> Cổng VNPay trên web hiện là <strong>bản thử nghiệm</strong>, dùng thẻ thử do
                  VNPay cấp và không trừ tiền thật. Vui lòng không nhập thông tin thẻ thật của bạn.
                </div>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">3.2. Quy định bắt buộc với đơn Quà tặng Ẩn giá</h2>
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm">
                  Khi khách hàng chọn tùy chọn <strong>“Không in giá tiền trên phiếu giao hàng”</strong> để gửi tặng
                  trực tiếp cho người thân/đối tác, đơn hàng <strong>bắt buộc thanh toán trước qua VNPay</strong>{' '}
                  (không áp dụng COD) để đảm bảo người nhận quà không bị thu tiền và hoàn toàn không thấy giá trị món quà.
                </div>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">3.3. Thời hạn giữ chỗ VNPay & Hoàn tiền trả trước</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Đơn chờ thanh toán VNPay được giữ hàng và mã ưu đãi <strong>15 phút</strong> kể từ lúc đặt. Nếu thanh
                    toán bị lỗi hoặc bạn lỡ bấm hủy, trong thời gian này bạn vẫn thanh toán lại hoặc đổi sang trả tiền khi
                    nhận hàng được. Quá 15 phút, đơn tự hủy.
                  </li>
                  <li>
                    Nếu đơn hàng đã thanh toán VNPay thành công nhưng sau đó hủy hợp lệ hoặc giao thất bại, đơn hàng được
                    chuyển sang trạng thái <strong>Chờ hoàn tiền</strong>. Bạn nhập tài khoản ngân hàng nhận tiền khi hủy
                    hoặc trong trang Đơn hàng của tôi. Khi chuyển xong, bạn nhận email kèm mã giao dịch.
                  </li>
                </ul>
              </section>
            </div>
          ),
        };

      case 'giao-hang':
        return {
          title: '4. Chính sách giao hàng & Đóng gói chống sốc',
          subtitle: 'Biểu phí vận chuyển cập nhật trực tiếp từ hệ thống & tiêu chuẩn bảo vệ hộp quà',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-3">
                <h2 className="font-bold text-base text-slate-900">4.1. Biểu phí vận chuyển & Ngưỡng miễn phí (Freeship)</h2>
                <p>
                  Biểu phí bên dưới được đồng bộ trực tiếp theo các gói vận chuyển đang hoạt động tại GiftCraft.
                  <strong> Điều kiện Freeship được tính trên tổng tiền hàng sau khi đã trừ mã giảm giá (voucher).</strong>
                </p>

                {loadingShipping ? (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500 animate-pulse">
                    Đang tải biểu phí vận chuyển hiện hành...
                  </div>
                ) : shippingMethods.length === 0 ? (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
                    Hiện chưa tải được danh sách gói vận chuyển. Vui lòng thử tải lại trang hoặc liên hệ Hotline{' '}
                    <strong>{STORE_CONTACT.hotlineDisplay}</strong> để được báo phí nhanh nhất.
                  </div>
                ) : (
                  <>
                    {/* Mobile stacked cards (zero horizontal clipping at 375px) */}
                    <div className="sm:hidden space-y-2.5">
                      {shippingMethods.map((m) => (
                        <div key={m.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-slate-900 text-xs leading-snug">{m.name}</span>
                            <span className="font-extrabold text-brand-700 text-xs shrink-0 whitespace-nowrap">
                              {formatVND(m.fee)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 font-medium">
                              {formatZoneLabel(m.zone)}
                            </span>
                            <span>Dự kiến: {m.estimated_days}</span>
                          </div>
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {freeshipText(m)}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Tablet/Desktop crisp table */}
                    <div className="hidden sm:block overflow-hidden rounded-xl border border-slate-200">
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                            <th className="py-2.5 px-3.5 font-semibold">Gói vận chuyển</th>
                            <th className="py-2.5 px-3.5 font-semibold">Khu vực</th>
                            <th className="py-2.5 px-3.5 font-semibold">Thời gian dự kiến</th>
                            <th className="py-2.5 px-3.5 font-semibold text-right">Phí ship</th>
                            <th className="py-2.5 px-3.5 font-semibold text-right">Miễn phí từ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {shippingMethods.map((m) => (
                            <tr key={m.id} className="hover:bg-rose-50/40 transition-colors">
                              <td className="py-2.5 px-3.5 font-semibold text-slate-900">{m.name}</td>
                              <td className="py-2.5 px-3.5 text-slate-600">{formatZoneLabel(m.zone)}</td>
                              <td className="py-2.5 px-3.5 text-slate-600">{m.estimated_days}</td>
                              <td className="py-2.5 px-3.5 text-right font-bold text-brand-700 whitespace-nowrap">
                                {formatVND(m.fee)}
                              </td>
                              <td className="py-2.5 px-3.5 text-right font-semibold text-emerald-700">
                                {freeshipText(m)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">4.2. Quy định lịch hẹn giao & khung giờ</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Nội thành TP.HCM — Giao hỏa tốc (2–4 giờ):</strong> Hỗ trợ giao trong ngày theo 3 khung giờ
                    (08:00–12:00, 13:00–17:00, 17:00–21:00). Đơn cần đặt trước ít nhất <strong>2 giờ</strong> so với giờ
                    đóng khung để đội ngũ chuẩn bị hộp quà và viết thiệp.
                    {settings.express_excluded_areas.length > 0 && (
                      <> Chưa giao hỏa tốc tới: {settings.express_excluded_areas.join(', ')}.</>
                    )}
                  </li>
                  <li>
                    <strong>Nội thành TP.HCM — Giao tiêu chuẩn (1–2 ngày):</strong> Nhận chọn ngày giao từ ngày kế tiếp trở đi.
                  </li>
                  <li>
                    <strong>Đơn ngoại tỉnh:</strong> Đóng thùng carton 5 lớp chống sốc và bàn giao các đơn vị vận chuyển uy tín
                    (GHN, GHTK, Viettel Post), giao trong giờ hành chính theo hành trình hãng vận chuyển.
                  </li>
                  <li>
                    <strong>Đặt trước:</strong> Bạn có thể hẹn ngày giao trước tối đa <strong>{settings.delivery_max_days} ngày</strong>.
                  </li>
                  <li>
                    <strong>Người nhận vắng nhà:</strong> Cửa hàng liên hệ để hẹn giao lại, tối đa <strong>2 lần</strong>. Nếu vẫn
                    không giao được, hàng quay về kho và tiền trả trước được hoàn lại.
                  </li>
                  <li>
                    <strong>Đổi thông tin giao:</strong> Trước khi hộp quà được đóng gói, bạn có thể gọi cửa hàng để sửa tên, số
                    điện thoại, địa chỉ cùng khu vực, ngày giờ giao và lời chúc.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">4.3. Tiêu chuẩn đóng gói chống sốc & Ẩn giá</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Mọi món quà dễ vỡ (nến thơm hũ thủy tinh, hoa khô, hộp cứng) đều được lót giấy rơm và bọc chống sốc 2 lớp.</li>
                  <li>Hỗ trợ in phiếu giao hàng <strong>ẩn hoàn toàn đơn giá và tổng tiền</strong> đối với đơn quà tặng đã thanh toán trước.</li>
                </ul>
              </section>
            </div>
          ),
        };

      case 'doi-tra':
        return {
          title: '5. Chính sách đổi trả & Hoàn tiền',
          subtitle: 'Bảo vệ quyền lợi khách hàng trong 48 giờ sau khi nhận hộp quà',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">5.1. Thời hạn & điều kiện tiếp nhận</h2>
                <p>
                  Khách hàng có quyền gửi yêu cầu đổi trả hoặc hoàn tiền trong vòng <strong>48 giờ</strong> kể từ thời
                  điểm đơn hàng giao thành công nếu phát sinh một trong các trường hợp sau:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Hộp quà bị móp méo nghiêm trọng, rách vỡ hoặc sản phẩm bên trong hư hại do quá trình vận chuyển.</li>
                  <li>Giao thiếu sản phẩm, giao nhầm mẫu hộp/màu sắc hoặc viết sai nội dung lời chúc trên thiệp so với đơn đặt.</li>
                  <li>Sản phẩm gặp lỗi kỹ thuật từ nhà sản xuất (bấc nến lỗi, hư khóa kéo gấu bông, hoa khô rụng nặng).</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">5.2. Quy trình xác minh & nhập kho hàng hoàn</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Khách hàng gửi yêu cầu trực tiếp tại trang <Link to="/orders" className="text-brand-600 font-semibold hover:underline">Đơn hàng của tôi</Link> , chọn món bị lỗi và gửi tối đa 3 ảnh chụp từ điện thoại.</li>
                  <li>GiftCraft phản hồi cách xử lý trong vòng <strong>24 giờ làm việc</strong>, theo mong muốn bạn chọn khi gửi yêu cầu.</li>
                  <li>Tồn kho chỉ được kiểm đếm và nhập lại từng sản phẩm nguyên vẹn sau khi kho GiftCraft đã nhận lại kiện hàng hoàn thực tế.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">5.3. Ba cách xử lý</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li><strong>Gửi bù món lỗi:</strong> Cửa hàng gửi món thay thế bằng một đơn 0đ. Bạn theo dõi được đơn này trên web.</li>
                  <li><strong>Đổi món khác:</strong> Bạn gửi lại món cũ, cửa hàng gửi món khác đã thống nhất. Bạn không trả thêm tiền.</li>
                  <li><strong>Hoàn tiền:</strong> Hoàn cả đơn hoặc chỉ giá trị món lỗi, chuyển vào tài khoản ngân hàng bạn cung cấp.</li>
                </ul>
              </section>

              <ContactSupportCard heading="Địa chỉ kho nhận hàng hoàn & Kênh hỗ trợ đổi trả" />
            </div>
          ),
        };

      case 'hop-qua-ca-nhan-hoa':
        return {
          title: '6. Chính sách đặt & Hủy hộp quà cá nhân hóa',
          subtitle: 'Minh bạch quy định tự hủy 30 phút và giữ chỗ thanh toán VNPay 15 phút',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">6.1. Điều kiện khách hàng được tự hủy đơn</h2>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Đơn COD / Chờ xác nhận:</strong> Khách hàng có thể tự bấm hủy đơn ngay tại trang{' '}
                    <Link to="/orders" className="text-brand-600 font-semibold hover:underline">Đơn hàng của tôi</Link>{' '}
                    trong vòng <strong>30 phút</strong> kể từ lúc đặt hàng và <strong>trước khi cửa hàng bấm Xác nhận</strong>.
                  </li>
                  <li>
                    <strong>Đơn chờ thanh toán VNPay:</strong> Nếu không thanh toán trong 15 phút, đơn tự hủy và bạn không mất gì.
                  </li>
                  <li>
                    <strong>Đơn đã thanh toán VNPay:</strong> Tự hủy được trong vòng <strong>30 phút</strong> kể từ lúc đặt và
                    trước khi cửa hàng đóng gói. Bạn nhập tài khoản ngân hàng để nhận lại tiền.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">6.2. Khi không còn tự hủy được</h2>
                <p>
                  Do hộp quà cá nhân hóa đòi hỏi thợ thủ công chọn hộp, phối từng món, thắt ruy băng và viết thiệp riêng
                  theo tên người nhận, khi quá thời hạn ở trên bạn không tự hủy được nữa. Nếu cần thay đổi gấp, vui lòng gọi ngay Hotline{' '}
                  <a href={STORE_CONTACT.hotlineHref} className="text-brand-600 font-bold hover:underline">
                    {STORE_CONTACT.hotlineDisplay}
                  </a>{' '}
                  để được kiểm tra tiến độ đóng gói thực tế.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">6.3. Đơn VNPay quá 15 phút chưa thanh toán</h2>
                <p>
                  Đơn chọn thanh toán VNPay nhưng chưa trả tiền trong vòng <strong>15 phút</strong> sẽ tự hủy. Mã giảm giá
                  được trả lại để bạn dùng cho đơn sau.
                </p>
              </section>
            </div>
          ),
        };

      case 'khieu-nai':
      default:
        return {
          title: '7. Chính sách giải quyết khiếu nại',
          subtitle: 'Cam kết tiếp nhận nhanh và phản hồi minh bạch trong 24 giờ làm việc',
          content: (
            <div className="space-y-5 text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">7.1. Quy trình 4 bước giải quyết khiếu nại</h2>
                <ol className="space-y-2">
                  {[
                    'Bước 1 — Tiếp nhận: Khách hàng gửi khiếu nại kèm mã đơn qua trang Đơn hàng của tôi, Hotline, Zalo hoặc Email CSKH. GiftCraft xác nhận tiếp nhận trong vòng 2 giờ làm việc.',
                    'Bước 2 — Đối soát: Bộ phận vận hành kiểm tra hình ảnh đóng gói tại kho, hành trình vận đơn ĐVVC và ảnh/video mở hộp do khách hàng cung cấp.',
                    'Bước 3 — Đề xuất phương án: Phản hồi phương án xử lý rõ ràng (gửi bù quà mới, đổi sản phẩm lỗi hoặc hoàn tiền chuyển khoản) trong tối đa 24 giờ làm việc.',
                    'Bước 4 — Hoàn tất & đóng hồ sơ: Thực hiện bồi hoàn/gửi bù đúng cam kết, cung cấp mã giao dịch hoàn tiền (nếu có) và xác nhận mức độ hài lòng của khách hàng.',
                  ].map((step) => (
                    <li key={step} className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </section>

              <ContactSupportCard heading="Đầu mối tiếp nhận khiếu nại & Chăm sóc khách hàng chính thức" />
            </div>
          ),
        };
    }
  };

  const activePolicy = renderPolicyBody();

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
      {/* Mobile/Tablet Policy Switcher */}
      <div className="lg:hidden mb-5">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
          7 Chính sách & Quy định GiftCraft
        </div>
        <div className="flex flex-wrap gap-2">
          {POLICY_LIST.map((p) => {
            const isCurrent = p.slug === activeSlug;
            return (
              <Link
                key={p.slug}
                to={`/policy/${p.slug}`}
                aria-current={isCurrent ? 'page' : undefined}
                className={`max-lg:min-h-[44px] max-lg:inline-flex max-lg:items-center px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                  isCurrent
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-brand-300'
                }`}
              >
                {p.shortTitle}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Desktop Sticky Policy Navigation */}
        <aside className="hidden lg:block lg:col-span-1 lg:sticky lg:top-28 bg-white rounded-2xl border border-slate-200 p-3 space-y-1">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            7 Chính sách GiftCraft
          </div>
          {POLICY_LIST.map((p) => {
            const Icon = p.icon;
            const isCurrent = p.slug === activeSlug;
            return (
              <Link
                key={p.slug}
                to={`/policy/${p.slug}`}
                aria-current={isCurrent ? 'page' : undefined}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                  isCurrent
                    ? 'bg-rose-50 text-brand-700 border border-rose-200'
                    : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isCurrent ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                <span className="leading-snug">{p.shortTitle}</span>
              </Link>
            );
          })}
        </aside>

        {/* Policy Detail Content */}
        <article className="min-w-0 lg:col-span-3 bg-white rounded-2xl border border-slate-200 p-5 sm:p-8 shadow-sm">
          <header className="pb-5 mb-6 border-b border-slate-100">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 text-brand-700 text-xs font-semibold mb-2.5">
              Chính sách chính thức · {STORE_CONTACT.brandName}
            </span>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight">
              {activePolicy.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1.5">{activePolicy.subtitle}</p>
          </header>

          {activePolicy.content}
        </article>
      </div>
    </div>
  );
}
