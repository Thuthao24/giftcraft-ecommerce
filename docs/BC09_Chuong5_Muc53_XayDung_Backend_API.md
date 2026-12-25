# CHƯƠNG 5: XÂY DỰNG WEBSITE GIFTCRAFT

## 5.1. Công nghệ và công cụ sử dụng

Hệ thống GiftCraft được xây dựng bằng bộ công nghệ JavaScript toàn phần (Full-stack JavaScript) hiện đại, gọn nhẹ và dễ triển khai:

| Thành phần | Công nghệ / Thư viện | Mục đích sử dụng |
|---|---|---|
| **Frontend** | ReactJS 18, Vite 6, React Router DOM v6 | Xây dựng ứng dụng trang đơn (SPA), tối ưu tốc độ tải bằng `React.lazy` code-splitting. |
| **Giao diện & Biểu đồ** | Tailwind CSS 3, Lucide Icons, Chart.js (`react-chartjs-2`) | Thiết kế giao diện Responsive chuẩn thương mại điện tử và vẽ biểu đồ thống kê Admin. |
| **Giao tiếp HTTP** | Axios | Gọi RESTful API, tự đính kèm JWT token và hiển thị thông báo khi server đang khởi động lại. |
| **Backend** | Node.js (>= 20), Express.js 4 | Xây dựng RESTful API theo kiến trúc Modular Monolith (12 module nghiệp vụ). |
| **Cơ sở dữ liệu** | MySQL 8.0 (`mysql2`), SQLite (chế độ test/dev) | Lưu trữ 24 bảng chuẩn hóa 3NF, hỗ trợ Transaction InnoDB chống bán vượt tồn kho. |
| **Bảo mật & Tiện ích** | `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit`, `nodemailer`, `crypto` | Băm mật khẩu, xác thực JWT, gửi email Gmail OTP, ký chữ ký VNPay `HMAC-SHA512`. |
| **Kiểm thử & Công cụ** | Node Test Runner (`node:test`), Faker.js, Postman, Git/GitHub, Docker | Viết 25 bộ kiểm thử tự động API, sinh dữ liệu mô phỏng, quản lý mã nguồn và CI/CD. |

---

## 5.2. Nguồn dữ liệu và phương pháp thu thập dữ liệu

Dữ liệu trên website GiftCraft được phân tách minh bạch thành **dữ liệu sản phẩm thật** và **dữ liệu vận hành mô phỏng** phục vụ kiểm thử, trình diễn:
- **Dữ liệu sản phẩm thật (đồng bộ từ Google Sheets `products_master`):** Gồm **60 sản phẩm quà tặng thật** (`SP001`–`SP060`) phân bổ đều cho 6 danh mục cốt lõi (*Gấu bông*, *Nến thơm*, *Hoa khô*, *Sổ tay & Bút*, *Móc khóa*, *Ly, cốc*) kèm đầy đủ thông số thực tế (mã SKU, tên, mô tả, giá vốn, giá bán, kích thước, chất liệu, màu sắc, trọng lượng, đơn vị sức chứa, bộ thẻ gợi ý và ảnh sản phẩm lưu cục bộ). Script `database/sync_products_master.js` cho phép đồng bộ lặp lại an toàn theo mã SKU mà không gây trùng lặp dữ liệu.
- **Dữ liệu bao bì và Combo tự thiết kế:** Bổ sung **20 sản phẩm bao bì** gồm 10 mẫu hộp quà (Size S, M, L), 5 mẫu thiệp chúc mừng và 5 kiểu gói quà/ruy băng, cùng **15 Combo quà tặng phối sẵn** (`CB01`–`CB15`) tiết kiệm 10% so với mua lẻ và **10 mã Voucher** phủ đủ các kịch bản (công khai, nhập tay, giảm theo %, giảm cố định, hết hạn, hết lượt).
- **Dữ liệu mô phỏng (có gắn cờ `is_simulated`):** Script `database/seed.js` sử dụng `@faker-js/faker` sinh tự động **100 khách hàng giả lập** (cộng 2 tài khoản demo Khách hàng/Admin), **300 đơn hàng mô phỏng** có giá trị khớp chính xác giá sản phẩm và **80 đánh giá sản phẩm** từ các đơn đã hoàn tất. Việc mô phỏng này giúp kiểm chứng trực quan biểu đồ doanh thu, lợi nhuận gộp và cảnh báo tồn kho trên trang quản trị.

