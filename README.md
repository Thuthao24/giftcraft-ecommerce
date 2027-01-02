# GiftCraft – Website Thương Mại Điện Tử Quà Tặng Cá Nhân Hóa

Hệ thống thương mại điện tử B2C cho phép khách hàng tự thiết kế hộp quà cá nhân hóa (**Gift Box Builder**), nhận gợi ý quà tặng theo quy tắc (**Gift Recommendation – Không AI**), thanh toán qua **VNPay Sandbox / COD**, theo dõi hành trình vận chuyển và quản trị toàn diện (`UC01`–`UC20`, `UC22`–`UC25`).

## 1. Công nghệ sử dụng (Tuân thủ T01)
- **Frontend:** JavaScript (ES6+), ReactJS 18 (Vite), Tailwind CSS, Axios, Chart.js (`react-chartjs-2`), Lucide Icons.
- **Backend:** JavaScript (ES6+), Node.js, Express, `mysql2`, `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit`.
- **Database:** MySQL 8.0 khi phát triển, TiDB Cloud (tương thích MySQL) khi chạy trên mạng ([database/schema.sql](database/schema.sql), 29 bảng, 41 khóa ngoại; chủ yếu theo 3NF, phi chuẩn hóa có kiểm soát ở nhãn gợi ý và bản chụp giá/thành phần đơn).
- **Thanh toán:** VNPay Sandbox (xác thực chữ ký `HMAC-SHA512` + đối chiếu `vnp_Amount` + Idempotency + chống hồi sinh đơn đã hủy + tự hoàn kho).

## 2. Cấu trúc thư mục
```text
giftcraft-ecommerce/
├── database/
│   ├── schema.sql               # DDL MySQL 8.0 đầy đủ 29 bảng, FK, CHECK, Index
│   ├── products_master_data.json # Dữ liệu sản phẩm chuẩn đồng bộ từ Google Sheet products_master (60 món quà)
│   ├── sync_products_master.js  # Script đồng bộ idempotent (không trùng lặp SKU) từ Google Sheet vào MySQL
│   ├── sample_orders.js         # Tạo 300 đơn mẫu và giữ ngày của chúng trong 30 ngày gần nhất mỗi khi web khởi động
│   └── seed.js                  # Nạp danh mục, 60 món quà + 20 hộp/phụ kiện gói quà, 15 combo, voucher & đơn mẫu
├── backend/
│   ├── docker-compose.yml       # Khởi chạy nhanh MySQL 8.0 bằng Docker
│   ├── .env.example             # Mẫu biến môi trường (không hard-code secret)
│   ├── src/                     # Modular Monolith: 15 module, mỗi module gồm Route → Controller → Service → Repository
│   └── tests/api.test.js        # Bộ 89 kiểm tra tự động (API, Đồng bộ Sheet, Bảo mật, VNPay, Concurrency)
├── frontend/               # ReactJS + Tailwind CSS (Storefront + Admin Dashboard)
├── Dockerfile              # Đóng gói Backend + giao diện thành một container (Render dùng file này)
└── render.yaml             # Cấu hình deploy trên Render (web + biến môi trường)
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
npm run sync:products   # Đồng bộ lại 60 món quà từ Google Sheet products_master (an toàn, không trùng SKU)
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
- Hai tài khoản này chỉ dùng khi chạy trên máy cá nhân. Trên web thật, mật khẩu admin là giá trị `ADMIN_INITIAL_PASSWORD` bạn tự đặt.
- Muốn đăng nhập admin và nhận thư báo đơn mới bằng email thật: thêm biến `ADMIN_EMAIL` trong Render rồi deploy lại. Mật khẩu giữ nguyên. Không dùng email đã đăng ký làm khách hàng.
- Link Facebook và Instagram của shop đặt trong [frontend/src/config/storeContact.js](frontend/src/config/storeContact.js); để trống thì web tự ẩn nút.

## 4. Chạy bộ Kiểm thử tự động
```bash
npm --prefix backend test
npm --prefix frontend run build
npm run check:prod
```

## 5. Triển khai trên Render + TiDB Cloud (0đ, không cần thẻ cho cơ sở dữ liệu)

| Thành phần | Chạy ở đâu | Việc |
|---|---|---|
| Web (giao diện + API) | [Render](https://render.com/), gói Free, theo [render.yaml](render.yaml) và [Dockerfile](Dockerfile) | Một container: Backend phục vụ luôn giao diện React và `/api` trên cùng địa chỉ `https://<ten>.onrender.com` |
| Cơ sở dữ liệu | [TiDB Cloud](https://tidbcloud.com/) Starter, gói miễn phí | Tương thích MySQL, chứa 29 bảng |
| Gửi email | Google Apps Script bằng Gmail của shop | Mã OTP đăng ký, quên mật khẩu, báo đơn |
| Giữ web thức | [UptimeRobot](https://uptimerobot.com/), gói miễn phí | Gọi `/api/health` mỗi 10 phút |

