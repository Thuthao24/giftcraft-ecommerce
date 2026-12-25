# CHƯƠNG 5 — MỤC 5.3: XÂY DỰNG BACKEND VÀ HỆ THỐNG API (BC09)

**Học phần / Đồ án:** Website Thương mại điện tử Quà tặng Cá nhân hóa — **GiftCraft**  
**Người thực hiện:** Lê Thị Hồng Thảo (Vai trò C — Backend / Database)

---

## 5.3.1. Cấu trúc Modular Monolith và Lớp bảo mật nền tảng

Backend GiftCraft được xây dựng trên **Node.js (v20+)** và **Express.js** theo kiến trúc **Modular Monolith** (`backend/src/`), tách bạch rõ ràng giữa lớp cấu hình (`config/db.js`, `config/env.js`), middleware (`auth.middleware.js`, `error.middleware.js`), tiện ích dùng chung (`vnpay.js`, `stateMachine.js`, `mailer.js`, `sanitize.js`, `logger.js`) và 12 module định tuyến nghiệp vụ (`modules/*/*.routes.js`).

Các lớp bảo vệ được áp dụng xuyên suốt mọi yêu cầu HTTP tại `backend/src/app.js`:
- **Bảo mật HTTP Header & CORS:** Sử dụng `helmet` và danh sách `CORS_ORIGINS` nghiêm ngặt ở môi trường production; ẩn header `X-Powered-By`.
- **Giới hạn tần suất (Rate Limiting):** Áp dụng `express-rate-limit` theo 3 ngưỡng riêng biệt: toàn API (`300 req / 15 phút`), nhóm đăng nhập/OTP (`20 req / 15 phút`) và tạo đơn hàng (`10 req / 10 phút`).
- **Kiểm soát đầu vào & xử lý lỗi tập trung:** Giới hạn kích thước JSON `1MB`, bắt lỗi cú pháp JSON trả về `HTTP 400`, làm sạch chuỗi chống XSS/HTML injection (`sanitizePlainText`), kiểm tra tham số `:id` nguyên dương và gắn mã `X-Request-Id` để truy vết log JSON có cấu trúc.

---

## 5.3.2. Xác thực 2 bước (Gmail OTP), JWT và Phân quyền RBAC

Module `auth` (`backend/src/modules/auth/auth.routes.js`) triển khai luồng đăng ký và quản trị phiên chặt chẽ:
1. **Đăng ký 2 bước qua Gmail OTP (Zero-bypass):** Endpoint cũ `/api/auth/register` bị khóa để ngăn bỏ qua xác thực. Người dùng bắt buộc gọi `/register/request-otp` (yêu cầu số điện thoại hợp lệ) để nhận mã OTP 6 chữ số gửi qua Gmail SMTP. Mã OTP được băm trước khi lưu vào bảng `email_verifications`, áp dụng thời gian chờ gửi lại `60 giây`, thời hạn hiệu lực và tự động khóa sau `5 lần nhập sai`.
2. **Bảo vệ đăng nhập & Thu hồi JWT tức thì:** Mật khẩu băm bằng `bcryptjs`. Nếu nhập sai liên tiếp nhiều lần, tài khoản bị tạm khóa (`failed_login_attempts`, `locked_until`) nhằm chống tấn công dò mật khẩu (*Brute-force*). Mỗi người dùng có cột `token_version`: khi đăng xuất (`/logout`) hoặc đổi mật khẩu (`/password`), `token_version` tăng lên `1`, khiến mọi JWT phát hành trước đó lập tức mất hiệu lực khi middleware `requireAuth` đối chiếu DB.
3. **Phân quyền RBAC:** Middleware `requireRole('admin')` bảo vệ toàn bộ tuyến `/api/admin/*` và các tuyến quản trị trong từng module, trả về `HTTP 403 Forbidden` nếu tài khoản `customer` cố tình gọi trực tiếp qua Postman hoặc trình duyệt.

---

## 5.3.3. Gift Box Builder & Thuật toán Gợi ý Quà tặng theo Quy tắc (Không AI)