---

## 5.3. Xây dựng chức năng khách hàng

Phân hệ khách hàng được xây dựng đầy đủ từ khâu đăng ký tài khoản đến hậu mãi sau mua:
- **Xác thực 2 bước qua Gmail OTP & quản lý tài khoản (`ProfileAuthPages.jsx`, `auth.routes.js`):** Người dùng đăng ký mới bắt buộc nhập số điện thoại hợp lệ và xác thực mã OTP 6 chữ số gửi về Gmail (chặn bỏ qua bước OTP, giới hạn gửi lại sau 60 giây và khóa sau 5 lần nhập sai). Sau khi đăng nhập, khách hàng có thể chỉnh sửa thông tin cá nhân, địa chỉ mặc định và đổi mật khẩu (tự động vô hiệu hóa mọi JWT cũ).
- **Trang chủ, danh mục & tìm kiếm lọc đa tiêu chí (`HomePage.jsx`, `ProductsPage.jsx`, `ProductDetailPage.jsx`, `catalog.routes.js`):** Hiển thị sản phẩm nổi bật, danh mục trực quan, tìm kiếm theo từ khóa và kết hợp nhiều bộ lọc (danh mục, khoảng giá, dịp tặng, đối tượng nhận, sắp xếp theo giá/mới nhất) có phân trang. Trang chi tiết hiển thị đầy đủ thông số sản phẩm, đơn vị sức chứa, tồn kho hiện tại và danh sách đánh giá xác thực.
- **Giỏ hàng đồng bộ DB, Ví Voucher & Theo dõi đơn hàng (`CartCheckoutPage.jsx`, `OrdersPage.jsx`, `cart.routes.js`, `voucher.routes.js`):** Giỏ hàng hỗ trợ đồng thời 3 loại mặt hàng (sản phẩm lẻ, hộp tự thiết kế, combo) và luôn cập nhật giá mới nhất từ máy chủ. Khách hàng có thể lưu Voucher vào ví cá nhân, hệ thống tự xếp hạng mã giảm giá có lợi nhất; khi đặt hàng bắt buộc nhập địa chỉ đủ 3 cấp và chọn lịch giao từ hiện tại trở đi. Trang đơn hàng cho phép theo dõi mốc thời gian trạng thái, tự hủy đơn trước khi xác nhận (trong 30 phút), gửi đánh giá xác thực khi hoàn tất và yêu cầu đổi trả trong 48 giờ.

---

## 5.4. Xây dựng chức năng thiết kế hộp quà cá nhân hóa

Tính năng lõi **Gift Box Builder** (`GiftBoxBuilderPage.jsx`, `GiftBoxVisualPreview.jsx`, `giftbox.routes.js`) mang lại trải nghiệm tự tay phối hộp quà trực quan:
- **Giao diện tương tác 4 bước:** (1) Chọn mẫu hộp quà theo kích thước và sức chứa (`6`, `10`, `15` đơn vị); (2) Chọn các món quà bỏ vào hộp với bộ lọc theo danh mục; (3) Chọn mẫu thiệp chúc mừng và nhập lời chúc cá nhân hóa (tối đa 100 ký tự, có đếm ký tự trực tiếp); (4) Chọn kiểu giấy lụa/ruy băng gói quà.
- **Mô phỏng trực quan & thanh sức chứa thời gian thực:** Khung xem trước hiển thị hình ảnh mẫu hộp, các món quà đã chọn, thanh tiến độ sức chứa (`used/max`) và tự động khóa nút thêm khi món quà vượt quá sức chứa còn lại hoặc đã hết hàng.
- **Đồng bộ định giá phía Backend (`validateAndPriceGiftBox`):** Mọi cấu hình hộp quà đều được API `POST /api/giftbox/preview` và `POST /api/orders` kiểm tra lại độc lập: gộp các món trùng `product_id` để kiểm tra tồn kho, xác nhận đã chọn thiệp trả phí nếu có lời chúc, làm sạch thẻ HTML nhưng giữ nguyên ký tự cảm xúc như `<3`, và tính tổng giá hộp trực tiếp từ giá DB (`P_box + Σ (P_gift[i] × q[i]) + P_card + P_wrap`). Nếu khách thiết kế hộp trước khi đăng nhập, cấu hình hộp được bảo lưu và tự động thêm vào giỏ ngay sau khi đăng nhập thành công.

