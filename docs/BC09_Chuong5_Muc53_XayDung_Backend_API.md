# CHƯƠNG 5: XÂY DỰNG WEBSITE GIFTCRAFT

## 5.1. Công nghệ và công cụ sử dụng

Hệ thống GiftCraft được xây dựng bằng bộ công nghệ JavaScript toàn phần (Full-stack JavaScript) hiện đại, gọn nhẹ và dễ triển khai:

| Thành phần | Công nghệ / Thư viện | Mục đích sử dụng |
|---|---|---|
| **Frontend** | ReactJS 18, Vite 6, React Router DOM v6 | Xây dựng ứng dụng trang đơn (SPA), tối ưu tốc độ tải bằng `React.lazy` code-splitting. |
| **Giao diện & Biểu đồ** | Tailwind CSS 3, Lucide Icons, Chart.js (`react-chartjs-2`) | Thiết kế giao diện Responsive chuẩn thương mại điện tử và vẽ biểu đồ thống kê Admin. |
| **Giao tiếp HTTP** | Axios | Gọi RESTful API, tự đính kèm JWT token và hiển thị thông báo khi server đang khởi động lại. |
| **Backend** | Node.js (>= 20), Express.js 4 | Xây dựng RESTful API theo kiến trúc Modular Monolith (15 module nghiệp vụ, mỗi module 4 tầng Route → Controller → Service → Repository, 111 API). |
| **Cơ sở dữ liệu** | MySQL 8.0 (`mysql2`); TiDB Cloud khi chạy trên mạng; SQLite (chế độ test/dev) | Lưu trữ 29 bảng (chủ yếu theo 3NF, phi chuẩn hóa có kiểm soát), hỗ trợ Transaction InnoDB chống bán vượt tồn kho. |
| **Bảo mật & Tiện ích** | `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit`, `nodemailer`, `crypto` | Băm mật khẩu, xác thực JWT, gửi email OTP qua Brevo, Google Apps Script hoặc Gmail, ký chữ ký VNPay `HMAC-SHA512`. |
| **Kiểm thử & Công cụ** | Node Test Runner (`node:test`), Faker.js, Postman, Git/GitHub, Docker | Viết 89 kiểm thử tự động cho API, sinh dữ liệu mô phỏng, quản lý mã nguồn và CI/CD. |

---

## 5.2. Nguồn dữ liệu và phương pháp thu thập dữ liệu

Dữ liệu trên website GiftCraft được phân tách minh bạch thành **dữ liệu sản phẩm do nhóm tổng hợp** và **dữ liệu vận hành mô phỏng** phục vụ kiểm thử, trình diễn:
- **Dữ liệu sản phẩm (đồng bộ từ Google Sheets `products_master`):** Gồm **60 sản phẩm quà tặng** (`SP001`–`SP060`) phân bổ đều cho 6 danh mục cốt lõi (*Gấu bông*, *Nến thơm*, *Hoa khô*, *Sổ tay & Bút*, *Móc khóa*, *Ly, cốc*) kèm đầy đủ thông số (mã SKU, tên, mô tả, giá bán, kích thước, chất liệu, màu sắc, trọng lượng, đơn vị sức chứa, bộ thẻ gợi ý và ảnh sản phẩm lưu cục bộ). Giá vốn là số tạm tính bằng 55% giá bán vì chưa có báo giá của nhà cung cấp; ảnh sản phẩm mang tính minh họa. Script `database/sync_products_master.js` cho phép đồng bộ lặp lại an toàn theo mã SKU mà không gây trùng lặp dữ liệu.
- **Dữ liệu bao bì và Combo tự thiết kế:** Bổ sung **20 sản phẩm bao bì** gồm 10 mẫu hộp quà (Size S, M, L, XL), 5 mẫu thiệp chúc mừng và 5 kiểu gói quà/ruy băng, cùng **15 Combo quà tặng phối sẵn** (`CB01`–`CB15`) tiết kiệm 10% so với mua lẻ và **10 mã Voucher** phủ đủ các kịch bản (công khai, nhập tay, giảm theo %, giảm cố định, hết hạn, hết lượt).
- **Dữ liệu mô phỏng (có gắn cờ `is_simulated`):** Script `database/seed.js` và `database/sample_orders.js` sinh tự động **100 khách hàng giả lập** (cộng 2 tài khoản demo Khách hàng/Admin), **300 đơn hàng mô phỏng** trong 30 ngày gần nhất, gồm hộp tự thiết kế, hộp có sẵn và quà lẻ, có giá trị khớp chính xác giá sản phẩm và **80 đánh giá sản phẩm** từ các đơn đã hoàn tất. Việc mô phỏng này giúp kiểm chứng trực quan biểu đồ doanh thu, lợi nhuận gộp và cảnh báo tồn kho trên trang quản trị.

