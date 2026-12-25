# T38 — Bộ Câu Hỏi Phản Biện (Q&A) Bảo Vệ Đồ Án — Phần Backend & Database

**Người sử dụng:** Lê Thị Hồng Thảo (Vai trò C — Backend / Database)  
**Dự án:** GiftCraft — Website Thương mại điện tử Quà tặng Cá nhân hóa

---

### Câu 1: Làm sao hệ thống đảm bảo 2 khách hàng cùng đặt chiếc sản phẩm cuối cùng lúc không bị âm kho (Overselling)?
**Trả lời ngắn gọn:**
- Toàn bộ quy trình đặt hàng được bọc trong **MySQL InnoDB Transaction** (`db.withTransaction()`).
- Thay vì đọc `stock` ra JS rồi mới trừ (dễ bị Race Condition), Backend thực thi câu lệnh **cập nhật nguyên tử có điều kiện**:
  `UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?`
- InnoDB tự khóa dòng (*row-level lock*) khi thực thi `UPDATE`: người đến trước trừ thành công (`affectedRows = 1`), người đến sau có `affectedRows = 0` → Backend lập tức `ROLLBACK` toàn bộ đơn và trả `HTTP 409 Conflict`. Ngoài ra bảng `products` còn có `CHECK (stock >= 0)`.
- *Minh chứng:* Đã có test tự động **Concurrency Test (#8)** trong `backend/tests/api.test.js` giả lập 2 request đồng thời tranh 1 sản phẩm cuối.

---

### Câu 2: Tại sao cần tới 24 bảng và phải tách `order_gift_boxes`, `order_gift_box_items`, `order_combo_items`?
**Trả lời ngắn gọn:**
- Thiết kế đạt chuẩn **3NF** và đáp ứng 2 yêu cầu nghiệp vụ cốt lõi:
  1. **Cấu trúc phân cấp hộp quà:** Một đơn hàng có thể chứa nhiều hộp quà tự thiết kế, mỗi hộp lại chứa nhiều món quà + thiệp + gói quà riêng.
  2. **Snapshot giá bán & giá vốn bất biến (Immutable Snapshots):** Lưu cứng `unit_price`, `unit_cost_price` và thành phần combo tại thời điểm mua. Nhờ đó, sau này Admin có đổi giá bán, đổi giá nhập hay thay đổi món trong Combo thì **lịch sử đơn hàng, hoàn kho khi hủy đơn và báo cáo lợi nhuận gộp (COGS)** vẫn chính xác 100%.

---

### Câu 3: Khách hàng dùng DevTools / Postman sửa giá sản phẩm xuống 1đ rồi gửi lên API đặt hàng thì sao?
**Trả lời ngắn gọn:**
- Hệ thống áp dụng nguyên tắc **Backend-only Pricing**: API `POST /api/orders` bỏ qua hoàn toàn các trường `price` / `unit_price` / `total_amount` do Client gửi lên.
- Server chỉ nhận `product_id`, `combo_id`, `quantity`, `voucher_code`, `shipping_method_id` rồi tự truy vấn giá gốc từ MySQL để tính lại toàn bộ `subtotal`, `discount_amount`, `shipping_fee` và `total_amount`.
- *Minh chứng:* Test #7 và #10 trong `api.test.js` cố tình gửi `unit_price: 1` và kiểm chứng tổng đơn vẫn tính đúng theo giá DB.

---

### Câu 4: Quy trình tích hợp VNPay Sandbox xử lý bảo mật và trường hợp khách hủy / không thanh toán thế nào?
**Trả lời ngắn gọn:**
- **Tạo giao dịch:** Tham số sắp xếp theo bảng chữ cái, chuẩn hóa IPv4, giờ GMT+7 (`vnp_ExpireDate = +15 phút`), ký bằng **`HMAC-SHA512`** (`vnp_SecureHash`).
- **Xác thực Callback (`/vnpay/return`, `/vnpay/ipn`):**
  1. Kiểm tra lại chữ ký bằng `crypto.timingSafeEqual` (chống timing attack).
  2. Đối chiếu `vnp_Amount` khớp chính xác `amount * 100` của đơn hàng.
  3. Xử lý **Idempotency** (callback gọi lặp không xử lý 2 lần) và **chặn hồi sinh đơn đã hủy**.
- **Hoàn kho tự động:** Nếu VNPay báo thất bại (`vnp_ResponseCode != "00"`) hoặc đơn `PENDING_PAYMENT` quá **15 phút**, hệ thống tự chuyển `PAYMENT_FAILED`, hoàn kho toàn bộ thành phần hộp/combo (dùng cờ `stock_restored` chống hoàn kho kép) và hoàn lại lượt Voucher cho khách.

---

### Câu 5: Hệ thống gợi ý quà tặng không dùng AI thì hoạt động theo nguyên tắc nào? Có ưu điểm gì?
**Trả lời ngắn gọn:**
- Hoạt động theo **2 bước (Rule-based Scoring Engine)**:
  1. **Lọc cứng:** Chỉ lấy sản phẩm/combo đang bán, đủ tồn kho (với combo phải đủ tồn kho mọi thành phần) và nằm trong khoảng `[budget_min, budget_max]`.
  2. **Chấm điểm minh bạch:** Base `10đ`, khớp Đối tượng `+30đ`, khớp Dịp tặng `+30đ`, khớp Sở thích `+25đ`, cộng `boost_score` từ bảng `recommendation_rules` do Admin tùy chỉnh, và `+15đ` nếu giá thuộc vùng `[45%–100%]` ngân sách tối đa.
- **Ưu điểm:** Kết quả ổn định, phản hồi tức thì (< 50ms), không tốn chi phí API AI, không bị "ảo giác" gợi ý sản phẩm hết hàng/vượt ngân sách, và giải thích rõ lý do gợi ý (`match_reasons`).

---

### Câu 6: Nếu khách hàng đăng xuất hoặc đổi mật khẩu nhưng kẻ gian vẫn giữ JWT cũ thì xử lý sao?
**Trả lời ngắn gọn:**
- Bảng `users` có cột `token_version` và giá trị này được nhúng vào payload của JWT khi đăng nhập.
- Khi người dùng gọi `/logout` hoặc `/password`, Backend tăng `token_version = token_version + 1` trong DB.
- Ở mọi request cần xác thực, middleware `requireAuth` đối chiếu `decoded.token_version === dbUser.token_version`; nếu lệch sẽ từ chối ngay (`HTTP 401`), thu hồi token cũ tức thì.

---

### Câu 7: Nhóm kiểm thử hệ thống bằng cách nào để chứng minh các chức năng Backend hoạt động đúng?
**Trả lời ngắn gọn:**
- Ngoài kiểm thử giao diện trực tiếp trên trình duyệt (25 Test Cases trong `Bo_Kiem_Thu`), Backend có bộ **25 test suites tự động** (`backend/tests/api.test.js` dùng `node:test`) chạy độc lập với SQLite in-memory, đạt **25/25 PASS**.
- Bộ test kiểm chứng từ Auth/OTP, RBAC 403, Gift Box Builder, Recommendation, Voucher race condition, Concurrency đặt 1 sản phẩm cuối, VNPay callback, tính COGS không lỗi Cartesian cho đến chống XSS và CSV Formula Injection.
