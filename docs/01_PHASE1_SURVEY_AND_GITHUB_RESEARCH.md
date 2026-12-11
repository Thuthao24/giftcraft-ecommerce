# GIAI ĐOẠN 1 – BÁO CÁO KHẢO SÁT TÀI LIỆU & NGHIÊN CỨU MÃ NGUỒN MỞ GITHUB

## 1. Tổng hợp tài liệu đầu vào đã kiểm chứng thực tế

| Thứ tự ưu tiên | Tài liệu | Nguồn / ID thực tế | Trạng thái | Nội dung cốt lõi đã trích xuất |
| :---: | :--- | :--- | :---: | :--- |
| **1** | **T01 – Phạm vi & Công nghệ (TG01)** | Google Doc `1kgUT6pxb0m0ynv2AzUatJvjLlli4mQPWK2RlAGtsOzM` (Drive `01_NghienCuu_DuLieu`) | Đã đọc toàn văn | **Tính năng lõi:** (1) Gift Box Builder (tự chọn hộp + món + thiệp); (2) Gift Recommendation (gợi ý theo quy tắc, không AI). **Công nghệ bắt buộc:** Frontend: JavaScript + ReactJS + Tailwind CSS; Backend: JavaScript + Node.js + Express; Database: MySQL. |
| **2** | **T12 – Danh sách chức năng** | Google Sheet `1i-n-ve59AAyf8RvSjBg_h7mxSDMil4sFaVCNwoTo3Lw` (Drive `02_ThietKe_HeThong`) | Đã đọc toàn văn | 24 chức năng chi tiết (mã `UC01`–`UC20`, `UC22`–`UC25`), chia 5 nhóm: A. Tài khoản, B. Sản phẩm & Đánh giá, C. Cá nhân hóa quà tặng, D. Mua hàng, E. Quản trị. |
| **3** | **Bảng tiến độ 25 ngày** | Google Sheet `1bXuahKmZWSD4V7tK_3ZL7skLY6TxYHy9wMZdxkSKSS0` | Đã đọc toàn bộ 5 tab | Lịch trình 25 ngày (5 giai đoạn tuần tự), 4 thành viên (Phan Thị Thúy Trinh – A, Ngô Thụy Thanh Trúc – B, Lê Thị Hồng Thảo – C, Lê Thị Thu Thảo – D), bộ 80 sản phẩm + dữ liệu giả lập, 25 test case lõi. |
| **4** | **GitHub Repository** | `https://github.com/Thuthao24/giftcraft-ecommerce` | Private repo (chỉ có `.gitignore`) | Chưa có mã nguồn nền tảng. |
| **5** | **Mẫu Báo cáo Cuối Kì** | `d:\TMDT\Báo cáo Cuối Kì.docx` | Đã đọc cấu trúc | Mẫu ĐH SPKT TP.HCM Khoa CNTT gồm Bảng đánh giá 4 thành viên, Phần 1 Lời mở đầu (4 mục), Phần 2 Nội dung, Phần 3 Kết luận, Tài liệu tham khảo. |

## 2. Mâu thuẫn / Điểm cần lưu ý giữa các tài liệu & Phương án xử lý

| STT | Điểm chưa đồng nhất | Phân tích ảnh hưởng | Phương án xử lý chuẩn |
| :---: | :--- | :--- | :--- |
| 1 | `T12` đánh số nhảy qua `UC21` (có 24 dòng nhưng mã cao nhất là `UC25`). | Nếu tự ý đánh lại số sẽ lệch với bảng `T12` nhóm đang dùng. | Giữ nguyên mã `UC01`–`UC20`, `UC22`–`UC25` trong toàn bộ tài liệu và ma trận truy vết (Traceability Matrix). |
| 2 | `UC07` cho phép *Khách vãng lai* thiết kế hộp quà, nhưng `UC10` (Giỏ hàng) chỉ liệt kê tác nhân *Khách hàng*. | Khách vãng lai thiết kế xong hộp quà không thể thêm vào giỏ nếu bị chặn ngay ở `UC10`. | Cho phép *Khách vãng lai* lưu giỏ tạm trên trình duyệt (`localStorage`) và tự động đồng bộ lên Database khi đăng nhập; chỉ bắt buộc đăng nhập từ `UC12` (Đặt hàng) và `UC11` (Voucher). |
| 3 | `T01` yêu cầu **MySQL**, nhưng máy dev có `MySQL` cài tại `C:\Program Files\MySQL` và `Docker Desktop`. | Cần đảm bảo chạy được MySQL chuẩn 100% ở dev/prod đồng thời chạy được bộ kiểm thử tự động độc lập. | Dùng `mysql2/promise` + `database/schema.sql` (MySQL 8.0) làm engine chính thức; bổ sung adapter `node:sqlite` riêng cho chế độ `DB_CLIENT=sqlite` khi chạy automated CI tests trong môi trường không bật MySQL daemon. |

## 3. Báo cáo nghiên cứu mã nguồn mở GitHub

| Repository | Công nghệ | Chức năng có thể tham khảo | Điểm phù hợp | Giấy phép | Quyết định |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `spurtcommerce/spurtcommerce` | TypeScript, Node.js, Express, TypeORM, MySQL | Cấu trúc API Express + MySQL, module sản phẩm, đơn hàng, admin | Cao về stack Express + MySQL, nhưng cồng kềnh (multi-vendor) | MIT | **Tham khảo cấu trúc DB & API** |
| `medusajs/medusa` | TypeScript, Node.js (Express), PostgreSQL | Kiến trúc Modules & Workflows, tách Store/Admin API, quản lý transaction | Trung bình – Cao về kiến trúc, nhưng mặc định PostgreSQL | MIT *(Enterprise RBAC riêng)* | **Tham khảo kiến trúc phân tầng** |
| `evershopcommerce/evershop` | TypeScript, Node.js, React, PostgreSQL | Modular Monolith, giao diện storefront React | Trung bình (PostgreSQL) | GPL-3.0 *(copyleft)* | **Loại bỏ tái sử dụng code** |
| `vendure-ecommerce/vendure` | TypeScript, NestJS, GraphQL, TypeORM | Vòng đời đơn hàng (State Machine), quản lý tồn kho | Thấp – Trung bình (NestJS + GraphQL) | GPLv3 / Commercial | **Loại bỏ** |
| `saleor/saleor` | Python, Django, PostgreSQL, GraphQL | Quy trình checkout & webhook thanh toán | Thấp (khác stack JS/Node/MySQL) | BSD-3-Clause | **Loại bỏ** |

**Quyết định kiến trúc:** Xây dựng mới theo mô hình **Modular Monolith** (JavaScript ES6+, ReactJS + Tailwind CSS, Node.js + Express, MySQL) để tuân thủ tuyệt đối `T01`, đảm bảo không vi phạm giấy phép mã nguồn mở và đáp ứng trọn vẹn 2 nghiệp vụ đặc thù (*Gift Box Builder* trừ tồn kho từng thành phần + *Gift Recommendation* rule-based).