---

## 5.5. Xây dựng chức năng gợi ý quà tặng

Chức năng **Gift Recommendation** (`RecommendationPage.jsx`, `recommendation.routes.js`) hỗ trợ khách hàng chọn quà nhanh khi chưa biết mua gì:
- **Biểu mẫu chọn tiêu chí trực quan:** Khách hàng chọn nhanh đối tượng nhận (*Người yêu*, *Bạn bè*, *Mẹ*, *Đồng nghiệp*...), dịp tặng (*Sinh nhật*, *Valentine*, *8/3*, *Kỷ niệm*, *Giáng sinh*, *Tốt nghiệp*...), phong cách/sở thích và nhập khoảng ngân sách mong muốn.
- **Xử lý lọc và chấm điểm minh bạch (`POST /api/recommendations/suggest`):** Backend lọc bỏ toàn bộ sản phẩm hết hàng hoặc Combo có dù chỉ một thành phần hết hàng/ngừng bán, sau đó áp dụng bảng trọng số cộng điểm (`+10` nền, `+30` đối tượng, `+30` dịp tặng, `+25` sở thích, `+boost_score` từ quy tắc Admin và `+15` khi giá tối ưu từ 45%–100% ngân sách tối đa).
- **Hiển thị kết quả kèm lý do đề xuất:** Trả về tối đa 12 sản phẩm/combo có điểm cao nhất kèm tỷ lệ phù hợp và các nhãn lý do cụ thể (ví dụ: *Phù hợp tặng Người yêu*, *Hợp dịp Sinh nhật*), cho phép bấm xem chi tiết hoặc thêm thẳng vào giỏ hàng. Nếu ngân sách quá thấp không có sản phẩm phù hợp, hệ thống hiển thị thông báo hướng dẫn người dùng điều chỉnh tiêu chí.

---

## 5.6. Xây dựng chức năng quản trị và thống kê

Khu vực quản trị (`AdminDashboardPage.jsx`, `analytics.routes.js`, `crm.routes.js` và các tuyến `/admin/*`) cung cấp 10 phân hệ quản lý tập trung cho chủ cửa hàng:
- **Dashboard KPI và Biểu đồ Chart.js:** Hiển thị các chỉ số quan trọng gồm *Doanh thu thực nhận*, *Lợi nhuận gộp thực tế*, *Tổng số đơn hàng*, *Tổng tiền hoàn trả* và *Cảnh báo tồn kho thấp (< 5)*. Hệ thống sử dụng các truy vấn tổng hợp độc lập trên các bảng snapshot (`order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combo_items`) để tính chính xác giá vốn hàng bán (COGS) gồm cả vỏ hộp, thiệp và gói quà mà không bị lỗi nhân Descartes khi `JOIN` nhiều bảng con.
- **Quản lý vận hành toàn diện:** Cho phép thêm/sửa/ẩn/nhập kho sản phẩm kèm ghi nhật ký `inventory_logs`; tạo và bật/tắt Combo; xử lý trạng thái đơn hàng theo State Machine kèm gắn mã vận đơn và nhận chuông thông báo đơn mới (`admin_notifications`); quản lý Voucher (kèm khóa thủ công); điều chỉnh quy tắc gợi ý (`recommendation_rules`) và bảng phí vận chuyển; duyệt/phản hồi đánh giá, xử lý đổi trả/hoàn tiền và khóa/mở khóa tài khoản khách hàng (CRM).
- **Xuất báo cáo CSV an toàn:** Cung cấp chức năng tải danh sách đơn hàng dạng CSV đã xử lý trung hòa các ký tự đầu dòng (`=`, `+`, `-`, `@`) nhằm phòng chống lỗ hổng *CSV Formula Injection* khi mở bằng Excel.

---

## 5.7. Tích hợp thanh toán điện tử

