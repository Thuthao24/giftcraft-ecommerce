# CHƯƠNG 4: PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG

## 4.1. Phân tích yêu cầu chức năng và phi chức năng

### 4.1.1. Các tác nhân sử dụng hệ thống
Hệ thống thương mại điện tử GiftCraft phục vụ ba nhóm người dùng chính với phạm vi quyền hạn tách biệt:
- **Khách vãng lai (Guest):** Có thể truy cập trang chủ, duyệt danh mục sản phẩm, tìm kiếm và lọc sản phẩm theo nhiều tiêu chí, xem chi tiết sản phẩm và đánh giá của người mua trước, trải nghiệm công cụ tự thiết kế hộp quà cá nhân hóa (*Gift Box Builder*), sử dụng chức năng gợi ý quà tặng theo quy tắc (*Gift Recommendation*), xem danh sách combo có sẵn, đọc đầy đủ 7 trang chính sách của cửa hàng, đồng thời thực hiện đăng ký tài khoản xác thực 2 bước qua Gmail OTP và đăng nhập vào hệ thống.
- **Khách hàng đã đăng nhập (Customer):** Kế thừa toàn bộ quyền của khách vãng lai; sau khi đăng nhập có thể đăng xuất, quản lý hồ sơ và đổi mật khẩu, đồng bộ giỏ hàng trên cơ sở dữ liệu, lưu và áp dụng mã giảm giá (Voucher), đặt hàng thanh toán COD hoặc trực tuyến qua VNPay Sandbox, theo dõi tiến trình vận đơn, tự hủy đơn trước khi cửa hàng xác nhận (trong vòng 30 phút), gửi đánh giá xác thực sau khi hoàn tất đơn và tạo yêu cầu đổi trả/hoàn tiền trong 48 giờ.
- **Quản trị viên (Admin):** Có quyền truy cập khu vực quản trị (`/admin`) để theo dõi doanh thu thực nhận, lợi nhuận gộp và biểu đồ thống kê (Chart.js), quản lý danh mục, sản phẩm, nhập kho và xem lịch sử biến động tồn kho, quản lý combo quà tặng, xử lý vòng đời đơn hàng, cấu hình mã giảm giá, phương thức vận chuyển, quy tắc gợi ý, duyệt đánh giá, xử lý yêu cầu đổi trả và quản lý tài khoản khách hàng (CRM).

### 4.1.2. Yêu cầu chức năng
Hệ thống được thiết kế đáp ứng trọn vẹn 24 chức năng nghiệp vụ trọng tâm:
- **Nhóm chức năng khách hàng:** Đăng ký tài khoản xác thực Gmail OTP; đăng nhập, đăng xuất và quản lý hồ sơ cá nhân; tìm kiếm sản phẩm theo từ khóa và lọc đa tiêu chí (danh mục, khoảng giá, dịp tặng, đối tượng nhận, phong cách); xem chi tiết sản phẩm và đánh giá; tự thiết kế hộp quà cá nhân hóa (chọn hộp, thêm quà theo sức chứa, chọn thiệp, nhập lời chúc ≤ 100 ký tự, chọn kiểu gói); nhận gợi ý quà tặng theo quy tắc không dùng AI; quản lý giỏ hàng (sản phẩm lẻ, hộp tự thiết kế, combo); lưu và áp dụng Voucher; đặt hàng và thanh toán COD / VNPay Sandbox; theo dõi hành trình đơn hàng, hủy đơn, đánh giá xác thực và yêu cầu đổi trả.
- **Nhóm chức năng quản trị:** Xem Dashboard thống kê tổng quan và xuất báo cáo CSV; quản lý danh mục, sản phẩm, combo và nhập kho; cập nhật trạng thái đơn hàng theo luồng chuẩn và gắn mã vận đơn; quản lý Voucher (công khai/nhập tay, khóa thủ công); quản lý quy tắc gợi ý và phí vận chuyển theo vùng; kiểm duyệt đánh giá và xử lý đổi trả; khóa/mở khóa tài khoản khách hàng; nhận thông báo đơn hàng mới và cảnh báo sản phẩm sắp hết kho.

