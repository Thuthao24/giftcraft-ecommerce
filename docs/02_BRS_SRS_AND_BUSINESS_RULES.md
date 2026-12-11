# GIAI ĐOẠN 2 – PHÂN TÍCH NGHIỆP VỤ DOANH NGHIỆP (BRS / SRS / BUSINESS RULES)

## 1. Phạm vi nghiệp vụ & Ma trận phân quyền (RBAC Matrix)

Hệ thống gồm 3 nhóm tác nhân chính (kèm hệ thống ngoài **VNPay Sandbox**):
- **Guest (Khách vãng lai):** Xem danh mục/chi tiết SP (`UC04`), tìm kiếm/lọc (`UC05`), thiết kế hộp quà (`UC07`, `UC08`), nhận gợi ý (`UC09`), quản lý giỏ tạm (`UC10`), đăng ký (`UC01`).
- **Customer (Khách hàng đã đăng nhập):** Kế thừa toàn bộ quyền của Guest + Đăng nhập/xuất (`UC02`), quản lý hồ sơ/địa chỉ/mật khẩu (`UC03`), đánh giá SP đã mua hoàn thành (`UC06`), áp voucher (`UC11`), đặt hàng (`UC12`), thanh toán VNPay/COD (`UC13`), theo dõi đơn/hủy đơn/gửi khiếu nại đổi trả (`UC14`).
- **Admin (Quản trị viên):** Đăng nhập (`UC02`), quản lý đánh giá (`UC06`), Dashboard (`UC15`), quản lý hộp/thiệp/kiểu gói/combo (`UC16`), quản lý SP/danh mục/tồn kho (`UC17`), quản lý đơn hàng & vận chuyển (`UC18`), quản lý voucher (`UC19`), CRM phân loại khách hàng (`UC20`), biểu phí vận chuyển (`UC22`), cấu hình quy tắc gợi ý (`UC23`), xuất báo cáo doanh thu & cảnh báo tồn kho (`UC24`), xử lý khiếu nại & hoàn tiền/đổi trả (`UC25`).

## 2. Danh mục Quy tắc Nghiệp vụ Bắt buộc (Business Rules Catalog)

| Mã BR | Quy tắc nghiệp vụ | Nơi kiểm soát |
| :--- | :--- | :--- |
| **BR-01** | **Giá cuối cùng do Backend tính 100%:** Mọi giá sản phẩm, giá hộp, phí thiệp, phí gói, giảm giá voucher và phí vận chuyển đều được Backend truy vấn từ DB. Tuyệt đối bỏ qua giá do Frontend gửi lên. | Backend Service (`order`, `giftbox`) |
| **BR-02** | **Sức chứa hộp quà:** Tổng `capacity_units * quantity` của các món trong hộp **không được vượt quá** `max_capacity` của mẫu hộp đã chọn. | Frontend (UX) + Backend (Enforcement) |
| **BR-03** | **Phí thiệp, phí gói & giới hạn lời chúc:** Thiệp và kiểu gói quà đều có phí cấu hình trong DB (`card_fee`, `wrap_fee`). Lời chúc trên thiệp giới hạn **tối đa 100 ký tự** (`VARCHAR(100)`). | Frontend + Backend + DB Constraint |
| **BR-04** | **Trừ tồn kho nguyên tử theo từng món thành phần:** Khi đặt hàng, hệ thống mở DB Transaction, khóa bản ghi (`FOR UPDATE` trên MySQL) và trừ tồn kho của **từng sản phẩm lẻ**, **từng món bên trong hộp quà**, **mẫu hộp**, **thiệp** và **phụ kiện gói** nếu được chọn. Nếu bất kỳ 1 thành phần nào không đủ hàng → Rollback toàn bộ đơn hàng và báo rõ tên món thiếu. | Backend Transaction (`order.service.js`) |
| **BR-05** | **Snapshot dữ liệu đơn hàng:** Khi tạo đơn, lưu cứng `unit_price`, `product_name`, `card_message`, `card_fee`, `wrap_fee` vào `order_items` và `order_gift_boxes`. Thay đổi giá SP sau này không làm sai lệch đơn cũ. | Database Schema & `order.service.js` |
| **BR-06** | **Vòng đời đơn hàng (State Machine):** Không cho phép chuyển trạng thái tùy ý. Luồng hợp lệ:<br>`PENDING_PAYMENT` → `CONFIRMED` / `PAYMENT_FAILED` / `CANCELLED`<br>`PENDING_CONFIRMATION` → `CONFIRMED` / `CANCELLED`<br>`CONFIRMED` → `PACKING` / `CANCELLED`<br>`PACKING` → `SHIPPING` / `CANCELLED`<br>`SHIPPING` → `COMPLETED` / `DELIVERY_FAILED`<br>`COMPLETED` → `RETURN_REQUESTED` → `REFUNDING` → `REFUNDED` | `stateMachine.js` |
| **BR-07** | **Hoàn kho an toàn:** Chỉ hoàn kho khi đơn chuyển sang `CANCELLED`, `PAYMENT_FAILED`, hoặc `DELIVERY_FAILED` (có cờ `stock_restored` chống hoàn kho 2 lần). **Không tự động cộng tồn kho** khi khách mới gửi `RETURN_REQUESTED` — chỉ cộng kho khi Admin xác nhận đã nhận & kiểm tra hàng hoàn tốt. | `order.service.js` & `returnRequest.service.js` |
| **BR-08** | **Idempotency cho thanh toán & hoàn tiền:** Mỗi giao dịch VNPay gắn `txn_ref` duy nhất; webhook/return callback kiểm tra trạng thái đã xử lý để tránh ghi nhận thanh toán hoặc trừ/hoàn kho lặp. | `payments` table (`UNIQUE txn_ref`) & `order.service.js` |
| **BR-09** | **Gợi ý quà tặng theo quy tắc (Rule-Based, Không AI):** Lọc sản phẩm `is_active = 1`, `stock > 0`, `price <= budget_max`, sau đó chấm điểm: khớp `recipient` (+30), khớp `occasion` (+30), khớp `hobby` (+25), khớp `seasonal_boost` từ `UC23` (+20), gần mức ngân sách tối ưu (+15). Sắp xếp giảm dần theo điểm. | `recommendation.service.js` |
| **BR-10** | **Ghi nhận doanh thu chuẩn kế toán:** Doanh thu chỉ tính trên đơn có trạng thái `COMPLETED` (hoặc đã `PAID` và không thuộc `CANCELLED`/`PAYMENT_FAILED`/`REFUNDED`). Báo cáo phải tách bạch: Tổng giá trị đơn, Doanh thu thực nhận, Tổng tiền hoàn trả. | `analytics.service.js` |
| **BR-11** | **Điều kiện đánh giá (`UC06`):** Khách hàng chỉ được đánh giá sản phẩm nếu có ít nhất 1 đơn ở trạng thái `COMPLETED` chứa sản phẩm đó (kể cả nằm trong hộp quà) và mỗi cặp `(user_id, order_id, product_id)` chỉ đánh giá 1 lần. | `review.service.js` |
| **BR-12** | **Chính sách vận chuyển (`UC12`, `UC22`):** Phí ship tính theo khu vực & phương thức cấu hình trong bảng `shipping_methods` (mặc định: Nội thành Tiêu chuẩn 20.000đ, Nội thành Hỏa tốc 45.000đ, Ngoại tỉnh 35.000đ; **Freeship 0đ** khi tiền hàng >= `free_shipping_threshold`, mặc định 500.000đ). Hỗ trợ tách thông tin người nhận và tùy chọn `hide_price = true`. | `shipping.service.js` |

