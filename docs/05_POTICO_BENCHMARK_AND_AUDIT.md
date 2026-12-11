# BÁO CÁO RÀ SOÁT & ĐỐI CHIẾU THỰC TẾ VỚI POTICO.VN (HỘP QUÀ TẶNG TP.HCM)

Nguồn đối chiếu thực tế: `https://potico.vn/collection/hop-qua-tang/en?hub=Ho+Chi+Minh`

## 1. Các lỗ hổng phát hiện khi đối chiếu GiftCraft với Potico.vn và cách đã khắc phục triệt để

| STT | Tiêu chí trên Potico.vn (Thực tế) | Lỗ hổng của GiftCraft trước khi rà soát | Nâng cấp đã thực hiện & Kiểm chứng |
| :---: | :--- | :--- | :--- |
| **1** | **Bộ sưu tập Hộp Quà Có Sẵn (Curated Gift Boxes)** hiển thị rõ *"Bên trong hộp gồm gì"*, mua nhanh 1 click | Có 15 Combo trong DB nhưng chưa có trang bán, chưa thêm giỏ được ở `RecommendationPage`, và `POST /api/orders` chưa hỗ trợ `combos[]` trừ kho từng món thành phần | - Thêm bảng `order_combos` vào `schema.sql` & `db.js`.<br>- Nâng cấp `POST /api/orders` & `restoreOrderStock` trừ/hoàn kho **từng món trong `combo_items`** nguyên tử.<br>- Xây mới trang `/combos` (`CombosPage.jsx`) lọc nhanh theo dịp lễ + hiện đầy đủ món bên trong + bật nút mua combo trên `RecommendationPage.jsx`. |
| **2** | **Chọn Khu vực giao (Delivery Hub: TP.HCM / Hà Nội)** & **Khung giờ giao (Time Slot)** + nhãn Giao trong ngày | Mới có `delivery_date` đơn lẻ, chưa có `delivery_hub` và `delivery_time_slot` | - Bổ sung cột `delivery_hub`, `delivery_time_slot` vào bảng `orders`.<br>- Thêm thanh chọn khu vực giao (Top Bar) ở `Navbar.jsx` (hiện badge Giao hỏa tốc 2–4h cho TP.HCM) & chọn **3 khung giờ giao** (`08:00–12:00`, `13:00–17:00`, `17:00–21:00`) ở `CartCheckoutPage.jsx`. |
| **3** | **Add-on Upsell** (mua kèm món nhỏ xinh) & **Mẫu lời chúc nhanh** | Khách phải tự quay lại trang sản phẩm để thêm món nhỏ và tự gõ toàn bộ lời chúc | - Thêm khối **Gợi ý mua kèm (Add-on)** 1-click ngay trong `CartCheckoutPage.jsx`.<br>- Thêm **4 mẫu câu chúc nhanh** (Sinh nhật, Tình yêu, 8/3, Tốt nghiệp `<= 100` ký tự) trong `GiftBoxBuilderPage.jsx`. |
| **4** | **Chi tiết đơn hàng & Đánh giá sau mua (`UC06`)** | `OrdersPage.jsx` chưa hiện danh sách sản phẩm/hộp quà chi tiết trong đơn và chưa có form chấm sao đánh giá sau khi đơn `COMPLETED` | - Hiển thị đầy đủ danh sách sản phẩm lẻ, combo, hộp tự thiết kế (món bên trong + lời chúc thiệp) trong `OrdersPage.jsx`.<br>- Thêm form **Đánh giá 1–5 sao** cho khách khi đơn đạt `COMPLETED` (hỗ trợ cả SP trong combo/hộp quà). |
| **5** | **Đầy đủ UI Quản trị cho toàn bộ 24 UC (`UC06`, `UC15`–`UC25`)** | `AdminDashboardPage.jsx` mới có 6 tab, thiếu giao diện chỉnh Biểu phí vận chuyển (`UC22`), Quy tắc gợi ý (`UC23`), Duyệt đánh giá (`UC06`), Form thêm SP (`UC17`) & Tạo Voucher (`UC19`) | - Nâng cấp `AdminDashboardPage.jsx` lên **9 tab hoàn chỉnh** nối 100% Backend API thật cho mọi chức năng trong `T12`. |

## 2. Siết chặt Nghiệp vụ Vận chuyển Ngoại tỉnh (Zone Matching Security)
- **Tách vùng nghiêm ngặt (`inner_city` vs `outer_province`):**
  - Nội thành TP.HCM (`Ho Chi Minh`): `INNER_STD` (20.000đ, 1–2 ngày, Freeship >= 500k) và `INNER_EXP` (45.000đ, 2–4 giờ, Freeship >= 800k) kèm chọn khung giờ giao.
  - Ngoại tỉnh (`Ha Noi` / `Tinh khac`): `OUTER_STD` (35.000đ, 3–5 ngày, Freeship >= 500k) và `OUTER_EXP` (55.000đ, 1–2 ngày đường bay, Freeship >= 800k).
- **Chống chọn sai vùng ở cả Frontend & Backend:**
  - Frontend (`CartCheckoutPage.jsx`) tự lọc phương thức giao theo khu vực và ẩn chọn khung giờ hỏa tốc khi là đơn ngoại tỉnh (thay bằng thông báo đóng thùng carton 5 lớp chống sốc).
  - Backend (`shipping.routes.js` & `order.routes.js`) trả HTTP `400 Bad Request` nếu đơn ngoại tỉnh cố gửi mã vận chuyển nội thành, đồng thời tự chuẩn hóa khung giờ ngoại tỉnh thành `'Giờ hành chính (theo ĐVVC)'`.

## 3. Điểm vượt trội riêng của GiftCraft so với Potico.vn (Dùng để bảo vệ đồ án)
1. **Gift Box Builder động kiểm soát sức chứa theo đơn vị (`capacity_units` vs `max_capacity`):** Potico chủ yếu bán hộp phối sẵn + add-on rời; GiftCraft cho phép tự phối từng món bên trong hộp với thanh đo sức chứa thời gian thực và chặn vượt sức chứa ở cả Frontend lẫn Backend.
2. **Gợi ý quà tặng theo quy tắc (`Rule-Based Recommendation Engine`):** Chấm điểm theo 4 tiêu chí + quy tắc ưu tiên mùa lễ Admin cấu hình trực tiếp (`UC23`), không cần phụ thuộc API AI trả phí.
3. **Trừ & hoàn kho nguyên tử cấp thành phần (Component-level ACID Inventory):** Dù mua lẻ, mua Combo hay tự thiết kế Hộp quà, hệ thống đều khóa và trừ/hoàn kho chính xác từng món vật lý.
