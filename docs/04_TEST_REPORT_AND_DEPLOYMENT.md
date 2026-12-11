# GIAI ĐOẠN 7 & 8 – BÁO CÁO KIỂM THỬ, MA TRẬN TRUY VẾT & HƯỚNG DẪN TRIỂN KHAI

## 1. Kết quả kiểm thử tự động thực tế (`backend/tests/api.test.js`)

Lệnh thực thi: `npm --prefix d:\TMDT\giftcraft-ecommerce\backend test` (chạy trên Node.js v24.21.0 với Express HTTP Server thật + DB đã seed đủ 8 danh mục, 80 sản phẩm, 15 combo, 10 voucher, dữ liệu đơn hàng mô phỏng):

| Nhóm Test Case | Nội dung kiểm chứng thực tế | Kết quả |
| :--- | :--- | :---: |
| **TC01 & TC02** | Đăng ký tài khoản (bcrypt), đăng nhập đúng, từ chối sai mật khẩu (401), không lộ `password_hash` | **PASSED** |
| **TC03** | Phân quyền RBAC chặn Customer gọi `/api/admin/analytics/dashboard` (HTTP 403) | **PASSED** |
| **TC04 & TC05** | Kiểm tra đủ 8 danh mục, 80 sản phẩm, tìm kiếm từ khóa & lọc đa tiêu chí theo giá | **PASSED** |
| **TC06–TC10** | Gift Box Builder: kiểm tra sức chứa hợp lệ, chặn vượt sức chứa (400), chặn lời chúc > 100 ký tự (400), tính đúng `giá hộp + món + phí thiệp + phí gói` | **PASSED** |
| **TC11 & TC12** | Gợi ý quà tặng theo quy tắc (không AI) lọc đúng ngân sách & trả gợi ý hữu ích khi ngân sách quá thấp | **PASSED** |
| **TC15 & TC16** | Voucher hợp lệ (`GIFT10`) giảm đúng 10%; từ chối mã hết hạn (`EXPIRED2025`) và hết lượt (`SOLDOUT`) | **PASSED** |
| **TC17–TC20** | Đặt hộp quà nguyên tử, **chống sửa giá từ Client** (Backend bỏ qua `price: 1` & `total_amount: 1`), kiểm tra `Idempotency-Key`, chống IDOR (403 khi xem đơn người khác), xác thực chữ ký VNPay HMAC-SHA512 & tự động hoàn kho từng thành phần khi giao dịch hủy/thất bại | **PASSED** |
| **Concurrency Test** | 2 khách hàng đồng thời đặt sản phẩm cuối cùng (`stock = 1`): đúng 1 đơn `201 Created`, 1 đơn `409 Conflict`, tồn kho cuối `= 0` (không âm) | **PASSED** |
| **UC06, UC18, UC25, UC15** | Vòng đời đơn hàng (chặn nhảy cóc trạng thái 400), chặn đánh giá trước khi Hoàn thành (403), gửi yêu cầu đổi trả không tự cộng kho sớm, Admin hoàn tiền + nhập kho và chặn hoàn tiền lặp (409), Dashboard cảnh báo tồn `< 5` & xuất CSV | **PASSED** |

**Tổng kết Backend Tests:** `9/9 suites PASSED (0 failed)`.

## 2. Ma trận Truy vết Chức năng (Functional Traceability Matrix – T12)