Hệ thống hỗ trợ song song hai phương thức thanh toán **COD (Thanh toán khi nhận hàng)** và **VNPay Sandbox 2.1.0** (`vnpay.js`, `order.routes.js`, `VnpaySandboxPage.jsx`, `PaymentResultPage.jsx`):
- **Đặt hàng nguyên tử (Atomic Transaction):** Khi tạo đơn hàng (`POST /api/orders`), toàn bộ quá trình kiểm tra giá DB, kiểm tra Voucher (`FOR UPDATE`), lưu đơn hàng/snapshot và trừ tồn kho cho từng SKU (sản phẩm lẻ, vỏ hộp, thiệp, gói quà, quà bên trong và thành phần combo) chạy trong một giao dịch MySQL duy nhất. Câu lệnh `UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?` kết hợp khóa dòng InnoDB đảm bảo không bao giờ âm kho khi nhiều khách đặt cùng lúc.
- **Tạo chữ ký & chuyển hướng VNPay:** Tham số thanh toán được chuẩn hóa địa chỉ IPv4, bỏ dấu tiếng Việt ở `vnp_OrderInfo`, định dạng thời gian theo múi giờ **GMT+7** (`vnp_ExpireDate = +15 phút`), nhân `100` cho `vnp_Amount` và ký bằng thuật toán **`HMAC-SHA512`**.
- **Xác thực Callback, Idempotency và Tự động hoàn kho:** Tại hai endpoint `/api/payments/vnpay/return` và `/api/payments/vnpay/ipn`, Backend xác thực chữ ký bằng `crypto.timingSafeEqual`, đối chiếu khớp tuyệt đối `vnp_Amount`, đảm bảo xử lý lặp (Idempotency) không ghi đè dữ liệu và chặn hồi sinh đơn đã hủy. Nếu thanh toán thất bại, khách hủy giao dịch hoặc đơn quá hạn **15 phút**, hệ thống tự động chuyển `PAYMENT_FAILED`, hoàn trả toàn bộ tồn kho thành phần (có cờ `stock_restored` chống hoàn lặp) và khôi phục lượt Voucher cho khách.

---

## 5.8. Bảo mật và triển khai website

### 5.8.1. Các lớp bảo mật đã áp dụng
- **Xác thực và phân quyền:** Mật khẩu băm `bcryptjs`; JWT kèm kiểm tra `token_version` thu hồi ngay khi đăng xuất/đổi mật khẩu; tạm khóa tài khoản chống Brute-force; middleware `requireRole('admin')` chặn mọi truy cập trái quyền từ tài khoản khách hàng (`HTTP 403`).
- **Bảo vệ API và dữ liệu:** Áp dụng `helmet`, chính sách `CORS_ORIGINS` chặt chẽ trên môi trường production, giới hạn tần suất gọi API bằng `express-rate-limit` (toàn hệ thống, luồng đăng nhập/OTP và luồng đặt hàng), kiểm soát khóa chống đặt trùng `Idempotency-Key`, bỏ qua mọi giá gửi từ Client (*Backend-only Pricing*), lọc bỏ thẻ HTML/script chống XSS và ẩn hoàn toàn giá vốn `cost_price` trên mọi API công khai.
- **Kiểm chứng tự động:** Toàn bộ hệ thống được bao phủ bởi **25 bộ kiểm thử tự động** (`backend/tests/api.test.js`, đạt **25/25 PASS**) kết hợp script kiểm tra sẵn sàng triển khai (`scripts/verify_prod_readiness.js`) và cấu hình CI tự động trên GitHub Actions (`.github/workflows/ci.yml`).

### 5.8.2. Mô hình triển khai thực tế
Website GiftCraft được thiết kế sẵn sàng triển khai tách biệt 3 tầng với chi phí miễn phí phù hợp đồ án thực nghiệm:
- **Cơ sở dữ liệu:** Triển khai trên **Aiven MySQL Free Cloud** hỗ trợ kết nối mã hóa SSL (`DB_SSL=true`), nạp cấu trúc 24 bảng và dữ liệu mẫu qua lệnh `npm run seed`.
- **Backend API:** Triển khai lên **Render Web Service** thông qua cấu hình chuẩn trong file `render.yaml`, tích hợp endpoint `/api/health` kiểm tra kết nối DB trực tiếp và cơ chế đóng kết nối an toàn (*Graceful Shutdown*).
- **Frontend SPA:** Triển khai lên **Vercel** với cấu hình `frontend/vercel.json` định tuyến SPA (không lỗi 404 khi tải lại trang) và trỏ biến `VITE_API_URL` về máy chủ Backend API.
