# CHƯƠNG 4: PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG

## 4.1. Phân tích yêu cầu chức năng và phi chức năng

### 4.1.1. Các tác nhân sử dụng hệ thống
Hệ thống thương mại điện tử GiftCraft phục vụ bốn tác nhân với phạm vi quyền hạn tách biệt:
- **Khách vãng lai (Guest):** Có thể truy cập trang chủ, duyệt danh mục sản phẩm, tìm kiếm và lọc sản phẩm theo nhiều tiêu chí, xem chi tiết sản phẩm và đánh giá của người mua trước, trải nghiệm công cụ tự thiết kế hộp quà cá nhân hóa (*Gift Box Builder*), sử dụng chức năng gợi ý quà tặng theo quy tắc (*Gift Recommendation*), xem danh sách combo có sẵn, dùng giỏ hàng tạm lưu trên trình duyệt (được gộp vào tài khoản sau khi đăng nhập) và đọc đầy đủ 7 trang chính sách của cửa hàng. Muốn đặt hàng thì phải đăng nhập.
- **Khách hàng đã đăng nhập (Customer):** Kế thừa toàn bộ quyền của khách vãng lai. Tài khoản được tạo sau khi xác thực email bằng mã OTP. Khách hàng quản lý hồ sơ, sổ địa chỉ và mật khẩu, đồng bộ giỏ hàng trên cơ sở dữ liệu, lưu và áp dụng mã giảm giá (Voucher), đặt hàng thanh toán COD hoặc trực tuyến qua VNPay Sandbox, theo dõi tiến trình vận đơn, tự hủy đơn theo quy định ở mục 4.2.2, gửi đánh giá xác thực sau khi hoàn tất đơn và tạo yêu cầu hoàn tiền, gửi bù hoặc đổi hàng trong 48 giờ.
- **Nhân viên (Staff):** Đăng nhập khu vực quản trị (`/admin`) nhưng chỉ thấy 3 màn hình: Đơn hàng, Sản phẩm & Kho, Đánh giá. Nhân viên xử lý và giao đơn, nhận kiện hoàn về kho, xem sản phẩm cùng lịch sử kho và duyệt đánh giá; không sửa sản phẩm, không nhập thêm hàng, không xem được giá vốn, doanh thu, dữ liệu khách hàng (CRM) và **không được chuyển đơn sang trạng thái đã hoàn tiền** (`REFUNDED`). Việc hoàn tiền tách riêng cho quản trị viên để người giao hàng không đồng thời là người duyệt chi.
- **Quản trị viên (Admin):** Có toàn quyền với 11 màn hình quản trị: Tổng quan, Đơn hàng, Sản phẩm & Kho, Hộp quà & Combo, Khuyến mãi, Khách hàng, Vận chuyển, Quy tắc gợi ý, Đánh giá, Đổi trả & Khiếu nại và Nhật ký quản trị. Các thao tác nhạy cảm của cả quản trị viên lẫn nhân viên đều được ghi vào nhật ký (`admin_audit_logs`).

### 4.1.2. Yêu cầu chức năng
Hệ thống được thiết kế đáp ứng trọn vẹn 24 chức năng nghiệp vụ trọng tâm:
- **Nhóm chức năng khách hàng:** Đăng ký tài khoản có xác thực email bằng mã OTP; đặt lại mật khẩu qua email; đăng nhập, đăng xuất và quản lý hồ sơ cá nhân; tìm kiếm sản phẩm theo từ khóa và lọc đa tiêu chí (danh mục, khoảng giá, dịp tặng, đối tượng nhận, phong cách); xem chi tiết sản phẩm và đánh giá; tự thiết kế hộp quà cá nhân hóa (chọn hộp, thêm quà theo sức chứa, chọn thiệp, nhập lời chúc ≤ 100 ký tự, chọn kiểu gói); nhận gợi ý quà tặng theo quy tắc không dùng AI; quản lý giỏ hàng (sản phẩm lẻ, hộp tự thiết kế, combo); lưu và áp dụng Voucher; đặt hàng và thanh toán COD / VNPay Sandbox; theo dõi hành trình đơn hàng, hủy đơn, đánh giá xác thực và yêu cầu hoàn tiền, gửi bù hoặc đổi hàng; đăng ký nhận tin khi có hàng lại.
- **Nhóm chức năng quản trị:** Xem Dashboard thống kê tổng quan và xuất báo cáo CSV; quản lý danh mục, sản phẩm, combo và nhập kho; cập nhật trạng thái đơn hàng theo luồng chuẩn và gắn mã vận đơn; quản lý Voucher (công khai/nhập tay, khóa thủ công); quản lý quy tắc gợi ý và phí vận chuyển theo vùng; kiểm duyệt đánh giá và xử lý đổi trả; khóa/mở khóa tài khoản khách hàng; cấp quyền nhân viên; xem nhật ký quản trị; nhận thông báo đơn hàng mới và cảnh báo sản phẩm sắp hết kho.

