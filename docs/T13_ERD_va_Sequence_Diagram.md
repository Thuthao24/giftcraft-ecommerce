# Thiết Kế Cơ Sở Dữ Liệu (ERD) và Biểu Đồ Tuần Tự Đặt Hàng

## 1. Tổng quan 29 bảng trong `database/schema.sql`

| Nhóm nghiệp vụ | Danh sách bảng | Số lượng |
|---|---|---:|
| **Người dùng & Xác thực** | `users`, `user_addresses`, `email_verifications`, `admin_notifications` | 4 |
| **Danh mục, Sản phẩm & Combo** | `categories`, `products`, `combos`, `combo_items`, `inventory_logs`, `recommendation_rules` | 6 |
| **Giỏ hàng, Voucher & Vận chuyển** | `carts`, `cart_items`, `vouchers`, `user_vouchers`, `shipping_methods` | 5 |
| **Đơn hàng & Snapshot Hộp quà/Combo** | `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` | 6 |
| **Thanh toán, Vận đơn & Hậu mãi** | `payments`, `order_status_history`, `reviews`, `return_requests` | 4 |
| **Vận hành & Cài đặt** | `app_settings`, `uploads`, `stock_alerts`, `admin_audit_logs` | 4 |
| **Tổng cộng** | | **29 bảng** |

---

## 2. Sơ đồ ERD (Entity-Relationship Diagram)

Sơ đồ được sinh trực tiếp từ `database/schema.sql`, đủ **29 bảng và 41 khóa ngoại**.

![Sơ đồ ERD cơ sở dữ liệu GiftCraft](images/ERD_GiftCraft.png)

### Điểm nổi bật về thiết kế dữ liệu
- **Snapshot bất biến (Immutable Snapshots):** Các bảng `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` lưu cứng `unit_price` và `unit_cost_price` tại thời điểm đặt hàng để báo cáo doanh thu/lợi nhuận gộp không bao giờ bị sai lệch khi Admin đổi giá bán hoặc cấu phần combo về sau.
- **Chống đặt trùng (Idempotency):** `UNIQUE KEY uq_orders_user_idem (user_id, idempotency_key)` trên bảng `orders`.
- **Chống bán vượt tồn kho:** Ràng buộc `CHECK (stock >= 0)` kết hợp câu lệnh nguyên tử `UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`.
- **Thu hồi JWT tức thì:** Cột `users.token_version` tăng mỗi khi đăng xuất hoặc đổi mật khẩu.

### Mức chuẩn hóa: chủ yếu 3NF, phi chuẩn hóa có kiểm soát
- **Cột nhãn `recipients`, `occasions`, `hobbies`** trong `products` và `combos` lưu nhiều giá trị cách nhau bằng dấu phẩy, tức là chưa đạt 1NF. Nhóm giữ cách này vì dữ liệu nhỏ (60 món quà, 15 combo), nhãn chỉ do quản trị viên nhập và câu lệnh chấm điểm gợi ý đơn giản. Khi mở rộng, tách thành bảng `tags` và các bảng nối `product_tags`, `combo_tags`.
- **Các cột `*_json`** (bộ ảnh sản phẩm, cấu hình hộp trong giỏ, bằng chứng đổi trả, nhật ký trước/sau) luôn được đọc và ghi trọn khối, không dùng để nối bảng.
- **Bản chụp tên, giá bán, giá vốn** trong các bảng đơn hàng là dư thừa bắt buộc về nghiệp vụ, không phải lỗi chuẩn hóa.

---

## 3. Biểu đồ tuần tự (Sequence Diagram) — Đặt hàng và Thanh toán VNPay

![Biểu đồ tuần tự Đặt hàng và Thanh toán VNPay](images/Sequence_Order_VNPay.png)

Các điểm cần đọc trong biểu đồ:
- Voucher được khóa và tính trước, phí giao hàng tính sau trên tiền hàng đã trừ Voucher.
- Một lần thanh toán thất bại chỉ đánh dấu giao dịch đó là `FAILED`; đơn vẫn `PENDING_PAYMENT` trong 15 phút để khách trả lại hoặc đổi sang COD.
- Chỉ khi quá hạn mà chưa trả tiền, hệ thống mới chuyển đơn sang `PAYMENT_FAILED`, hoàn kho và hoàn Voucher.