### a) Kiểm định & Định giá Hộp quà tự thiết kế (`giftbox.routes.js`)
Hàm dùng chung `validateAndPriceGiftBox` phục vụ cả API xem trước (`/api/giftbox/preview`) và API tạo đơn (`/api/orders`):
- Gộp các món quà trùng `product_id` trước khi kiểm tra tồn kho (`stock >= quantity * boxQty`) để tránh lách kiểm tra tồn kho khi gửi nhiều dòng trùng SKU.
- Tính tổng sức chứa tiêu thụ $\sum (\text{capacity\_units}_i \times q_i)$ và từ chối (`HTTP 400`) nếu vượt `max_capacity` của hộp đã chọn.
- Giới hạn lời chúc trên thiệp tối đa `100 ký tự`, lọc bỏ thẻ HTML nhưng giữ các ký tự cảm xúc như `<3`, đồng thời bắt buộc chọn mẫu thiệp trả phí nếu khách nhập lời chúc.
- Tính tổng giá hộp trực tiếp từ giá DB: $P_{\text{box}} + \sum P_{\text{gift},i} q_i + P_{\text{card}} + P_{\text{wrap}}$, đồng thời ẩn hoàn toàn `cost_price` trên mọi API công khai.

### b) Động cơ Gợi ý Quà tặng theo Quy tắc (`recommendation.routes.js`)
Thay vì sử dụng mô hình AI hộp đen tốn tài nguyên và thiếu minh bạch, GiftCraft cài đặt bộ máy gợi ý dựa trên luật (*Rule-based Scoring Engine*) tại `POST /api/recommendations/suggest`:
- **Lọc cứng:** Chỉ lấy sản phẩm lẻ đang bán còn tồn kho và các Combo mà **100% sản phẩm thành phần** đều đang hoạt động và đủ tồn kho (`NOT EXISTS` thành phần hết hàng), nằm trong khoảng `[budget_min, budget_max]`.
- **Chấm điểm minh bạch:** Bắt đầu từ `10 điểm` nền, cộng `+30` khi khớp đối tượng nhận (`recipients`), `+30` khi khớp dịp tặng (`occasions`), `+25` khi khớp sở thích (`hobbies`), cộng thêm `boost_score` từ các quy tắc động Admin cấu hình trong bảng `recommendation_rules`, và `+15` nếu giá sản phẩm nằm trong vùng tối ưu `[45%, 100%]` ngân sách tối đa.
- Trả về tối đa `12` kết quả có điểm cao nhất kèm danh sách lý do phù hợp (`match_reasons`) giúp khách hàng hiểu rõ vì sao sản phẩm được đề xuất.

---

## 5.3.4. Đặt hàng Nguyên tử (DB Transaction), Tồn kho & Vòng đời Đơn hàng

Module `order` (`backend/src/modules/order/order.routes.js`) giải quyết các bài toán khó nhất của thương mại điện tử:
1. **Chống đặt trùng (Idempotency) & Chống sửa giá:** Sử dụng ràng buộc duy nhất `uq_orders_user_idem (user_id, idempotency_key)` để trả về đơn hàng đã tạo nếu request bị gửi lặp. Toàn bộ đơn giá, phí vận chuyển theo vùng (`inner_city` / `outer_province`) và mức giảm Voucher đều do Backend tính toán từ DB.
2. **Trừ tồn kho nguyên tử (Atomic Stock Deduction):** Toàn bộ thao tác tạo đơn chạy trong `db.withTransaction()`. Với mỗi SKU cần trừ (từ sản phẩm lẻ, vỏ hộp, thiệp, gói quà, món trong hộp và thành phần combo), hệ thống thực thi câu lệnh nguyên tử:
   ```sql
   UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?
   ```
   Cơ chế khóa mức dòng của InnoDB đảm bảo khi 2 khách hàng cùng đặt chiếc cuối cùng đồng thời, chỉ đúng 1 đơn thành công và đơn còn lại nhận `HTTP 409 Conflict` kèm `ROLLBACK` hoàn toàn, không bao giờ xảy ra tồn kho âm.