### 4.1.3. Yêu cầu phi chức năng
- **Tính toàn vẹn dữ liệu và xử lý đồng thời:** Đảm bảo không bao giờ xảy ra bán vượt tồn kho (*overselling*) khi nhiều khách hàng cùng đặt chiếc sản phẩm cuối cùng; mọi thao tác trừ kho, lưu đơn và sử dụng Voucher đều thực hiện trong một giao dịch nguyên tử (*ACID Transaction*).
- **Bảo mật:** Mật khẩu băm bằng `bcryptjs`, xác thực phiên bằng JWT kèm cơ chế thu hồi tức thì (`token_version`), phân quyền RBAC ngăn khách hàng truy cập API quản trị (`HTTP 403`), chống sửa giá từ phía trình duyệt (*Backend-only Pricing*), chống Brute-force, XSS, Rate Limiting và CSV Formula Injection.
- **Hiệu năng và trải nghiệm:** Thời gian phản hồi API nhanh nhờ đánh chỉ mục (*Index*) hợp lý trên MySQL; giao diện tương thích tốt trên cả máy tính và điện thoại (`375px`), tự động cuộn lên đầu trang khi chuyển tuyến.

---

## 4.2. Phân tích quy trình nghiệp vụ

### 4.2.1. Quy trình tự thiết kế hộp quà và đặt hàng
1. Khách hàng truy cập công cụ **Gift Box Builder**, chọn một mẫu hộp quà có sức chứa tối đa xác định (`max_capacity`).
2. Khách hàng thêm từng món quà vào hộp. Ở mỗi thao tác, hệ thống tự động cộng dồn sức chứa đã dùng và đối chiếu với sức chứa tối đa cũng như tồn kho thực tế; nếu vượt sức chứa hoặc hết hàng sẽ chặn thao tác và thông báo ngay.
3. Khách hàng tùy chọn mẫu thiệp chúc mừng (bắt buộc chọn mẫu thiệp trả phí nếu nhập lời chúc tối đa 100 ký tự) và kiểu giấy gói/ruy băng. Tổng giá hộp quà được cập nhật tức thì theo thời gian thực.
4. Khi bấm **Thêm hộp quà vào giỏ**, nếu chưa đăng nhập, hệ thống giữ nguyên cấu hình hộp quà và điều hướng sang trang đăng nhập, sau đó tự động thêm vào giỏ hàng cơ sở dữ liệu.
5. Tại trang **Giỏ hàng & Thanh toán**, khách hàng nhập thông tin người nhận (địa chỉ đủ 3 cấp: số nhà/đường, quận/huyện, tỉnh/thành phố), chọn lịch giao hàng (không cho chọn ngày quá khứ), chọn phương thức vận chuyển phù hợp khu vực, áp mã Voucher tốt nhất và chọn thanh toán **COD** hoặc **VNPay**.

### 4.2.2. Quy trình xử lý vòng đời đơn hàng và hoàn kho
Đơn hàng vận hành theo máy trạng thái chặt chẽ gồm 12 trạng thái:
- **Đơn COD:** `PENDING_CONFIRMATION` → `CONFIRMED` → `PACKING` → `SHIPPING` → `COMPLETED` (hoặc `DELIVERY_FAILED`).
- **Đơn VNPay:** `PENDING_PAYMENT` → sau khi thanh toán thành công chuyển sang `CONFIRMED` và tiếp tục quy trình đóng gói/giao hàng; nếu thanh toán thất bại hoặc quá hạn **15 phút** chưa thanh toán sẽ tự động chuyển `PAYMENT_FAILED` và hoàn lại toàn bộ tồn kho từng thành phần cùng lượt sử dụng Voucher.
- **Hủy đơn và Đổi trả:** Khách hàng chỉ được tự hủy đơn trước khi cửa hàng xác nhận (`PENDING_PAYMENT` / `PENDING_CONFIRMATION`) trong vòng 30 phút. Sau khi đơn `COMPLETED`, khách hàng có 48 giờ để gửi yêu cầu đổi trả (`RETURN_REQUESTED` → `REFUNDING` → `REFUNDED`).