---

## 5.3. Xây dựng chức năng khách hàng

Phân hệ khách hàng được xây dựng đầy đủ từ khâu đăng ký tài khoản đến hậu mãi sau mua:
- **Xác thực email bằng mã OTP khi đăng ký & quản lý tài khoản (`ProfileAuthPages.jsx`, module `auth`):** Người dùng đăng ký mới bắt buộc nhập số điện thoại hợp lệ và xác thực mã OTP 6 chữ số gửi về email (chặn bỏ qua bước OTP, giới hạn gửi lại sau 60 giây và khóa sau 5 lần nhập sai). Sau khi đăng nhập, khách hàng có thể chỉnh sửa thông tin cá nhân, sổ địa chỉ và đổi mật khẩu (tự động vô hiệu hóa mọi JWT cũ).
- **Trang chủ, danh mục & tìm kiếm lọc đa tiêu chí (`HomePage.jsx`, `ProductsPage.jsx`, `ProductDetailPage.jsx`, module `catalog`):** Hiển thị sản phẩm nổi bật, danh mục trực quan, tìm kiếm theo từ khóa và kết hợp nhiều bộ lọc (danh mục, khoảng giá, dịp tặng, đối tượng nhận, sắp xếp theo giá/mới nhất) có phân trang. Trang chi tiết hiển thị đầy đủ thông số sản phẩm, đơn vị sức chứa, tồn kho hiện tại và danh sách đánh giá xác thực.
- **Giỏ hàng đồng bộ DB, Ví Voucher & Theo dõi đơn hàng (`CartCheckoutPage.jsx`, `OrdersPage.jsx`, module `cart`, `voucher`):** Giỏ hàng hỗ trợ đồng thời 3 loại mặt hàng (sản phẩm lẻ, hộp tự thiết kế, combo) và luôn cập nhật giá mới nhất từ máy chủ. Khách hàng có thể lưu Voucher vào ví cá nhân, hệ thống tự xếp hạng mã giảm giá có lợi nhất; khi đặt hàng khách nhập số nhà, tên đường và chọn địa giới 2 cấp (phường/xã, tỉnh/thành phố theo 34 tỉnh, thành phố từ 01/07/2025), chọn lịch giao từ hiện tại trở đi. Miễn phí giao hàng được xét trên tiền hàng sau khi trừ Voucher. Trang đơn hàng cho phép theo dõi mốc thời gian trạng thái, tự hủy đơn (đơn chờ thanh toán: bất cứ lúc nào; đơn chờ xác nhận hoặc đơn VNPay đã trả tiền: trong 30 phút), gửi đánh giá xác thực khi hoàn tất và yêu cầu hoàn tiền, gửi bù hoặc đổi hàng trong 48 giờ.

---

## 5.4. Xây dựng chức năng thiết kế hộp quà cá nhân hóa

Tính năng lõi **Gift Box Builder** (`GiftBoxBuilderPage.jsx`, `GiftBoxVisualPreview.jsx`, module `giftbox`) mang lại trải nghiệm tự tay phối hộp quà trực quan:
- **Giao diện tương tác 4 bước:** (1) Chọn mẫu hộp quà theo kích thước và sức chứa (S `6`, M `10`, L `14–15`, XL `18` đơn vị); (2) Chọn các món quà bỏ vào hộp với bộ lọc theo danh mục; (3) Chọn mẫu thiệp chúc mừng và nhập lời chúc cá nhân hóa (tối đa 100 ký tự, có đếm ký tự trực tiếp); (4) Chọn kiểu giấy lụa/ruy băng gói quà.
- **Mô phỏng trực quan & thanh sức chứa thời gian thực:** Khung xem trước hiển thị hình ảnh mẫu hộp, các món quà đã chọn, thanh tiến độ sức chứa (`used/max`) và tự động khóa nút thêm khi món quà vượt quá sức chứa còn lại hoặc đã hết hàng.
- **Đồng bộ định giá phía Backend (`validateAndPriceGiftBox`):** Mọi cấu hình hộp quà đều được API `POST /api/giftbox/preview` và `POST /api/orders` kiểm tra lại độc lập: gộp các món trùng `product_id` để kiểm tra tồn kho, xác nhận đã chọn thiệp trả phí nếu có lời chúc, làm sạch thẻ HTML nhưng giữ nguyên ký tự cảm xúc như `<3`, và tính tổng giá hộp trực tiếp từ giá DB (`P_box + Σ (P_gift[i] × q[i]) + P_card + P_wrap`). Nếu khách thiết kế hộp trước khi đăng nhập, hộp được lưu trong giỏ tạm trên trình duyệt và gộp vào giỏ của tài khoản sau khi đăng nhập thành công.