3. **Máy trạng thái đơn hàng (`stateMachine.js`) & Hoàn kho an toàn:**
   - Quản lý 12 trạng thái hợp lệ (`PENDING_PAYMENT` → `PENDING_CONFIRMATION` → `CONFIRMED` → `PACKING` → `SHIPPING` → `COMPLETED`, cùng các nhánh hủy/lỗi giao/đổi trả).
   - Khách hàng chỉ được tự hủy đơn khi trạng thái trước `CONFIRMED` và trong vòng `30 phút`.
   - Hàm `restoreOrderStock` khóa dòng đơn hàng (`SELECT ... FOR UPDATE`), kiểm tra cờ `stock_restored = 0` để tránh hoàn kho 2 lần, hoàn lại chính xác tồn kho từng thành phần (dựa trên snapshot `order_combo_items` và `order_gift_box_items`) và khôi phục lượt sử dụng Voucher (nhưng tôn trọng cờ `is_manually_locked` của Admin).

---

## 5.3.5. Tích hợp Thanh toán VNPay Sandbox 2.1.0

Tiện ích `backend/src/utils/vnpay.js` tuân thủ đầy đủ đặc tả VNPay v2.1.0:
- Chuẩn hóa địa chỉ IP khách hàng về định dạng IPv4, lọc bỏ dấu tiếng Việt ở `vnp_OrderInfo`, định dạng thời gian theo múi giờ **GMT+7** (`vnp_CreateDate`, `vnp_ExpireDate = +15 phút`), nhân `100` cho `vnp_Amount` và ký toàn bộ tham số đã sắp xếp theo thứ tự bảng chữ cái bằng thuật toán **`HMAC-SHA512`**.
- Khi nhận Callback (`/api/payments/vnpay/return` hoặc `/vnpay/ipn`):
  - Xác thực chữ ký chống tấn công thời gian (*timing attack*) bằng `crypto.timingSafeEqual`.
  - Đối chiếu nghiêm ngặt `vnp_Amount` trả về phải khớp `amount * 100` của đơn hàng.
  - Đảm bảo **Idempotency** (gọi IPN nhiều lần không ghi đè hay hoàn kho lặp) và **chống hồi sinh đơn đã hủy** (*anti-zombie order*).
  - Cung cấp cơ chế tự động hủy đơn VNPay chưa thanh toán quá `15 phút` (`expireUnpaidVnpayOrders`) để giải phóng tồn kho và voucher bị giữ chỗ.

---

## 5.3.6. Hệ thống Quản trị Admin & Phân tích Tài chính (Analytics)

Module `analytics` (`backend/src/modules/analytics/analytics.routes.js`) và các tuyến quản trị cung cấp dữ liệu ra quyết định chính xác cho chủ cửa hàng:
- **Tính doanh thu & lợi nhuận gộp (COGS) không sai số:** Sử dụng truy vấn tổng hợp độc lập trên từng bảng snapshot (`order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combo_items`) để tính đúng giá vốn hàng bán (gồm cả giá vốn vỏ hộp, thiệp, giấy gói và từng món bên trong), loại bỏ hoàn toàn lỗi nhân Descartes khi `JOIN` nhiều bảng con.
- **Báo cáo & Cảnh báo vận hành:** Trả dữ liệu cho biểu đồ Chart.js (phân bố trạng thái đơn, top sản phẩm bán chạy), cảnh báo tồn kho thấp (`stock < 5`), hệ thống thông báo đơn hàng mới (`admin_notifications`) và xuất file CSV có xử lý trung hòa ký tự đầu dòng (`=`, `+`, `-`, `@`) nhằm chống lỗ hổng **CSV Formula Injection**.
- **Kiểm chứng tự động:** Toàn bộ 12 module Backend được bao phủ bởi bộ **25 test suites tự động** (`backend/tests/api.test.js`) đạt **25/25 PASS**, bao gồm kiểm thử đồng thời (concurrency), VNPay callback, bảo mật RBAC, XSS, OTP và kiểm tra tính toàn vẹn lợi nhuận gộp.
