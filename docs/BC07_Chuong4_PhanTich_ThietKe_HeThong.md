# CHƯƠNG 4: PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG (BC07)

**Học phần / Đồ án:** Website Thương mại điện tử Quà tặng Cá nhân hóa — **GiftCraft**  
**Người thực hiện:** Lê Thị Hồng Thảo (Vai trò C — Backend / Database)

---

## 4.1. Phân tích yêu cầu chức năng và phi chức năng

### 4.1.1. Tác nhân hệ thống (Actors)
Hệ thống GiftCraft phục vụ **3 nhóm tác nhân chính**:
1. **Khách vãng lai (Guest):** Duyệt danh mục sản phẩm, tìm kiếm và lọc đa tiêu chí, thử nghiệm công cụ tự thiết kế hộp quà (*Gift Box Builder*), nhận gợi ý quà tặng theo quy tắc (*Gift Recommendation*), xem 7 trang chính sách.
2. **Khách hàng đã đăng nhập (Customer):** Kế thừa toàn bộ quyền của Guest; bổ sung xác thực tài khoản 2 bước qua Gmail OTP, đồng bộ giỏ hàng DB, lưu và áp dụng Voucher, đặt hàng (COD / VNPay Sandbox), theo dõi trạng thái vận đơn, tự hủy đơn trước khi shop xác nhận (trong 30 phút), gửi đánh giá xác thực (*Verified Review*) và yêu cầu đổi trả trong 48 giờ.
3. **Quản trị viên (Admin):** Quản trị toàn diện 10 phân hệ nghiệp vụ gồm Dashboard doanh thu/lợi nhuận gộp (Chart.js), quản lý sản phẩm & tồn kho, quản lý combo, quản lý đơn hàng theo máy trạng thái (*State Machine*), voucher, quy tắc gợi ý, phương thức vận chuyển, đánh giá, đổi trả và CRM khách hàng.

### 4.1.2. Tổng hợp 24 chức năng nghiệp vụ (`UC01`–`UC20`, `UC22`–`UC25`)
- **Nhóm Khách hàng (`UC01`–`UC14`):** Đăng ký OTP & đăng nhập JWT (`UC01`–`UC02`), cập nhật hồ sơ/mật khẩu (`UC03`), tìm kiếm & lọc đa tiêu chí (`UC04`–`UC05`), xem chi tiết & đánh giá sản phẩm (`UC06`), **Gift Box Builder** (`UC07`–`UC08`), **Gift Recommendation không AI** (`UC09`), quản lý giỏ hàng DB (`UC10`), ví & áp dụng Voucher (`UC11`), đặt hàng & trừ tồn kho nguyên tử (`UC12`), thanh toán COD / VNPay Sandbox (`UC13`), theo dõi đơn hàng, hủy đơn & đổi trả (`UC14`).
- **Nhóm Quản trị (`UC15`–`UC20`, `UC22`–`UC25`):** Dashboard KPI & xuất CSV (`UC15`), quản lý danh mục/sản phẩm/combo/nhập kho (`UC16`–`UC17`), xử lý vòng đời đơn hàng & mã vận đơn (`UC18`), quản lý Voucher & khóa thủ công (`UC19`), duyệt đánh giá & đổi trả (`UC20`), quản lý vận chuyển (`UC22`), quản lý quy tắc gợi ý (`UC23`), CRM khóa/mở tài khoản (`UC24`), thông báo đơn mới & cảnh báo tồn kho thấp (`UC25`).

### 4.1.3. Yêu cầu phi chức năng
- **Toàn vẹn dữ liệu & đồng thời (Concurrency):** Không bán vượt tồn kho (*overselling*) khi nhiều khách hàng cùng đặt đơn cuối cùng; đảm bảo tính nguyên tử (*ACID Transaction*) cho toàn bộ thành phần hộp quà và combo.
- **Bảo mật:** Mã hóa mật khẩu bằng `bcryptjs`, xác thực `JWT` kèm cơ chế thu hồi tức thì (`token_version`), phân quyền RBAC chặn Customer gọi API Admin (`HTTP 403`), chống sửa giá từ phía Client (*Backend-only Pricing*), chống Brute-force, XSS, Rate Limiting (`express-rate-limit`) và CSV Formula Injection.
- **Hiệu năng & sẵn sàng:** Đánh chỉ mục (Index) cho các truy vấn lọc/thống kê chính, hỗ trợ Deep Healthcheck (`/api/health`), chạy mượt trên cả Desktop và Mobile (`375px`).

---

## 4.2. Kiến trúc tổng thể hệ thống

GiftCraft áp dụng mô hình **Client–Server tách biệt (Decoupled SPA + Modular Monolith REST API)**:
- **Frontend SPA:** ReactJS 18 (Vite) + Tailwind CSS + React Router DOM v6 + Axios + Chart.js. Triển khai trên Vercel (hoặc phục vụ tĩnh từ Express).
- **Backend API:** Node.js (>= 20) + Express.js tổ chức theo **12 module nghiệp vụ độc lập** (`auth`, `catalog`, `giftbox`, `recommendation`, `cart`, `voucher`, `shipping`, `order`, `review`, `returnRequest`, `crm`, `analytics`).
- **Cơ sở dữ liệu:** MySQL 8.0 (InnoDB, chuẩn hóa 3NF, 24 bảng), hỗ trợ chế độ SQLite dự phòng cho kiểm thử tự động và chạy cục bộ nhanh.
- **Dịch vụ tích hợp ngoài:** Cổng thanh toán **VNPay Sandbox 2.1.0** (`HMAC-SHA512`) và **Gmail SMTP** (`nodemailer`) cho xác thực đăng ký OTP và cảnh báo đơn hàng mới.