### 4.1.3. Yêu cầu phi chức năng
- **Tính toàn vẹn dữ liệu và xử lý đồng thời:** Đảm bảo không bao giờ xảy ra bán vượt tồn kho (*overselling*) khi nhiều khách hàng cùng đặt chiếc sản phẩm cuối cùng; mọi thao tác trừ kho, lưu đơn và sử dụng Voucher đều thực hiện trong một giao dịch nguyên tử (*ACID Transaction*).
- **Bảo mật:** Mật khẩu băm bằng `bcryptjs`, xác thực phiên bằng JWT kèm cơ chế thu hồi tức thì (`token_version`), phân quyền theo vai trò (Customer, Staff, Admin) ngăn truy cập trái quyền vào API quản trị (`HTTP 403`), chống sửa giá từ phía trình duyệt (*Backend-only Pricing*), chống Brute-force, XSS, Rate Limiting và CSV Formula Injection.
- **Hiệu năng và trải nghiệm:** Thời gian phản hồi API nhanh nhờ đánh chỉ mục (*Index*) hợp lý trên MySQL; giao diện tương thích tốt trên cả máy tính và điện thoại (`375px`), tự động cuộn lên đầu trang khi chuyển tuyến.

---

## 4.2. Phân tích quy trình nghiệp vụ

### 4.2.1. Quy trình tự thiết kế hộp quà và đặt hàng
1. Khách hàng truy cập công cụ **Gift Box Builder**, chọn một mẫu hộp quà có sức chứa tối đa xác định (`max_capacity`).
2. Khách hàng thêm từng món quà vào hộp. Ở mỗi thao tác, hệ thống tự động cộng dồn sức chứa đã dùng và đối chiếu với sức chứa tối đa cũng như tồn kho thực tế; nếu vượt sức chứa hoặc hết hàng sẽ chặn thao tác và thông báo ngay.
3. Khách hàng tùy chọn mẫu thiệp chúc mừng (bắt buộc chọn mẫu thiệp trả phí nếu nhập lời chúc tối đa 100 ký tự) và kiểu giấy gói/ruy băng. Tổng giá hộp quà được cập nhật tức thì theo thời gian thực.
4. Khi bấm **Thêm hộp quà vào giỏ**, nếu chưa đăng nhập, hộp quà được lưu trong giỏ tạm trên trình duyệt. Khi khách đăng nhập, giỏ tạm được gộp vào giỏ hàng trên cơ sở dữ liệu.
5. Tại trang **Giỏ hàng & Thanh toán**, khách hàng nhập thông tin người nhận (số nhà, tên đường và địa giới **2 cấp**: phường/xã và tỉnh/thành phố, theo 34 tỉnh, thành phố áp dụng từ ngày 01/07/2025; địa chỉ cũ có quận/huyện vẫn được chấp nhận), chọn lịch giao hàng (không cho chọn ngày quá khứ), chọn phương thức vận chuyển phù hợp khu vực, áp mã Voucher tốt nhất và chọn thanh toán **COD** hoặc **VNPay**. Đơn có chọn *giao quà ẩn giá* phải thanh toán trước, không dùng được COD.

**Công thức tổng tiền và miễn phí giao hàng.** Ngưỡng miễn phí giao hàng được xét trên tiền hàng **sau khi trừ Voucher**:

```text
Freeship áp dụng khi:  Subtotal - Discount >= free_shipping_threshold
ShippingFee  = fee                                       (không đạt ngưỡng)
             = fee - min(fee, max_freeship_discount)     (đạt ngưỡng; không đặt mức trần thì phí = 0)
TotalAmount  = max(0, Subtotal - Discount + ShippingFee)
```

Nhờ vậy khách không thể vừa dùng Voucher kéo giá trị đơn xuống dưới ngưỡng vừa được miễn phí giao hàng. Nếu tổng tiền máy chủ tính khác số khách đang thấy, hệ thống từ chối đặt đơn (`409`) và yêu cầu khách xem lại.

| Phương thức | Khu vực | Phí | Ngưỡng miễn phí |
|---|---|---:|---:|
| Giao tiêu chuẩn (`INNER_STD`) | Nội thành | 20.000đ | 500.000đ |
| Giao hỏa tốc (`INNER_EXP`) | Nội thành | 45.000đ | 800.000đ |
| Giao tiêu chuẩn (`OUTER_STD`) | Tỉnh khác | 35.000đ | 500.000đ |
| Giao nhanh (`OUTER_EXP`) | Tỉnh khác | 55.000đ | 800.000đ |

### 4.2.2. Quy trình xử lý vòng đời đơn hàng và hoàn kho
Đơn hàng vận hành theo máy trạng thái chặt chẽ gồm 12 trạng thái:
- **Đơn COD:** `PENDING_CONFIRMATION` → `CONFIRMED` → `PACKING` → `SHIPPING` → `COMPLETED` (hoặc `DELIVERY_FAILED`).
- **Đơn VNPay:** `PENDING_PAYMENT` → sau khi thanh toán thành công chuyển sang `CONFIRMED` và tiếp tục đóng gói, giao hàng. Nếu một lần thanh toán thất bại hoặc khách bấm hủy ở cổng, đơn **vẫn được giữ trong 15 phút** để khách thanh toán lại hoặc đổi sang COD. Quá hạn mà chưa trả tiền thì đơn chuyển `PAYMENT_FAILED`, hệ thống hoàn lại tồn kho từng thành phần và lượt dùng Voucher. Tiền về muộn sau khi đơn đã đóng được đưa vào danh sách chờ hoàn tiền.
- **Khách tự hủy đơn:** đơn chờ thanh toán được hủy bất cứ lúc nào; đơn chờ xác nhận được hủy trong 30 phút từ lúc đặt; đơn VNPay đã trả tiền và đã xác nhận cũng được hủy trong 30 phút, khi đó tiền vào danh sách chờ hoàn.
- **Giao thất bại (`DELIVERY_FAILED`):** hàng còn trên đường về nên **chưa** cộng lại kho và **chưa** trả lại Voucher. Cửa hàng được giao lại tối đa 2 lần. Khi nhận lại hàng và bấm *Xác nhận đã nhận hàng hoàn*, hệ thống mới cộng kho và trả lại lượt Voucher.

### 4.2.3. Quy trình đổi trả, gửi bù và hoàn một phần
Trong 48 giờ sau khi đơn `COMPLETED`, khách gửi yêu cầu kèm lý do và ảnh, tối đa 2 yêu cầu cho mỗi đơn. Chỉ quản trị viên được xử lý: `PENDING` → `APPROVED` hoặc `REJECTED` → `REFUNDED` hoặc `REPLACED`.

| Cách giải quyết | Điều kiện | Kết quả trên hệ thống |
|---|---|---|
| **Hoàn toàn bộ** | Số tiền hoàn ≥ tiền hàng (`Subtotal - Discount`), kể cả khi cửa hàng **giữ lại phí giao** | Đơn chuyển `REFUNDED`, trả lại Voucher; phí giao giữ lại vẫn tính là khoản đã thu |
| **Hoàn một phần** | Số tiền hoàn < tiền hàng | Đơn vẫn là `COMPLETED`; doanh thu giảm đúng bằng số tiền đã hoàn |
| **Gửi bù / Đổi hàng** | Thiếu món, hàng lỗi hoặc đổi sang món khác | Tạo đơn mới giá 0đ liên kết với đơn gốc; có trừ kho và tính giá vốn, nhưng **không** tính vào số lượng đã bán và danh sách bán chạy |

