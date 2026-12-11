# GiftCraft – Website Thương Mại Điện Tử Quà Tặng Cá Nhân Hóa

Hệ thống thương mại điện tử B2C cho phép khách hàng tự thiết kế hộp quà cá nhân hóa (**Gift Box Builder**), nhận gợi ý quà tặng theo quy tắc (**Gift Recommendation – Không AI**), thanh toán qua **VNPay Sandbox / COD**, theo dõi hành trình vận chuyển và quản trị toàn diện (`UC01`–`UC20`, `UC22`–`UC25`).

## 1. Công nghệ sử dụng (Tuân thủ T01)
- **Frontend:** JavaScript (ES6+), ReactJS 18 (Vite), Tailwind CSS, Axios, Chart.js (`react-chartjs-2`), Lucide Icons.
- **Backend:** JavaScript (ES6+), Node.js, Express, `mysql2`, `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit`.
- **Database:** MySQL 8.0 ([database/schema.sql](database/schema.sql), 22 bảng chuẩn hóa 3NF kèm snapshot giá vốn & thành phần combo).
- **Thanh toán:** VNPay Sandbox (xác thực chữ ký `HMAC-SHA512` + đối chiếu `vnp_Amount` + Idempotency + chống hồi sinh đơn đã hủy + tự hoàn kho).

## 2. Cấu trúc thư mục
```text
giftcraft-ecommerce/
├── database/
│   ├── schema.sql               # DDL MySQL 8.0 đầy đủ 22 bảng, FK, CHECK, Index
│   ├── products_master_data.json # Dữ liệu sản phẩm chuẩn đồng bộ từ Google Sheet products_master (40 SP thật)
│   ├── sync_products_master.js  # Script đồng bộ idempotent (không trùng lặp SKU) từ Google Sheet vào MySQL
│   └── seed.js                  # Nạp danh mục, 40 SP thật + 20 hộp/phụ kiện gói quà, 15 combo, voucher & đơn mẫu
├── backend/
│   ├── docker-compose.yml       # Khởi chạy nhanh MySQL 8.0 bằng Docker
│   ├── .env.example             # Mẫu biến môi trường (không hard-code secret)
│   ├── src/                     # Kiến trúc Modular Monolith (12 module nghiệp vụ)
│   └── tests/api.test.js        # Bộ 19 test suites tự động (API, Đồng bộ Sheet, Bảo mật, VNPay, Concurrency)
├── frontend/               # ReactJS + Tailwind CSS (Storefront + Admin Dashboard)
└── docs/                   # Tài liệu khảo sát, BRS/SRS, Kiến trúc, Kiểm toán Giai đoạn A/B & Triển khai
```

## 3. Hướng dẫn cài đặt & chạy cục bộ

### Bước 1: Khởi tạo Database MySQL
- **Cách A (Docker):**
  ```bash
  cd backend
  docker compose up -d
  ```
- **Cách B (MySQL cài sẵn trên máy):** Import file `database/schema.sql` vào MySQL Workbench hoặc CLI.

### Bước 2: Cấu hình & chạy Backend
```bash
cd backend
cp .env.example .env    # Cập nhật DB_PASSWORD, JWT_SECRET, VNP_TMN_CODE, VNP_HASH_SECRET
npm install
npm run seed            # Khởi tạo CSDL từ dữ liệu products_master + hộp quà, combo, voucher
npm run sync:products   # Đồng bộ lại 40 SP thật từ Google Sheet products_master (an toàn, không trùng SKU)
npm run dev             # Chạy tại http://localhost:5000
```
*(Chế độ chạy nhanh không cần bật MySQL daemon: đặt `DB_CLIENT=sqlite` và `SQLITE_PATH=./giftcraft_dev.sqlite` trong `.env`.)*

### Bước 3: Chạy Frontend
```bash
cd frontend
npm install
npm run dev             # Chạy tại http://localhost:5173
```

### Bước 4: Tài khoản Demo
- **Admin:** `admin@giftcraft.vn` / `Admin@123`
- **Khách hàng:** `khachhang@giftcraft.vn` / `Customer@123`

## 4. Chạy bộ Kiểm thử tự động
```bash
npm --prefix backend test
npm --prefix frontend run build
npm run check:prod
```

## 5. Triển khai Website Tên Miền Miễn Phí (Vercel + Render + Aiven MySQL)

Hệ thống hỗ trợ mô hình tách riêng 100% miễn phí cho đồ án thực nghiệm:
- **Database:** [Aiven MySQL Free Cloud](https://aiven.io/) (`DB_NAME=defaultdb`, `DB_SSL=true`, `DB_SSL_REJECT_UNAUTHORIZED=false`).
- **Backend API:** [Render Free Web Service](https://render.com/) dùng sẵn file [render.yaml](render.yaml) (`SERVE_FRONTEND=false`, `ALLOW_DEMO_VNPAY=true`, `SEED_ON_BOOT=false`).
- **Frontend SPA:** [Vercel Hobby](https://vercel.com/) với tên miền miễn phí `https://<ten-du-an>.vercel.app`.

### Quy trình lên website chuẩn
1. **Nạp dữ liệu Aiven MySQL lần đầu (chạy từ máy hoặc Render Shell đúng 1 lần):**
   - Điền thông số Aiven vào `.env` tạm (`NODE_ENV=production`, `DB_CLIENT=mysql`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=defaultdb`, `DB_SSL=true`, `DB_SSL_REJECT_UNAUTHORIZED=false`, `ADMIN_INITIAL_PASSWORD=<mat-khau-admin-rieng>`).
   - Chạy `npm run seed` để tạo 24 bảng, 40 sản phẩm thật + 20 bao bì + 15 combo + 10 voucher + 300 đơn mẫu và tài khoản `admin@giftcraft.vn`.
2. **Deploy Backend lên Render (`render.yaml`):**
   - Kết nối repo GitHub `Thuthao24/giftcraft-ecommerce` trên Render → chọn Blueprint (`render.yaml`).
   - Điền các biến còn lại: `FRONTEND_URL`, `CORS_ORIGINS` (URL Vercel), thông số DB Aiven, `SMTP_USER` và Gmail App Password `SMTP_PASS`.
3. **Deploy Frontend lên Vercel:**
   - Import repo GitHub trên Vercel, đặt **Root Directory** là `frontend`.
   - Thêm biến môi trường: `VITE_API_URL=https://<domain-render-cua-ban>/api`.
   - Vercel tự đọc [frontend/vercel.json](frontend/vercel.json) để định tuyến SPA (không lỗi 404 khi F5) và cấp tên miền miễn phí `.vercel.app`.
4. **Giảm ngủ đông (Cold Start) trên Render Free:**
   - Tạo 1 monitor miễn phí trên [UptimeRobot](https://uptimerobot.com/) gọi `GET https://<domain-render-cua-ban>/api/health` mỗi 10 phút. Frontend cũng đã tích hợp `timeout: 60s` và thông báo chờ tự động khi máy chủ vừa thức dậy.