---

## 4.3. Thiết kế Sơ đồ Phân tích (Use Case, Activity, Sequence)

*(Chèn ảnh Sitemap/Figma từ Vai trò A, Use Case & Activity Diagram từ Vai trò D, và Sequence Diagram từ tài liệu `docs/T13_ERD_va_Sequence_Diagram.md`.)*

### Luồng nghiệp vụ lõi: Đặt hàng & Thanh toán VNPay (Sequence Diagram)
1. Khách hàng gửi yêu cầu `POST /api/orders` kèm `Authorization: Bearer <JWT>` và `Idempotency-Key`.
2. Backend mở giao dịch cơ sở dữ liệu (`BEGIN TRANSACTION`), kiểm tra trùng lặp `idempotency_key` để ngăn tạo đơn kép khi người dùng bấm đúp hoặc mất mạng.
3. Hệ thống truy vấn trực tiếp giá gốc, sức chứa và trạng thái `is_active` từ MySQL (bỏ qua mọi giá gửi từ trình duyệt), kiểm tra quy tắc vùng vận chuyển và khóa hàng Voucher (`SELECT ... FOR UPDATE`).
4. Thực hiện trừ tồn kho nguyên tử (`UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`) cho từng SKU (sản phẩm lẻ, vỏ hộp, thiệp, giấy gói, các món quà trong hộp và toàn bộ thành phần của combo). Nếu bất kỳ SKU nào không đủ kho, thực hiện `ROLLBACK` toàn bộ giao dịch và trả `HTTP 409`.
5. Lưu đơn hàng kèm **Snapshot giá bán và giá vốn** vào `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items`; ghi nhật ký kho `inventory_logs` và thông báo `admin_notifications`.
6. Nếu chọn **VNPay**, tạo bản ghi `payments (PENDING)` và sinh URL thanh toán có chữ ký `HMAC-SHA512` với hạn thanh toán `vnp_ExpireDate = +15 phút (GMT+7)`. Khi nhận Callback `/vnpay/return` hoặc `/vnpay/ipn`, Backend xác thực chữ ký bằng `crypto.timingSafeEqual`, đối chiếu `vnp_Amount`, cập nhật `PAID/CONFIRMED` nếu thành công, hoặc tự động hoàn kho + hoàn lượt Voucher nếu thất bại/quá hạn.

---

## 4.4. Thiết kế Cơ sở dữ liệu (ERD — 24 Bảng Chuẩn hóa 3NF)

*(Chèn ảnh sơ đồ ERD xuất từ `docs/T13_ERD_va_Sequence_Diagram.md`.)*

Cơ sở dữ liệu `giftcraft_db` được thiết kế gồm **24 bảng** trên engine **InnoDB**, chia thành 5 phân nhóm chính:
1. **Người dùng & Xác thực (3 bảng):** `users`, `email_verifications` (lưu OTP dạng hash SHA-256, giới hạn 5 lần sai, thời hạn & cooldown 60s), `admin_notifications`.
2. **Danh mục, Sản phẩm & Gợi ý (6 bảng):** `categories`, `products` (hợp nhất 4 loại `gift`, `box`, `card`, `wrap` với các thuộc tính `capacity_units`, `max_capacity`, `cost_price`, `price`, `stock`), `combos`, `combo_items`, `inventory_logs`, `recommendation_rules`.
3. **Giỏ hàng, Khuyến mãi & Vận chuyển (5 bảng):** `carts`, `cart_items`, `vouchers` (hỗ trợ `CLAIMABLE` lưu ví và `MANUAL_CODE` nhập tay, cờ `is_manually_locked`), `user_vouchers`, `shipping_methods` (phân vùng `inner_city`, `outer_province`, `all`).
4. **Đơn hàng & Snapshot (6 bảng):** `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items`. Việc tách bảng con lưu snapshot giá vốn (`unit_cost_price`) và thành phần combo giúp tránh lỗi nhân Descartes (*Cartesian Join*) khi tính COGS và bảo toàn lịch sử tài chính.
5. **Thanh toán, Vận đơn & Hậu mãi (4 bảng):** `payments`, `order_status_history`, `reviews` (ràng buộc `UNIQUE (user_id, order_id, product_id)` chống đánh giá trùng), `return_requests`.

---

## 4.5. Thiết kế Giao diện lập trình ứng dụng (API Contract)

Hệ thống chuẩn hóa **76 RESTful API endpoints** phân bổ trên 12 module, tuân thủ định dạng JSON thống nhất `{ success, message, data }` và gắn mã truy vết `X-Request-Id`. Chi tiết đầy đủ danh sách endpoint, payload mẫu và bộ sưu tập kiểm thử Postman được trình bày tại tài liệu `docs/T14_API_Contract_va_Pseudocode.md` và `docs/T14_GiftCraft.postman_collection.json`.