---

## 4.3. Sơ đồ Use Case và đặc tả chức năng

### 4.3.1. Tổng quan sơ đồ Use Case

![Sơ đồ Use Case hệ thống GiftCraft](images/UseCase_GiftCraft.png)

Sơ đồ Use Case của hệ thống GiftCraft được chia làm hai phân hệ lớn tương ứng với các nhóm tác nhân:
- **Phân hệ Khách hàng (Guest & Customer):** Gồm nhóm Use Case tài khoản (Đăng ký OTP, Đăng nhập, Quản lý hồ sơ), nhóm khám phá sản phẩm (Xem danh mục, Tìm kiếm & lọc, Xem chi tiết), nhóm cá nhân hóa cốt lõi (**Tự thiết kế hộp quà**, **Gợi ý quà tặng theo quy tắc**, Xem Combo), và nhóm mua sắm (Quản lý giỏ hàng, Lưu/áp Voucher, Đặt hàng, Thanh toán VNPay/COD, Theo dõi/hủy đơn, Đánh giá & Đổi trả).
- **Phân hệ Quản trị viên (Admin):** Gồm Dashboard thống kê & xuất CSV, Quản lý sản phẩm/danh mục/tồn kho, Quản lý Combo, Quản lý đơn hàng & vận đơn, Quản lý Voucher, Quản lý vận chuyển, Quản lý quy tắc gợi ý, Quản lý đánh giá & đổi trả, và Quản lý khách hàng (CRM). Ngoài ra, hệ thống tích hợp hai tác nhân ngoài là `VNPay Sandbox` (xử lý thanh toán trực tuyến qua quan hệ `<<include>>`) và `Gmail SMTP` (gửi mã OTP xác thực đăng ký), cùng các quan hệ mở rộng `<<extend>>` cho thao tác áp dụng Voucher và chọn thiệp chúc mừng.

### 4.3.2. Đặc tả các chức năng trọng tâm

| Chức năng | Tác nhân | Điều kiện tiên quyết | Luồng xử lý chính | Ngoại lệ / Ràng buộc |
|---|---|---|---|---|
| **Tự thiết kế hộp quà** | Guest / Customer | Có ít nhất 1 mẫu hộp và 1 món quà đang bán | Chọn hộp → Thêm quà → Chọn thiệp/lời chúc/gói quà → Xem trước giá → Thêm vào giỏ | Vượt sức chứa (`400`); hết tồn kho (`409`); nhập lời chúc nhưng chưa chọn thiệp (`400`); lời chúc > 100 ký tự (`400`) |
| **Gợi ý quà tặng** | Guest / Customer | Dữ liệu sản phẩm/combo có gắn tag dịp, đối tượng, sở thích | Nhập người nhận, dịp tặng, sở thích, ngân sách → Lọc cứng theo ngân sách & tồn kho → Chấm điểm theo quy tắc → Trả về Top 12 | Ngân sách ≤ 0 (`400`); không có sản phẩm khớp thì hiển thị gợi ý tăng ngân sách |
| **Đặt hàng & Thanh toán** | Customer | Đã đăng nhập, giỏ hàng có ít nhất 1 sản phẩm/hộp/combo | Gửi đơn kèm `Idempotency-Key` → Backend tự tính giá từ DB → Kiểm tra Voucher & phí ship → Trừ tồn kho nguyên tử → Lưu đơn + Snapshot → Trả kết quả COD hoặc URL VNPay | Thiếu tồn kho thì `ROLLBACK` (`409`); sai vùng vận chuyển (`400`); gửi trùng `Idempotency-Key` trả lại đơn cũ |
| **Quản lý đơn hàng (Admin)** | Admin | Đã đăng nhập quyền `admin` | Xem danh sách đơn → Chuyển trạng thái hợp lệ theo State Machine → Nhập đơn vị vận chuyển & mã vận đơn | Customer gọi API bị chặn (`403`); không cho phép chuyển nhảy cóc trạng thái hoặc xác nhận đơn VNPay chưa thanh toán |