| Mã | Chức năng | Vai trò | Module Backend | API | Frontend | Kiểm thử | Trạng thái |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| UC01 | Đăng ký tài khoản | Guest | `auth` | `POST /api/auth/register` | `AuthPage` | TC01 | **Passed** |
| UC02 | Đăng nhập / Đăng xuất | Customer, Admin | `auth` | `POST /api/auth/login` | `AuthPage`, `Navbar` | TC02 | **Passed** |
| UC03 | Quản lý thông tin cá nhân | Customer | `auth` | `GET/PUT /api/auth/profile, /password` | `ProfilePage` | Verified | **Passed** |
| UC04 | Xem danh mục & chi tiết SP | Guest, Customer | `catalog` | `GET /api/categories, /products/:id` | `HomePage`, `ProductDetailPage` | TC04 | **Passed** |
| UC05 | Tìm kiếm & lọc sản phẩm | Guest, Customer | `catalog` | `GET /api/products?q=&category=&...` | `ProductsPage` | TC05 | **Passed** |
| UC06 | Đánh giá sản phẩm | Customer, Admin | `review` | `POST /api/reviews`, `PATCH/DELETE /api/reviews/admin/:id` | `ProductDetailPage` | UC06 Test | **Passed** |
| UC07 | Thiết kế hộp quà | Guest, Customer | `giftbox` | `GET /api/giftbox/options`, `POST /preview` | `GiftBoxBuilderPage` | TC06–09 | **Passed** |
| UC08 | Viết thiệp & chọn kiểu gói | Guest, Customer | `giftbox` | `POST /api/giftbox/preview` | `GiftBoxBuilderPage` | TC09–10 | **Passed** |
| UC09 | Nhận gợi ý quà tặng | Guest, Customer | `recommendation` | `POST /api/recommendations/suggest` | `RecommendationPage` | TC11–12 | **Passed** |
| UC10 | Quản lý giỏ hàng | Guest, Customer | `cart` | `/api/cart/*` + Guest `localStorage` | `CartCheckoutPage` | Verified | **Passed** |
| UC11 | Áp dụng voucher | Customer | `voucher` | `POST /api/vouchers/validate` | `CartCheckoutPage` | TC15–16 | **Passed** |
| UC12 | Đặt hàng (trừ kho từng món) | Customer | `order` | `POST /api/orders` | `CartCheckoutPage` | TC19–20, Race | **Passed** |
| UC13 | Thanh toán VNPay Sandbox / COD | Customer, VNPay | `order` | `GET /api/payments/vnpay/return, /ipn` | `PaymentResultPage` | TC17–18 | **Passed** |
| UC14 | Theo dõi đơn, hủy & đổi trả | Customer | `order`, `returnRequest` | `GET /api/orders/my, /:id`, `POST /cancel, /returns` | `OrdersPage` | Verified | **Passed** |
| UC15 | Tổng quan hệ thống (Dashboard) | Admin | `analytics` | `GET /api/admin/analytics/dashboard` | `AdminDashboardPage` | UC15 Test | **Passed** |
| UC16 | Quản lý hộp, thiệp, gói & combo | Admin | `giftbox`, `catalog` | `/api/giftbox/admin/combos`, `/api/admin/products` | `AdminDashboardPage` | Verified | **Passed** |
| UC17 | Quản lý SP, danh mục & tồn kho | Admin | `catalog` | `/api/admin/products/*`, `/restock` | `AdminDashboardPage` | Concurrency Test | **Passed** |
| UC18 | Quản lý đơn hàng & vận chuyển | Admin | `order` | `GET /api/orders/admin/all`, `PATCH /status` | `AdminDashboardPage` | UC18 Test | **Passed** |
| UC19 | Quản lý voucher | Admin | `voucher` | `/api/vouchers/admin/*` | `AdminDashboardPage` | Verified | **Passed** |
| UC20 | Quản lý phân loại khách hàng | Admin | `crm` | `GET /api/admin/crm/customers` | `AdminDashboardPage` | Verified | **Passed** |
| UC22 | Quản lý biểu phí vận chuyển | Admin | `shipping` | `GET/PUT /api/shipping/admin/methods` | `CartCheckoutPage` | Verified | **Passed** |
| UC23 | Cấu hình gợi ý quà tặng | Admin | `recommendation` | `/api/recommendations/admin/rules` | `RecommendationPage` | Verified | **Passed** |
| UC24 | Xuất báo cáo CSV & cảnh báo tồn | Admin | `analytics` | `GET /api/admin/analytics/export-csv, /low-stock` | `AdminDashboardPage` | UC24 Test | **Passed** |
| UC25 | Xử lý khiếu nại & hoàn tiền/đổi trả | Admin | `returnRequest` | `GET/PATCH /api/returns/admin/*` | `AdminDashboardPage` | UC25 Test | **Passed** |

## 3. Rủi ro bảo mật còn tồn tại & Lưu ý triển khai thực tế
- **Môi trường phát triển / học thuật:** Các khóa `VNP_TMN_CODE`, `VNP_HASH_SECRET`, `JWT_SECRET` trong `.env.example` là giá trị mẫu; khi deploy thực tế bắt buộc cấp khóa ngẫu nhiên mạnh trên biến môi trường server và bật HTTPS.
- **Vận chuyển:** Phí vận chuyển và mã vận đơn đang ở chế độ mô phỏng theo bảng giá quy tắc (`UC22`), chưa kết nối API vận đơn thật của GHN/GHTK.
- **Kiểm thử MySQL thực tế:** Bộ test tự động đã kiểm chứng toàn bộ SQL & Transaction trên `node:sqlite` (do MySQL daemon chưa bật trong sandbox); trước khi deploy cần chạy `docker compose up -d` (hoặc import `database/schema.sql` vào MySQL Server cục bộ) và chạy `npm run seed`.