---

## 4.3. Sơ đồ Use Case và đặc tả chức năng

### 4.3.1. Tổng quan sơ đồ Use Case
Sơ đồ Use Case của hệ thống GiftCraft gồm 24 chức năng, chia làm hai phân hệ tương ứng với bốn tác nhân:
- **Phân hệ Khách hàng (Guest & Customer):** Gồm nhóm Use Case tài khoản (Đăng ký OTP, Đăng nhập, Đặt lại mật khẩu, Quản lý hồ sơ), nhóm khám phá sản phẩm (Xem danh mục, Tìm kiếm & lọc, Xem chi tiết), nhóm cá nhân hóa cốt lõi (**Tự thiết kế hộp quà**, **Gợi ý quà tặng theo quy tắc**, Xem Combo), và nhóm mua sắm (Quản lý giỏ hàng, Lưu/áp Voucher, Đặt hàng, Thanh toán VNPay/COD, Theo dõi/hủy đơn, Đánh giá & Đổi trả).

![Sơ đồ Use Case phân hệ khách hàng](images/UseCase_KhachHang.png)

- **Phân hệ Quản trị (Staff & Admin):** Nhân viên xử lý đơn hàng & vận đơn, xem sản phẩm & lịch sử kho, duyệt đánh giá và nhận thông báo. Quản trị viên làm được mọi việc của nhân viên và có thêm Dashboard thống kê & xuất CSV, Quản lý sản phẩm, danh mục, nhập kho, Combo, Voucher, vận chuyển, quy tắc gợi ý, đổi trả & hoàn tiền, khách hàng (CRM), phân quyền nhân viên và Nhật ký quản trị.

![Sơ đồ Use Case phân hệ quản trị](images/UseCase_QuanTri.png)

### 4.3.2. Đặc tả các chức năng trọng tâm

| Chức năng | Tác nhân | Điều kiện tiên quyết | Luồng xử lý chính | Ngoại lệ / Ràng buộc |
|---|---|---|---|---|
| **Tự thiết kế hộp quà** | Guest / Customer | Có ít nhất 1 mẫu hộp và 1 món quà đang bán | Chọn hộp → Thêm quà → Chọn thiệp/lời chúc/gói quà → Xem trước giá → Thêm vào giỏ | Vượt sức chứa (`400`); hết tồn kho (`409`); nhập lời chúc nhưng chưa chọn thiệp (`400`); lời chúc > 100 ký tự (`400`) |
| **Gợi ý quà tặng** | Guest / Customer | Dữ liệu sản phẩm/combo có gắn tag dịp, đối tượng, sở thích | Nhập người nhận, dịp tặng, sở thích, ngân sách → Lọc cứng theo ngân sách & tồn kho → Chấm điểm theo quy tắc → Trả về Top 12 | Ngân sách ≤ 0 (`400`); không có sản phẩm khớp thì hiển thị gợi ý tăng ngân sách |
| **Đặt hàng & Thanh toán** | Customer | Đã đăng nhập, giỏ hàng có ít nhất 1 sản phẩm/hộp/combo | Gửi đơn kèm `Idempotency-Key` → Backend tự tính giá từ DB → Khóa và kiểm tra Voucher → Tính phí giao trên tiền hàng sau giảm → Trừ tồn kho nguyên tử → Lưu đơn + Snapshot → Trả kết quả COD hoặc URL VNPay | Thiếu tồn kho thì `ROLLBACK` (`409`); tổng tiền khác số khách đã thấy (`409`); sai vùng vận chuyển (`400`); gửi trùng `Idempotency-Key` trả lại đơn cũ |
| **Quản lý đơn hàng** | Admin, Staff | Đã đăng nhập quyền `admin` hoặc `staff` | Xem danh sách đơn → Chuyển trạng thái hợp lệ theo State Machine → Nhập đơn vị vận chuyển & mã vận đơn | Customer gọi API bị chặn (`403`); không cho phép chuyển nhảy cóc trạng thái hoặc xác nhận đơn VNPay chưa thanh toán; Staff không được chuyển đơn sang `REFUNDED` |
| **Xử lý đổi trả** | Admin | Có yêu cầu đang chờ của đơn `COMPLETED` | Xem lý do và ảnh → Duyệt hoặc từ chối → Chọn hoàn tiền, gửi bù hoặc đổi hàng → Hệ thống cập nhật đơn, kho, doanh thu | Số tiền hoàn vượt số đã thu (`400`); Staff gọi API bị chặn (`403`) |