---

## 4.4. Sơ đồ Activity và Sequence

### 4.4.1. Sơ đồ hoạt động (Activity Diagram)

![Sơ đồ hoạt động Gift Box Builder và Đặt hàng](images/Activity_GiftBox_Order.png)

Hệ thống tập trung mô tả 3 luồng hoạt động cốt lõi:
1. **Luồng Gift Box Builder:** Bắt đầu → Chọn mẫu hộp → Lặp chọn món quà (kiểm tra `used_capacity <= max_capacity` và `stock >= qty`) → Chọn thiệp & nhập lời chúc → Chọn gói quà → Tính tổng tiền → Kiểm tra đăng nhập → Lưu vào giỏ hàng DB.
2. **Luồng Gift Recommendation:** Nhập tiêu chí (đối tượng, dịp, sở thích, ngân sách) → Truy vấn sản phẩm lẻ còn hàng và Combo còn đủ mọi thành phần trong ngưỡng giá → Tính điểm phù hợp theo ma trận quy tắc → Sắp xếp giảm dần theo điểm → Hiển thị tối đa 12 gợi ý kèm lý do phù hợp.
3. **Luồng Đặt hàng & Thanh toán:** Chọn địa chỉ 3 cấp & lịch giao → Áp Voucher → Chọn COD hoặc VNPay → Mở DB Transaction trừ kho → Nếu COD thì hoàn tất đơn chờ xác nhận; nếu VNPay thì chuyển cổng thanh toán, xác thực chữ ký trả về và cập nhật trạng thái hoặc tự động hoàn kho khi thất bại.

### 4.4.2. Biểu đồ tuần tự (Sequence Diagram) — Đặt hàng và Thanh toán VNPay

![Biểu đồ tuần tự Đặt hàng và Thanh toán VNPay](images/Sequence_Order_VNPay.png)

Luồng tuần tự đảm bảo tính nhất quán tuyệt đối giữa ReactJS, Express API, MySQL InnoDB và cổng VNPay Sandbox: mọi tính toán giá bán, phí vận chuyển và mức giảm Voucher đều diễn ra ở phía Backend bên trong giao dịch cơ sở dữ liệu; chỉ khi trừ tồn kho thành công cho toàn bộ thành phần của hộp quà/combo thì đơn hàng mới được ghi nhận (`COMMIT`).

---

## 4.5. Thiết kế cơ sở dữ liệu (ERD)

![Sơ đồ ERD cơ sở dữ liệu GiftCraft](images/ERD_GiftCraft.png)

Cơ sở dữ liệu `giftcraft_db` được thiết kế chuẩn hóa đạt dạng chuẩn **3NF** trên **MySQL 8.0 (InnoDB, `utf8mb4_unicode_ci`)**, gồm **24 bảng** chia theo 5 nhóm nghiệp vụ:

| Nhóm bảng | Danh sách bảng | Vai trò chính |
|---|---|---|
| **Người dùng & Xác thực (3 bảng)** | `users`, `email_verifications`, `admin_notifications` | Lưu tài khoản, mật khẩu băm, `token_version`, mã OTP xác thực đăng ký và thông báo đơn mới cho Admin. |
| **Sản phẩm, Combo & Kho (6 bảng)** | `categories`, `products`, `combos`, `combo_items`, `inventory_logs`, `recommendation_rules` | Hợp nhất 4 loại vật phẩm (`gift`, `box`, `card`, `wrap`), lưu sức chứa, giá vốn/giá bán, cấu phần combo, lịch sử kho và quy tắc gợi ý. |
| **Giỏ hàng, Voucher & Ship (5 bảng)** | `carts`, `cart_items`, `vouchers`, `user_vouchers`, `shipping_methods` | Lưu giỏ hàng bền vững trên DB, ví Voucher cá nhân, cơ chế khóa thủ công và bảng phí vận chuyển theo vùng. |
| **Đơn hàng & Snapshot (6 bảng)** | `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` | Lưu đơn hàng, khóa chống trùng `uq_orders_user_idem` và snapshot giá bán/giá vốn/thành phần tại thời điểm mua. |
| **Thanh toán & Hậu mãi (4 bảng)** | `payments`, `order_status_history`, `reviews`, `return_requests` | Lưu giao dịch VNPay/COD, nhật ký chuyển trạng thái vận đơn, đánh giá xác thực (unique theo đơn) và yêu cầu đổi trả. |

Việc tách riêng các bảng snapshot (`order_gift_boxes`, `order_gift_box_items`, `order_combo_items`) giải quyết triệt để hai bài toán thực tế: tránh sai lệch lịch sử lợi nhuận gộp (COGS) khi cửa hàng thay đổi giá nhập/giá bán sau này, và đảm bảo hoàn kho chính xác từng thành phần nếu đơn hàng bị hủy.

---

## 4.6. Thiết kế kiến trúc hệ thống

Hệ thống áp dụng kiến trúc **Client–Server tách biệt (Decoupled SPA + Modular Monolith REST API)**:
- **Tầng trình bày (Frontend SPA):** Xây dựng bằng ReactJS 18 (Vite) và Tailwind CSS, giao tiếp với Backend hoàn toàn qua RESTful API (Axios) với cơ chế tự đính kèm `Authorization: Bearer <token>` và tự xử lý hết hạn phiên.
- **Tầng nghiệp vụ (Backend Modular Monolith):** Xây dựng trên Node.js và Express.js, tổ chức gọn gàng thành **12 module độc lập** (`auth`, `catalog`, `giftbox`, `recommendation`, `cart`, `voucher`, `shipping`, `order`, `review`, `returnRequest`, `crm`, `analytics`) với tổng cộng **76 API endpoints** chuẩn hóa định dạng phản hồi `{ success, message, data }` và header truy vết `X-Request-Id`.
- **Tầng dữ liệu (Database Layer):** Sử dụng kết nối pool `mysql2/promise` tới MySQL 8.0, hỗ trợ giao dịch `withTransaction()` và cung cấp lớp tương thích SQLite cho môi trường kiểm thử tự động độc lập.
- **Tầng tích hợp ngoài:** Kết nối cổng thanh toán **VNPay Sandbox 2.1.0** (`HMAC-SHA512`) và **Gmail SMTP** (`nodemailer`) để gửi OTP xác thực và email cảnh báo đơn hàng mới.

---

## 4.7. Thiết kế giao diện UI/UX

Giao diện GiftCraft được thiết kế theo phong cách hiện đại, ấm áp, phù hợp đặc thù ngành quà tặng cá nhân hóa:
- **Hệ thống màu sắc & Typography:** Tông màu chủ đạo hồng cánh sen / đỏ rượu vang (`brand-600`, `rose-50`) kết hợp nền trắng sạch và chữ xám đậm (`slate-900`) tạo độ tương phản cao, dễ đọc và gợi cảm giác trang nhã.
- **Bố cục Sitemap rõ ràng:** Thanh điều hướng cố định gồm Trang chủ (`/`), Sản phẩm (`/products`), Combo (`/combos`), Tự thiết kế hộp quà (`/builder`), Gợi ý quà (`/recommend`), Giỏ hàng (`/cart`), Đơn hàng (`/orders`), Tài khoản (`/profile`) và Khu vực quản trị (`/admin`). Footer tích hợp đầy đủ 7 trang chính sách pháp lý (`/policy/:slug`).
- **Trải nghiệm tương tác trực quan:** Trang **Gift Box Builder** hiển thị khung mô phỏng hộp quà trực quan cùng thanh tiến độ sức chứa (`used/max`) và bảng tóm tắt giá cập nhật theo thời gian thực. Trang **Combo** ghép ảnh thật của các sản phẩm thành phần bên trong hộp để khách hàng thấy rõ từng món nhận được.
- **Thiết kế đáp ứng (Responsive):** Tối ưu lưới hiển thị từ 1 cột trên điện thoại (`375px`) đến 3–4 cột trên máy tính, bổ sung thanh thao tác cố định phía dưới trên mobile và tự động cuộn về đầu trang khi chuyển route.