---

## 5.5. Xây dựng chức năng gợi ý quà tặng

Chức năng **Gift Recommendation** (`RecommendationPage.jsx`, module `recommendation`) hỗ trợ khách hàng chọn quà nhanh khi chưa biết mua gì:
- **Biểu mẫu chọn tiêu chí trực quan:** Khách hàng chọn nhanh đối tượng nhận (*Người yêu*, *Bạn bè*, *Mẹ*, *Đồng nghiệp*...), dịp tặng (*Sinh nhật*, *Valentine*, *8/3*, *Kỷ niệm*, *Giáng sinh*, *Tốt nghiệp*...), phong cách/sở thích và nhập khoảng ngân sách mong muốn.
- **Xử lý lọc và chấm điểm minh bạch (`POST /api/recommendations/suggest`):** Backend lọc bỏ toàn bộ sản phẩm hết hàng hoặc Combo có dù chỉ một thành phần hết hàng/ngừng bán, sau đó áp dụng bảng trọng số cộng điểm (`+10` nền, `+30` đối tượng, `+30` dịp tặng, `+25` sở thích, `+boost_score` từ quy tắc Admin khi lựa chọn của khách khớp mọi nhãn của quy tắc, và `+15` khi giá tối ưu từ 45%–100% ngân sách tối đa).
- **Hiển thị kết quả kèm lý do đề xuất:** Trả về tối đa 12 sản phẩm/combo có điểm cao nhất kèm tỷ lệ phù hợp và các nhãn lý do cụ thể (ví dụ: *Phù hợp tặng Người yêu*, *Hợp dịp Sinh nhật*), cho phép bấm xem chi tiết hoặc thêm thẳng vào giỏ hàng. Nếu ngân sách quá thấp không có sản phẩm phù hợp, hệ thống hiển thị thông báo hướng dẫn người dùng điều chỉnh tiêu chí.

---

## 5.6. Xây dựng chức năng quản trị và thống kê

Khu vực quản trị (`AdminDashboardPage.jsx`, module `analytics`, `crm` và các tuyến `/admin/*`) cung cấp 11 màn hình quản lý cho chủ cửa hàng (Admin). Nhân viên (Staff) chỉ thấy 3 màn hình Đơn hàng, Sản phẩm & Kho, Đánh giá, không sửa sản phẩm, không nhập thêm hàng, không xem được giá vốn, doanh thu, CRM và không được hoàn tiền:
- **Dashboard KPI và Biểu đồ Chart.js:** Hiển thị các chỉ số quan trọng gồm *Doanh thu thực nhận*, *Lợi nhuận gộp thực tế*, *Tổng số đơn hàng*, *Tổng tiền hoàn trả* và *Cảnh báo tồn kho thấp* (ngưỡng đặt riêng cho từng sản phẩm, mặc định 5). Hệ thống sử dụng các truy vấn tổng hợp độc lập trên các bảng snapshot (`order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combo_items`) để tính chính xác giá vốn hàng bán (COGS) gồm cả vỏ hộp, thiệp và gói quà mà không bị lỗi nhân Descartes khi `JOIN` nhiều bảng con.
- **Quản lý vận hành toàn diện:** Cho phép thêm/sửa/ẩn/nhập kho sản phẩm kèm ghi nhật ký `inventory_logs`; tạo và bật/tắt Combo; xử lý trạng thái đơn hàng theo State Machine kèm gắn mã vận đơn và nhận chuông thông báo đơn mới (`admin_notifications`); quản lý Voucher (kèm khóa thủ công); điều chỉnh quy tắc gợi ý (`recommendation_rules`) và bảng phí vận chuyển; duyệt/phản hồi đánh giá, khóa/mở khóa tài khoản khách hàng (CRM), cấp quyền nhân viên và xem nhật ký quản trị (`admin_audit_logs`).
- **Đổi trả và đối soát doanh thu:** Hoàn từ mức tiền hàng trở lên được tính là hoàn toàn bộ (đơn chuyển `REFUNDED`, trả lại Voucher) kể cả khi cửa hàng giữ phí giao; phí giao giữ lại vẫn nằm trong khoản đã thu. Hoàn ít hơn là hoàn một phần: đơn vẫn `COMPLETED` và doanh thu giảm đúng số tiền hoàn. Đơn gửi bù 0đ có trừ kho, có giá vốn nhưng không tính vào số lượng đã bán, danh sách bán chạy và số đơn theo ngày.
- **Xuất báo cáo CSV an toàn:** Cung cấp chức năng tải danh sách đơn hàng dạng CSV đã xử lý trung hòa các ký tự đầu dòng (`=`, `+`, `-`, `@`) nhằm phòng chống lỗ hổng *CSV Formula Injection* khi mở bằng Excel.