---

## 4.4. Sơ đồ Activity và Sequence

### 4.4.1. Sơ đồ hoạt động (Activity Diagram)
Hệ thống mô tả 4 luồng hoạt động cốt lõi.

**1. Tự thiết kế hộp quà.** Khách chọn hộp, lặp việc thêm quà (mỗi lần đều kiểm tra sức chứa và tồn kho), chọn thiệp, lời chúc, kiểu gói rồi thêm vào giỏ. Khách chưa đăng nhập được lưu ở giỏ tạm.

![Sơ đồ hoạt động tự thiết kế hộp quà](images/Activity_ThietKeHopQua.png)

**2. Gợi ý quà tặng.** Hệ thống lọc cứng theo ngân sách và tồn kho, chấm điểm theo quy tắc, xếp hạng và trả về tối đa 12 gợi ý kèm lý do, cùng một hộp gợi ý phối sẵn 2–3 món.

![Sơ đồ hoạt động gợi ý quà tặng](images/Activity_GoiYQua.png)

**3. Đặt hàng và thanh toán.** Toàn bộ bước tính giá, khóa Voucher, trừ kho và lưu đơn nằm trong một giao dịch. Đơn VNPay được giữ 15 phút để khách có thể thanh toán lại.

![Sơ đồ hoạt động đặt hàng và thanh toán](images/Activity_DatHang_ThanhToan.png)

**4. Đổi trả, gửi bù và hoàn tiền.** Quản trị viên duyệt yêu cầu; hệ thống tách riêng hoàn toàn bộ, hoàn một phần và đơn gửi bù 0đ.

![Sơ đồ hoạt động đổi trả](images/Activity_DoiTra.png)

### 4.4.2. Biểu đồ tuần tự (Sequence Diagram) — Đặt hàng và Thanh toán VNPay

![Biểu đồ tuần tự Đặt hàng và Thanh toán VNPay](images/Sequence_Order_VNPay.png)

Luồng tuần tự đảm bảo tính nhất quán tuyệt đối giữa ReactJS, Express API, MySQL InnoDB và cổng VNPay Sandbox: mọi tính toán giá bán, phí vận chuyển và mức giảm Voucher đều diễn ra ở phía Backend bên trong giao dịch cơ sở dữ liệu; chỉ khi trừ tồn kho thành công cho toàn bộ thành phần của hộp quà/combo thì đơn hàng mới được ghi nhận (`COMMIT`).

---

## 4.5. Thiết kế cơ sở dữ liệu (ERD)

![Sơ đồ ERD cơ sở dữ liệu GiftCraft](images/ERD_GiftCraft.png)

Cơ sở dữ liệu `giftcraft_db` được thiết kế **chủ yếu theo dạng chuẩn 3NF, có phi chuẩn hóa có kiểm soát** ở một số cột, trên **MySQL 8.0 (InnoDB, `utf8mb4_unicode_ci`)**, gồm **29 bảng và 41 khóa ngoại** chia theo 6 nhóm nghiệp vụ:

| Nhóm bảng | Danh sách bảng | Vai trò chính |
|---|---|---|
| **Người dùng & Xác thực (4 bảng)** | `users`, `user_addresses`, `email_verifications`, `admin_notifications` | Lưu tài khoản và vai trò, mật khẩu băm, `token_version`, sổ địa chỉ, mã OTP và thông báo đơn mới cho quản trị. |
| **Sản phẩm, Combo & Kho (6 bảng)** | `categories`, `products`, `combos`, `combo_items`, `inventory_logs`, `recommendation_rules` | Hợp nhất 4 loại vật phẩm (`gift`, `box`, `card`, `wrap`), lưu sức chứa, giá vốn/giá bán, cấu phần combo, lịch sử kho và quy tắc gợi ý. |
| **Giỏ hàng, Voucher & Ship (5 bảng)** | `carts`, `cart_items`, `vouchers`, `user_vouchers`, `shipping_methods` | Lưu giỏ hàng bền vững trên DB, ví Voucher cá nhân, cơ chế khóa thủ công và bảng phí vận chuyển theo vùng. |
| **Đơn hàng & Snapshot (6 bảng)** | `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` | Lưu đơn hàng, khóa chống trùng `uq_orders_user_idem` và snapshot giá bán/giá vốn/thành phần tại thời điểm mua. |
| **Thanh toán & Hậu mãi (4 bảng)** | `payments`, `order_status_history`, `reviews`, `return_requests` | Lưu giao dịch VNPay/COD, nhật ký chuyển trạng thái vận đơn, đánh giá xác thực (unique theo đơn) và yêu cầu đổi trả. |
| **Vận hành & Cài đặt (4 bảng)** | `app_settings`, `uploads`, `stock_alerts`, `admin_audit_logs` | Lưu cài đặt cửa hàng, ảnh tải lên, đăng ký nhận tin có hàng lại và nhật ký thao tác quản trị. |

Việc tách riêng các bảng snapshot (`order_gift_boxes`, `order_gift_box_items`, `order_combo_items`) giải quyết triệt để hai bài toán thực tế: tránh sai lệch lịch sử lợi nhuận gộp (COGS) khi cửa hàng thay đổi giá nhập/giá bán sau này, và đảm bảo hoàn kho chính xác từng thành phần nếu đơn hàng bị hủy.

**Các điểm phi chuẩn hóa có chủ đích.** Nhóm không tuyên bố cơ sở dữ liệu đạt 3NF tuyệt đối. Ba chỗ sau được giữ lại có lý do:

| Chỗ phi chuẩn hóa | Lý do chấp nhận | Cách làm đúng chuẩn khi mở rộng |
|---|---|---|
| Các cột nhãn `recipients`, `occasions`, `hobbies` trong `products` và `combos` lưu nhiều giá trị, cách nhau bằng dấu phẩy (chưa đạt 1NF) | Dữ liệu nhỏ (60 món quà, 15 combo), nhãn chỉ do quản trị viên nhập, câu lệnh lọc và chấm điểm đơn giản hơn | Tách bảng `tags` và các bảng nối `product_tags`, `combo_tags` có khóa ngoại và chỉ mục |
| Các cột JSON (bộ ảnh sản phẩm, cấu hình hộp quà trong giỏ) | Luôn đọc và ghi trọn khối, không lọc theo nội dung bên trong | Tách bảng con khi cần truy vấn từng phần tử |
| Tên, giá bán và giá vốn được chép lại trong các bảng đơn hàng | Bắt buộc về nghiệp vụ: đơn cũ không được đổi khi cửa hàng sửa giá | Giữ nguyên, đây là bản chụp lịch sử |

---

## 4.6. Thiết kế kiến trúc hệ thống

Hệ thống áp dụng kiến trúc **Client–Server tách biệt (Decoupled SPA + Modular Monolith REST API)**:

![Sơ đồ kiến trúc hệ thống GiftCraft](images/KienTruc_HeThong.png)

- **Tầng trình bày (Frontend SPA):** Xây dựng bằng ReactJS 18 (Vite) và Tailwind CSS, giao tiếp với Backend hoàn toàn qua RESTful API (Axios) với cơ chế tự đính kèm `Authorization: Bearer <token>` và tự xử lý hết hạn phiên.
- **Tầng nghiệp vụ (Backend Modular Monolith):** Xây dựng trên Node.js và Express.js, tổ chức gọn gàng thành **15 module** (`auth`, `catalog`, `giftbox`, `recommendation`, `cart`, `voucher`, `shipping`, `order`, `review`, `returnRequest`, `crm`, `analytics`, `settings`, `upload`, `audit`) với tổng cộng **111 API endpoints** chuẩn hóa định dạng phản hồi `{ success, message, data }` và header truy vết `X-Request-Id`.
- **Tầng dữ liệu (Database Layer):** Sử dụng kết nối pool `mysql2/promise` tới MySQL 8.0, hỗ trợ giao dịch `withTransaction()` và cung cấp lớp tương thích SQLite cho môi trường kiểm thử tự động độc lập.
- **Tầng tích hợp ngoài:** Kết nối cổng thanh toán **VNPay Sandbox 2.1.0** (`HMAC-SHA512`) và dịch vụ gửi thư qua HTTPS (**Google Apps Script**, dùng khi triển khai) hoặc **Gmail SMTP** (`nodemailer`, dùng khi chạy trên máy) để gửi OTP xác thực và email cảnh báo đơn hàng mới.
- **Triển khai:** Backend phục vụ luôn giao diện đã đóng gói, chạy trong một container trên **Render**; cơ sở dữ liệu đặt ở **TiDB Cloud**, một dịch vụ tương thích MySQL, và kết nối qua TLS (xem mục 5.8.2).

