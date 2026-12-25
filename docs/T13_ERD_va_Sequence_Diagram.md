# Thiết Kế Cơ Sở Dữ Liệu (ERD) và Biểu Đồ Tuần Tự Đặt Hàng

## 1. Tổng quan 24 bảng trong `database/schema.sql`

| Nhóm nghiệp vụ | Danh sách bảng | Số lượng |
|---|---|---:|
| **Người dùng & Xác thực** | `users`, `email_verifications`, `admin_notifications` | 3 |
| **Danh mục, Sản phẩm & Combo** | `categories`, `products`, `combos`, `combo_items`, `inventory_logs`, `recommendation_rules` | 6 |
| **Giỏ hàng, Voucher & Vận chuyển** | `carts`, `cart_items`, `vouchers`, `user_vouchers`, `shipping_methods` | 5 |
| **Đơn hàng & Snapshot Hộp quà/Combo** | `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` | 6 |
| **Thanh toán, Vận đơn & Hậu mãi** | `payments`, `order_status_history`, `reviews`, `return_requests` | 4 |
| **Tổng cộng** | | **24 bảng** |

---

## 2. Sơ đồ ERD (Entity-Relationship Diagram)

![Sơ đồ ERD cơ sở dữ liệu GiftCraft](images/ERD_GiftCraft.png)

### Điểm nổi bật về thiết kế dữ liệu
- **Snapshot bất biến (Immutable Snapshots):** Các bảng `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` lưu cứng `unit_price` và `unit_cost_price` tại thời điểm đặt hàng để báo cáo doanh thu/lợi nhuận gộp không bao giờ bị sai lệch khi Admin đổi giá bán hoặc cấu phần combo về sau.
- **Chống đặt trùng (Idempotency):** `UNIQUE KEY uq_orders_user_idem (user_id, idempotency_key)` trên bảng `orders`.
- **Chống bán vượt tồn kho:** Ràng buộc `CHECK (stock >= 0)` kết hợp câu lệnh nguyên tử `UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`.
- **Thu hồi JWT tức thì:** Cột `users.token_version` tăng mỗi khi đăng xuất hoặc đổi mật khẩu.

---

## 3. Biểu đồ tuần tự (Sequence Diagram) — Đặt hàng và Thanh toán VNPay

![Biểu đồ tuần tự Đặt hàng và Thanh toán VNPay](images/Sequence_Order_VNPay.png)