---

## 5.7. Tích hợp thanh toán điện tử

Hệ thống hỗ trợ song song hai phương thức thanh toán **COD (Thanh toán khi nhận hàng)** và **VNPay Sandbox 2.1.0** (`vnpay.js`, `payment.service.js`, `VnpaySandboxPage.jsx`, `PaymentResultPage.jsx`):
- **Đặt hàng nguyên tử (Atomic Transaction):** Khi tạo đơn hàng (`POST /api/orders`), toàn bộ quá trình kiểm tra giá DB, kiểm tra Voucher (`FOR UPDATE`), lưu đơn hàng/snapshot và trừ tồn kho cho từng SKU (sản phẩm lẻ, vỏ hộp, thiệp, gói quà, quà bên trong và thành phần combo) chạy trong một giao dịch MySQL duy nhất. Câu lệnh `UPDATE products SET stock = stock - ? WHERE id = ? AND is_active = 1 AND stock >= ?` kết hợp khóa dòng InnoDB đảm bảo không bao giờ âm kho khi nhiều khách đặt cùng lúc.
- **Tạo chữ ký & chuyển hướng VNPay:** Tham số thanh toán được chuẩn hóa địa chỉ IPv4, bỏ dấu tiếng Việt ở `vnp_OrderInfo`, định dạng thời gian theo múi giờ **GMT+7** (`vnp_ExpireDate = +15 phút`), nhân `100` cho `vnp_Amount` và ký bằng thuật toán **`HMAC-SHA512`**.
- **Xác thực Callback, Idempotency và Tự động hoàn kho:** Tại hai endpoint `/api/payments/vnpay/return` và `/api/payments/vnpay/ipn`, Backend xác thực chữ ký bằng `crypto.timingSafeEqual`, đối chiếu khớp tuyệt đối `vnp_Amount`, đảm bảo xử lý lặp (Idempotency) không ghi đè dữ liệu và chặn hồi sinh đơn đã hủy. Nếu một lần thanh toán thất bại hoặc khách bấm hủy, đơn vẫn được giữ để khách thanh toán lại hoặc đổi sang COD. Khi quá hạn **15 phút** mà chưa trả tiền, hệ thống tự động chuyển `PAYMENT_FAILED`, hoàn trả toàn bộ tồn kho thành phần (có cờ `stock_restored` chống hoàn lặp) và khôi phục lượt Voucher cho khách. Với đơn giao thất bại, kho và Voucher chỉ được trả lại khi cửa hàng xác nhận đã nhận hàng hoàn.

---

## 5.8. Bảo mật và triển khai website