### 4.6.1. Bốn tầng bên trong mỗi module

Bên trong máy chủ, mỗi module được chia thành bốn tầng. Yêu cầu đi lần lượt từ tầng trên xuống tầng dưới, mỗi tầng chỉ làm một việc:

| Tầng | Nhiệm vụ | Ví dụ khi khách đặt hàng |
| --- | --- | --- |
| **1. Route** | Khai báo đường dẫn API và quyền truy cập. | `POST /api/orders`, chỉ người đã đăng nhập được gọi. |
| **2. Controller** | Nhận yêu cầu, chuyển cho Service và trả kết quả. Không chứa quy tắc nghiệp vụ. | Lấy thông tin khách, nội dung đơn, mã chống đặt trùng; trả về mã trạng thái và đơn vừa tạo. |
| **3. Service** | Giữ quy tắc nghiệp vụ và quản lý giao dịch. | Tính lại giá, kiểm tra voucher, tính phí giao; trừ kho và tạo đơn trong cùng một giao dịch. |
| **4. Repository** | Chứa câu lệnh SQL đọc và ghi dữ liệu của module. | Chỉ trừ kho khi số lượng còn lại đủ (`stock >= số lượng mua`). |

Các module phụ thuộc nhau theo một chiều. Ví dụ, đơn hàng dùng chức năng của giỏ hàng, hộp quà, voucher và vận chuyển, còn các module này không gọi ngược lại đơn hàng. Nhờ vậy, nhóm có thể sửa hoặc kiểm thử từng phần mà ít ảnh hưởng đến phần khác.

### 4.6.2. Lý do chọn kiến trúc

Nhóm chọn một khối chia module (Modular Monolith) thay vì vi dịch vụ (microservices) vì ba lý do: nhóm chỉ có 4 người; việc trừ kho, dùng voucher và tạo đơn phải nằm trong cùng một giao dịch; và chỉ cần triển khai một máy chủ với một cơ sở dữ liệu. Khi lượng đơn tăng nhiều, ranh giới module sẵn có giúp tách dần từng phần.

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
Mỗi hộp quà có sức chứa tối đa `max_capacity` (Size S = 6, M = 10, L = 14–15, XL = 18 đơn vị) và mỗi món quà chiếm `capacity_units` đơn vị (ví dụ phụ kiện nhỏ = 1, nến thơm/sổ tay = 2, gấu bông = 3).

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
   - Khớp quy tắc tăng cường động do Admin cấu hình trong bảng `recommendation_rules`: `+boost_score` (mặc định `+20 điểm`). Quy tắc chỉ được cộng khi lựa chọn của khách khớp **mọi** nhãn đã điền trong quy tắc và sản phẩm cũng mang các nhãn đó.
   - Giá sản phẩm nằm trong vùng tối ưu `0.45 × budget_max <= price <= budget_max`: `+15 điểm` (giúp ưu tiên quà tương xứng ngân sách).
3. **Bước 3 — Xếp hạng và giải thích:** Sắp xếp giảm dần theo điểm số (nếu bằng điểm thì ưu tiên giá thấp hơn), trả về tối đa **12 gợi ý hàng đầu** kèm danh sách lý do phù hợp (`match_reasons`) và một hộp gợi ý phối sẵn 2–3 món vừa ngân sách.
