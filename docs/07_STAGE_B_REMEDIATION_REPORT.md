# GiftCraft – Báo cáo Kiểm toán & Khắc phục Sau Kiểm toán (Giai đoạn A & B)

## 1. Kết quả kiểm thử sau khi khắc phục (Giai đoạn B)
- **Backend (`npm test`, `DB_CLIENT=sqlite`):** **18/18 suites PASSED** (0 fail, `5.02s`), bao gồm 4 suite hồi quy mới phủ toàn bộ 15 phát hiện kiểm toán `AUD-01` – `AUD-15`.
- **Frontend (`npm run build`):** **PASSED** (`1661 modules transformed`, `4.98s`, 0 lỗi).
- **Database Schema:** Chuẩn hóa **22 bảng** trong `database/schema.sql` (thêm `order_combo_items`, cột snapshot giá vốn, `completed_at`, `token_version`, `failed_login_attempts`, `locked_until`, `is_manually_locked`, `user_vouchers.used_count`, `cart_items.combo_id`, `ON DELETE RESTRICT` cho bảng tài chính, đầy đủ FK & `CHECK`).

## 2. Danh sách 15 phát hiện đã xử lý
1. **`AUD-01` (Critical):** Tách truy vấn giá vốn hộp/thiệp/gói khỏi `order_gift_box_items` (xóa nhân bản Cartesian), lưu snapshot giá vốn khi mua, giữ nguyên lợi nhuận âm không bị ép về `0`, lọc doanh thu theo `completed_at`.
2. **`AUD-02` (Critical):** Xác thực bắt buộc `vnp_Amount === pay.amount * 100` trong callback VNPay; khóa đồng thời `payments` + `orders`, chặn hồi sinh đơn đã `CANCELLED`/`PAYMENT_FAILED` (ghi nhận hoàn tiền tự động cho thanh toán muộn).
3. **`AUD-03` (Critical):** Chuyển `db.js` sang `pool.query`/`conn.query`, nội suy số nguyên đã kiểm chứng cho `LIMIT`/`OFFSET` và đảo thứ tự `SET is_active` trước `used_count = used_count + 1` để an toàn tuyệt đối trên MySQL 8.0.
4. **`AUD-04` (High):** Ẩn `cost_price` và `source_ref` khỏi toàn bộ API công khai; chặn xem SP ẩn (`404`); tạo endpoint quản trị riêng `GET /api/admin/products`.
5. **`AUD-05` (High):** Chặn Admin xác nhận đơn VNPay `UNPAID`; đồng bộ `payments.status = 'SUCCESS'` khi đơn COD hoàn thành; tự khởi tạo hoàn tiền `REFUNDED` cho đơn VNPay `PAID` bị `DELIVERY_FAILED`.
6. **`AUD-06` (High):** Bọc `POST /api/returns` trong transaction, kiểm tra hạn 48 giờ từ `completed_at`, áp dụng state machine đổi trả 2 bước (`PENDING → APPROVED → REFUNDED`), kiểm tra `payment_status = 'PAID'`.
7. **`AUD-07` (High):** Bổ sung bảng snapshot `order_combo_items`, lọc `is_active = 1` ở `/giftbox/combos`, loại combo có thành phần hết hàng/ẩn khỏi gợi ý, bật đánh giá sản phẩm thuộc combo trên `OrdersPage`.
8. **`AUD-08` (High):** Tích hợp `POST /api/cart/sync` & `GET /api/cart` vào `CartContext.jsx` (đồng bộ DB khi đăng nhập, tự làm mới giá/tồn kho sống từ DB, hỗ trợ `combo` trong `cart_items`).
9. **`AUD-09` (High):** Thêm `is_manually_locked` ngăn hủy đơn mở lại mã bị Admin khóa tay; thêm `user_vouchers.used_count` hỗ trợ voucher nhiều lượt (`per_user_limit > 1`); kiểm soát đầu vào tạo voucher.
10. **`AUD-10` (Medium):** Nâng cấp `AdminDashboardPage.jsx` (tab UC16 Combo/Hộp/Thiệp/Gói, sửa SP/tạo DM/nhật ký kho UC17, chi tiết đơn & ĐVVC/vận đơn tùy chỉnh UC18, biểu phí ship UC22, bật/tắt rule UC23, bỏ cắt cụt bảng & bọc `try/catch`).
11. **`AUD-11` (Medium):** Thêm phân trang server-side cho `ProductsPage` (hiển thị đủ 80/80 SP), sửa treo 404 ở `ProductDetailPage`, đồng bộ state `ProfilePage`, thêm chỉnh SL combo/hộp quà, lời chúc combo & toast thêm giỏ.
12. **`AUD-12` (Medium):** Thu hồi JWT bằng `token_version` khi đăng xuất/đổi mật khẩu/khóa TK; khóa tạm 15 phút sau 5 lần sai mật khẩu (`429`); chặn phí ship âm và kiểm tra enum trạng thái đánh giá.
13. **`AUD-13` (Medium):** Ánh xạ lỗi Unique/FK thành HTTP `409`/`400`; xử lý race `Idempotency-Key` trả `200 replay`; tăng entropy `order_code`; tự xác nhận đơn VNPay 0đ không qua cổng thanh toán.
14. **`AUD-14` (Low):** Hoàn thiện FK, `CHECK`, `ON DELETE RESTRICT`, index báo cáo trên `schema.sql` và đồng bộ múi giờ UTC+7 ở `CartCheckoutPage`.
15. **`AUD-15` (Info):** Cập nhật bộ test hồi quy 18 suites và `README.md`.

## 3. Hạng mục cần xác minh trên máy thực tế
- Chạy `docker compose up -d` (hoặc MySQL 8.0 cục bộ) + `DB_CLIENT=mysql npm run seed` để xác nhận thực thi trên MySQL live (`TC-34`).
- Mở trình duyệt kiểm tra trực tiếp `http://localhost:5173` (`TC-35`) và đồng bộ mã nguồn lên GitHub repository của nhóm.