### 5.8.1. Các lớp bảo mật đã áp dụng
- **Xác thực và phân quyền:** Mật khẩu băm `bcryptjs`; JWT kèm kiểm tra `token_version` thu hồi ngay khi đăng xuất/đổi mật khẩu; tạm khóa tài khoản chống Brute-force; middleware `requireRole(...)` phân quyền riêng cho `customer`, `staff` và `admin`, chặn truy cập trái quyền (`HTTP 403`); chuyển đơn sang `REFUNDED` chỉ dành cho `admin`.
- **Bảo vệ API và dữ liệu:** Áp dụng `helmet`, chính sách `CORS_ORIGINS` chặt chẽ trên môi trường production, giới hạn tần suất gọi API bằng `express-rate-limit` (toàn hệ thống, luồng đăng nhập/OTP và luồng đặt hàng), kiểm soát khóa chống đặt trùng `Idempotency-Key`, bỏ qua mọi giá gửi từ Client (*Backend-only Pricing*), lọc bỏ thẻ HTML/script chống XSS và ẩn hoàn toàn giá vốn `cost_price` trên mọi API công khai.
- **Kiểm chứng tự động:** Toàn bộ hệ thống được bao phủ bởi **89 kiểm thử tự động** (`backend/tests/api.test.js`, đạt **89/89**) kết hợp script kiểm tra sẵn sàng triển khai (`scripts/verify_prod_readiness.js`) và cấu hình CI tự động trên GitHub Actions (`.github/workflows/ci.yml`).

### 5.8.2. Mô hình triển khai thực tế
Website chạy trên hai dịch vụ miễn phí, cùng đặt ở vùng Singapore. Hướng dẫn từng bước ở mục 5 của `README.md`:

| Thành phần | Nền tảng | Vai trò |
|---|---|---|
| Web `giftcraft` | Render, chạy `Dockerfile` ở thư mục gốc của mã nguồn | Express phục vụ cả `/api` lẫn giao diện React đã đóng gói (`SERVE_FRONTEND=true`) trên cùng một tên miền HTTPS |
| Cơ sở dữ liệu `giftcraft_db` | TiDB Cloud Starter (tương thích MySQL) | Lưu 29 bảng, chỉ nhận kết nối mã hóa TLS |

- **Lý do chọn:** giao diện và API chung tên miền nên không phải cấu hình gọi chéo miền; chi phí bằng 0; dữ liệu nằm riêng nên không mất khi máy chủ web khởi động lại.
- **Cấu hình:** toàn bộ biến môi trường được khai báo trong `render.yaml`; mật khẩu và khóa chỉ nhập trên Render, không đưa lên GitHub. Mỗi lần nhánh `main` thay đổi, Render tự triển khai bản mới.
- **Nạp dữ liệu:** lần chạy đầu tự tạo bảng và dữ liệu mẫu; các lần sau nhận ra dữ liệu đã có và bỏ qua.
- **Theo dõi:** Render kiểm tra `/api/health` (có kiểm tra kết nối cơ sở dữ liệu) trước khi đưa bản mới vào chạy. UptimeRobot gọi cùng địa chỉ này mỗi 10 phút để web không ngủ và báo khi có sự cố.
- **Gửi thư:** Render miễn phí chặn cổng SMTP nên thư OTP gửi qua HTTPS bằng Google Apps Script.
- **Giới hạn của gói miễn phí:** máy chủ web có 512 MB bộ nhớ và 750 giờ mỗi tháng; cơ sở dữ liệu có 5 GiB và 50 triệu đơn vị yêu cầu mỗi tháng.
- **Khác biệt với môi trường phát triển:** nhóm viết và kiểm thử trên MySQL 8.0. TiDB mặc định tắt ràng buộc CHECK, nên điều kiện như tồn kho không âm do câu lệnh trừ kho và Backend bảo đảm.

---

## 5.9. Thực nghiệm và đánh giá hiệu quả nghiệp vụ

> Phần này là **kế hoạch và biểu mẫu**. Nhóm đã có một đợt dùng thử nhỏ với 5 người (mục 6.3 của báo cáo); đợt 7 ngày với 15 – 30 người mô tả ở đây thì chưa thực hiện. Các ô trống chỉ được điền bằng số liệu đo thật sau đợt thử nghiệm.

### 5.9.1. Kịch bản thực nghiệm
- **Thời gian:** 7 ngày liên tục trên bản triển khai ở Render. Từ ngày ……/……/…… đến ngày ……/……/……
- **Người tham gia:** 15–30 người không thuộc nhóm phát triển, có cả người dùng điện thoại và người dùng máy tính. Mỗi người được báo trước đây là website đồ án, thanh toán là giả lập và không có hàng giao thật.
- **Nhiệm vụ của mỗi người:**
  1. Đăng ký tài khoản và nhập mã OTP.
  2. Tự thiết kế một hộp quà có ít nhất 2 món và lời chúc, thêm vào giỏ.
  3. Dùng Gợi ý quà cho một người thân thật, xem 12 gợi ý đầu và chấm điểm.
  4. Đặt một đơn COD hoặc VNPay giả lập.
  5. Trả lời phiếu khảo sát ngắn.