## 3. Xử lý Edge Cases bắt buộc

| Tình huống ngoại lệ | Cách hệ thống xử lý |
| :--- | :--- |
| Hai khách hàng cùng mua sản phẩm cuối cùng (`stock = 1`) | Transaction kiểm tra điều kiện `UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`; nếu `affectedRows === 0` thì Rollback và trả HTTP `409 Conflict` báo hết hàng. |
| Khách gửi request đặt hàng lặp liên tục (double-click) | Hỗ trợ header `Idempotency-Key` + rate limit trên endpoint `POST /api/orders`; nếu trùng `idempotency_key` trong cùng user thì trả về đơn đã tạo. |
| Mã giảm giá hết hạn / hết lượt / dùng quá số lần/khách | Kiểm tra trong Transaction: `is_active = 1`, `NOW() BETWEEN start_at AND end_at`, `used_count < usage_limit`, `min_order_value <= subtotal`, đếm lượt user đã dùng < `per_user_limit`. Cập nhật `used_count = used_count + 1 WHERE used_count < usage_limit`. |
| Thanh toán VNPay thành công nhưng callback gọi lặp lại | Kiểm tra `payment.status === 'SUCCESS'`; nếu đã xử lý trả `200 OK` (idempotent), không ghi nhận doanh thu hay đổi trạng thái lần 2. |
| Khách hủy giao dịch trên cổng VNPay | Callback nhận `vnp_ResponseCode !== '00'` → chuyển đơn sang `PAYMENT_FAILED`, đánh dấu giao dịch `FAILED`, tự động hoàn kho từng món thành phần (nếu `stock_restored = 0`). |
| Sản phẩm ngừng bán (`is_active = 0`) vẫn nằm trong giỏ cũ | Khi checkout, Backend kiểm tra `is_active = 1` cho mọi sản phẩm; nếu có món ngừng bán thì chặn đặt hàng và báo rõ tên món. |
| Khách sửa giá trong payload JSON gửi lên API đặt hàng | Backend chỉ đọc `product_id`, `quantity`, `box_id`, `items[]`, `card_id`, `wrap_id`, `voucher_code`, `shipping_method_id` — hoàn toàn không đọc trường `price` hay `total` từ request body. |