---

## 4.8. Thiết kế chức năng cá nhân hóa hộp quà và thuật toán gợi ý sản phẩm

### 4.8.1. Thiết kế chức năng cá nhân hóa hộp quà (Gift Box Builder)
Mỗi hộp quà có sức chứa tối đa `max_capacity` (Size S = 6, Size M = 10, Size L = 14–15, Size XL = 18 đơn vị) và mỗi món quà chiếm `capacity_units` đơn vị (ví dụ: móc khóa = 1, nến thơm / sổ tay / ly, cốc = 2, gấu bông = 3).

**Công thức kiểm soát sức chứa và tính giá:**

```text
UsedCapacity      = Σ (capacity_units[i] × quantity[i])
RemainingCapacity = max_capacity(box) - UsedCapacity
TotalBoxPrice     = P_box + Σ (P_gift[i] × q[i]) + P_card + P_wrap
```

**Các quy tắc ràng buộc nghiệp vụ:**
- Bắt buộc chọn 1 mẫu hộp đang hoạt động và ít nhất 1 món quà bên trong (`UsedCapacity <= max_capacity`).
- Gộp các món quà trùng `product_id` trước khi đối chiếu tồn kho (`stock >= quantity × box_quantity`) nhằm ngăn vượt kho.
- Lời chúc trên thiệp tối đa 100 ký tự, tự động lọc thẻ HTML/script nhưng giữ ký tự cảm xúc (như `<3`), và bắt buộc chọn mẫu thiệp trả phí khi khách có nhập lời chúc.

### 4.8.2. Thiết kế thuật toán gợi ý sản phẩm theo quy tắc (Rule-Based)
Thay vì dùng mô hình AI phức tạp, hệ thống cài đặt bộ máy gợi ý dựa trên quy tắc minh bạch, phản hồi nhanh và không bao giờ đề xuất sản phẩm hết hàng hay vượt ngân sách:
1. **Bước 1 — Lọc cứng (Hard Filter):** Chỉ chọn các sản phẩm lẻ đang bán còn tồn kho và các Combo có 100% sản phẩm thành phần còn đủ tồn kho, thỏa mãn `budget_min <= price <= budget_max`.
2. **Bước 2 — Chấm điểm phù hợp (Scoring Matrix):**
   - Điểm nền mặc định: `+10 điểm`.
   - Khớp đối tượng nhận (`recipient`): `+30 điểm`.
   - Khớp dịp tặng (`occasion`): `+30 điểm`.
   - Khớp sở thích / phong cách (`hobby`): `+25 điểm`.
   - Khớp quy tắc tăng cường động do Admin cấu hình trong bảng `recommendation_rules`: `+boost_score` (mặc định `+20 điểm`).
   - Giá sản phẩm nằm trong vùng tối ưu `0.45 × budget_max <= price <= budget_max`: `+15 điểm` (giúp ưu tiên quà tương xứng ngân sách).
3. **Bước 3 — Xếp hạng và giải thích:** Sắp xếp giảm dần theo điểm số (nếu bằng điểm thì ưu tiên giá thấp hơn), trả về tối đa **12 gợi ý hàng đầu** kèm danh sách lý do phù hợp (`match_reasons`).