- **Cách ghi nhận:** một thành viên quan sát trực tiếp hoặc qua chia sẻ màn hình, bấm giờ và ghi vào phiếu; cuối đợt đối chiếu với dữ liệu đơn hàng. Đơn thật của đợt thử có `is_simulated = 0`, tách được khỏi 300 đơn mẫu.

### 5.9.2. Chỉ số đánh giá

| Chỉ số | Cách tính | Nguồn số liệu |
|---|---|---|
| Tỷ lệ hoàn tất thiết kế hộp | Số người thêm được hộp vào giỏ ÷ số người bắt đầu thiết kế × 100% | Phiếu quan sát |
| Thời gian đặt đơn trung bình | Trung bình thời gian từ lúc mở giỏ hàng đến khi thấy trang đặt hàng thành công (ghi thêm trung vị) | Bấm giờ |
| Tỷ lệ hài lòng với Top gợi ý | Số người chấm 4 hoặc 5 (thang 1–5) ÷ số người chấm × 100% | Phiếu khảo sát |
| Tỷ lệ lỗi | Số nhiệm vụ không hoàn thành do lỗi website ÷ tổng số nhiệm vụ đã thực hiện × 100% | Phiếu quan sát, log máy chủ |

Câu lệnh đối chiếu số đơn trong đợt thử:

```sql
SELECT DATE(created_at) AS ngay, COUNT(*) AS so_don, SUM(status = 'COMPLETED') AS hoan_tat
FROM orders
WHERE is_simulated = 0 AND created_at BETWEEN '<ngày bắt đầu>' AND '<ngày kết thúc>'
GROUP BY DATE(created_at);
```

### 5.9.3. Kết quả (chưa thực hiện, điền sau đợt thử)

| Chỉ số | Mức mong đợi của nhóm | Số mẫu (n) | Kết quả đo được | Nhận xét |
|---|---|---:|---:|---|
| Tỷ lệ hoàn tất thiết kế hộp | ≥ 80% | | | |
| Thời gian đặt đơn trung bình | ≤ 3 phút | | | |
| Tỷ lệ hài lòng với Top gợi ý | ≥ 70% | | | |
| Tỷ lệ lỗi | ≤ 5% | | | |

Mức mong đợi do nhóm tự đặt trước khi thử để so sánh, không phải chuẩn của ngành. Với 15–30 người, kết quả chỉ mang tính tham khảo, chưa đại diện cho toàn bộ khách hàng.

---

## 5.10. Hạn chế và hướng phát triển

| Hạn chế hiện tại | Ảnh hưởng | Hướng phát triển |
|---|---|---|
| Chưa kết nối đơn vị vận chuyển thật (GHN, GHTK) | Phí giao tính theo bảng cố định; mã vận đơn và trạng thái do nhân viên nhập tay | Gọi API tính phí, tạo vận đơn và nhận trạng thái tự động (webhook) |
| Chưa gửi Zalo ZNS hoặc SMS | Khách chỉ nhận thông báo qua email và trên website, dễ bỏ lỡ | Thêm kênh ZNS/SMS cho mã OTP và các mốc giao hàng |
| Giá vốn là một giá hiện hành cho mỗi sản phẩm, được chụp lại lúc bán; chưa tính bình quân gia quyền theo từng lô nhập | Lợi nhuận gộp lệch khi các lô nhập khác giá | Lưu phiếu nhập theo lô và tính giá vốn bình quân gia quyền hoặc FIFO |
| Ảnh tải lên được lưu trong cơ sở dữ liệu để chạy được với chi phí 0đ | Cơ sở dữ liệu phình nhanh, không hợp khi có nhiều ảnh | Chuyển sang Object Storage (S3, R2…) kèm CDN khi thương mại hóa |

Ngoài ra, thanh toán đang ở chế độ VNPay giả lập, chưa có hợp đồng với VNPay, và chưa có số liệu vận hành thật cho đến khi hoàn thành đợt thử ở mục 5.9.
