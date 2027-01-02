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
│   ├── products_master_data.json # Dữ liệu sản phẩm chuẩn đồng bộ từ Google Sheet products_master (60 SP thật)
│   ├── sync_products_master.js  # Script đồng bộ idempotent (không trùng lặp SKU) từ Google Sheet vào MySQL
│   └── seed.js                  # Nạp danh mục, 60 SP thật + 20 hộp/phụ kiện gói quà, 15 combo, voucher & đơn mẫu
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
npm run sync:products   # Đồng bộ lại 60 SP thật từ Google Sheet products_master (an toàn, không trùng SKU)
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

### Giới hạn của gói miễn phí
- **Render Free:** 512 MB RAM, 750 giờ mỗi tháng. Web ngủ sau 15 phút không ai dùng, mở lại mất khoảng một phút ([tài liệu Render](https://render.com/docs/free)).
- **TiDB Cloud Starter:** 5 GiB dữ liệu và 50 triệu đơn vị yêu cầu (RU) mỗi tháng. Hết hạn mức thì cơ sở dữ liệu từ chối kết nối mới cho tới tháng sau ([tài liệu TiDB](https://docs.pingcap.com/tidbcloud/select-cluster-tier/)).
- **Google Apps Script:** tài khoản Gmail thường gửi được khoảng 100 người nhận mỗi ngày.

### Bước 1. Tạo cơ sở dữ liệu TiDB
1. Đăng ký TiDB Cloud → **Create Resource** → **Starter**.
2. Chọn nhà cung cấp **AWS**, vùng **Singapore**, *spending limit* để **0**. Vùng phải trùng với `region: singapore` trong `render.yaml`, nếu khác thì web sẽ chậm.
3. Mở cơ sở dữ liệu vừa tạo → **Connect** → **Generate Password**. Lưu lại `HOST`, `USERNAME` (dạng `xxxxxxxx.root`) và mật khẩu, vì mật khẩu chỉ hiện một lần.

Không cần tự tạo bảng: web tự tạo database `giftcraft_db` và 29 bảng ở lần chạy đầu.

### Bước 2. Tạo đường gửi email (bắt buộc để khách đăng ký được)
Render miễn phí chặn đường gửi thư thông thường của Gmail (cổng 25, 465, 587), nên web gửi qua Google Apps Script.
1. Đăng nhập Gmail của shop, mở [script.google.com](https://script.google.com/) → **New project**, xóa mã có sẵn rồi dán:
   ```js
   function doPost(e) {
     const reply = (o) => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
     try {
       const d = JSON.parse(e.postData.contents);
       const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
       if (!secret || d.secret !== secret) return reply({ ok: false, error: 'Sai GAS_MAIL_SECRET' });
       if (d.ping) return reply({ ok: true });
       MailApp.sendEmail({ to: d.to, subject: d.subject, body: d.text || '', htmlBody: d.html, name: d.name || 'GiftCraft' });
       return reply({ ok: true });
     } catch (err) {
       return reply({ ok: false, error: String(err) });
     }
   }
   ```
2. **Project Settings → Script Properties**: thêm thuộc tính tên `SECRET`, giá trị là một chuỗi ngẫu nhiên dài.
3. **Deploy → New deployment → Web app**: *Execute as* chọn **Me**, *Who has access* chọn **Anyone**, rồi cấp quyền gửi thư.
4. Lưu lại địa chỉ Web app kết thúc bằng `/exec` và chuỗi `SECRET`.

*Cách thay thế:* dùng [Brevo](https://www.brevo.com/) bằng cách thêm `BREVO_API_KEY` và `BREVO_SENDER_EMAIL` trong Render rồi bỏ trống các ô `GAS_...`. Tài khoản Brevo mới có thể phải chờ duyệt.

### Bước 3. Tạo web trên Render
1. Đưa mã mới nhất lên nhánh `main` của GitHub.
2. Render → **New → Blueprint** → chọn repo này. *Blueprint Name*: `giftcraft`, *Branch*: `main`, *Blueprint Path*: để trống.
3. Màn hình phải ghi **Create web service giftcraft**. Nếu còn ghi `giftcraft-api` thì Render đang đọc bản cũ: kiểm tra lại GitHub rồi tải lại trang.
4. Điền 7 ô:

   | Ô | Giá trị |
   |---|---|
   | `ADMIN_INITIAL_PASSWORD` | Mật khẩu admin tự đặt, từ 8 ký tự, khác `Admin@123` |
   | `DB_HOST` | `HOST` của TiDB |
   | `DB_USER` | `USERNAME` của TiDB, giữ cả phần đầu: `xxxxxxxx.root` |
   | `DB_PASSWORD` | Mật khẩu TiDB |
   | `GAS_MAIL_URL` | Địa chỉ kết thúc bằng `/exec` ở Bước 2 |
   | `GAS_MAIL_SECRET` | Chuỗi `SECRET` ở Bước 2 |
   | `GAS_SENDER_EMAIL` | Gmail của shop |

5. Bấm **Deploy Blueprint**, chờ trạng thái **Live**. Lần đầu lâu hơn vì web tự tạo 29 bảng, 60 sản phẩm thật + 20 bao bì, 15 combo, 10 voucher, 300 đơn mẫu và tài khoản `admin@giftcraft.vn`.

- **Không đưa mật khẩu, khóa hay địa chỉ `/exec` lên GitHub.** Chỉ điền trong Render.
- Các biến còn lại đã có trong `render.yaml`; `JWT_SECRET` do Render tự tạo; web tự lấy địa chỉ `onrender.com` nên không cần `FRONTEND_URL`. Chỉ thêm `FRONTEND_URL` khi dùng tên miền riêng.
- `ALLOW_DEMO_VNPAY=true` là thanh toán **giả lập** để demo: khách đăng nhập có thể tự đánh dấu đơn của mình là đã trả tiền. Phải đổi thành `false` trước khi bán thật.
- `SEED_ON_BOOT=true` chỉ nạp dữ liệu khi cơ sở dữ liệu còn trống, khởi động lại không nạp trùng.
- Đổi `ADMIN_INITIAL_PASSWORD` về sau **không** đổi mật khẩu admin; hãy đổi trong trang tài khoản.

### Bước 4. Kiểm tra sau khi lên web
1. Mở `https://<ten>.onrender.com/api/health`, phải thấy `"success":true` và `"db_status":"up"`.
2. Mở trang chủ, vào một trang con rồi bấm F5, không được báo lỗi.
3. Đăng nhập admin → **Kiểm tra gửi thư** → gửi một thư thử.
4. Đăng ký một tài khoản mới bằng mã OTP; đặt 1 đơn COD và 1 đơn VNPay giả lập; xem đơn trong trang Quản trị.

### Bước 5. Giữ web luôn thức bằng UptimeRobot
Làm sau khi web đã **Live**:
1. Đăng ký [UptimeRobot](https://uptimerobot.com/) (miễn phí) → **New monitor**.
2. *Monitor type*: **HTTP(s)**; *URL*: `https://<ten>.onrender.com/api/health`; *Interval*: **10 phút**.
3. Lưu lại. Trạng thái **Up** là được. Nếu web hoặc cơ sở dữ liệu hỏng, UptimeRobot sẽ báo qua email.

- Web chạy liên tục hết tối đa 744 giờ trong tháng 31 ngày, vừa đủ 750 giờ miễn phí. Vì vậy **chỉ chạy một web miễn phí** trong tài khoản Render này.
- Nếu web vẫn lỡ ngủ, giao diện chờ tối đa 60 giây và hiện thông báo máy chủ đang khởi động.
- Trước giờ bảo vệ nên tự mở web một lần cho chắc.

### Lỗi thường gặp
| Hiện tượng | Nguyên nhân và cách sửa |
|---|---|
| Trang chủ báo không tìm thấy, chỉ `/api` chạy | GitHub còn bản cũ, chưa có Dockerfile mới |
| Log báo `Access denied` hoặc thiếu tiền tố người dùng | `DB_USER` thiếu phần `xxxxxxxx.` phía trước `root`, hoặc sai mật khẩu |
| Log báo `ENOTFOUND` hoặc `ETIMEDOUT` | Sai `DB_HOST`, hoặc `DB_PORT` không phải `4000` |
| Log báo `phải đặt ADMIN_INITIAL_PASSWORD` | Ô mật khẩu admin để trống, ngắn hơn 8 ký tự, hoặc là `Admin@123` |
| Đăng nhập, đặt hàng báo `Origin không được phép` | `FRONTEND_URL` khác địa chỉ đang mở: xóa biến này hoặc điền lại cho đúng |
| Lần deploy đầu bị ngắt giữa chừng, web thiếu sản phẩm | Trong TiDB mở **SQL Editor**, chạy `DROP DATABASE giftcraft_db;` rồi deploy lại. **Chỉ làm khi web chưa có dữ liệu thật** |
| Khách không nhận được mã đăng ký | Sai `GAS_MAIL_URL` hoặc `GAS_MAIL_SECRET`, chưa chọn **Anyone** ở Bước 2, hoặc thư nằm trong mục Thư rác |

### Khác biệt giữa TiDB và MySQL 8.0
Mã được viết và kiểm thử trên MySQL 8.0. TiDB dùng chung giao thức và phần lớn cú pháp, nhưng [mặc định tắt ràng buộc CHECK](https://docs.pingcap.com/tidb/stable/constraints/). Vì vậy các điều kiện như tồn kho không âm do câu lệnh trừ kho và Backend bảo đảm, không dựa vào CHECK.

## 6. Khóa nhánh `main` để chỉ chủ repo được gộp mã

Render tự deploy mỗi khi nhánh `main` thay đổi, nên khóa `main` cũng là bảo vệ web đang chạy. Làm **sau khi** đã đưa bản mới nhất lên. Chỉ tài khoản **chủ repo** mới thấy mục **Settings**.

### Cách 1. Bỏ quyền của người khác (gọn nhất)
1. Mở repo → **Settings → Collaborators**.
2. Bấm **Remove** ở từng người không còn cần sửa mã.

Repo cá nhân trên GitHub không có quyền "chỉ xem" cho cộng tác viên: đã mời là được ghi. Repo công khai thì người khác vẫn xem và tải được, nhưng không đẩy hay gộp mã được.

### Cách 2. Giữ cộng tác viên nhưng khóa `main`
1. Mở repo → **Settings → Rules → Rulesets → New ruleset → New branch ruleset**.
2. *Ruleset Name*: `Khoa main`. *Enforcement status*: **Active**.
3. *Bypass list* → **Add bypass** → chọn **Repository admin**. Không thêm vai trò nào khác. Ở repo cá nhân, chỉ chủ repo có vai trò này.
4. *Target branches* → **Add target** → **Include default branch**.
5. Ở phần *Rules*, tích **Restrict updates**, **Restrict deletions** và **Block force pushes**.
6. Bấm **Create**.

Sau đó thành viên khác vẫn tạo nhánh riêng và mở Pull Request được, nhưng chỉ chủ repo gộp được vào `main`.

### Kiểm tra đã khóa chưa
Nhờ một thành viên thử đẩy thẳng lên `main` hoặc bấm **Merge** một Pull Request. Nếu GitHub từ chối là đã khóa đúng. Đừng tự thử bằng tài khoản chủ repo, vì tài khoản này luôn được phép.

### Khóa cả tài khoản chủ repo
Hai cách trên không có tác dụng nếu người khác dùng chung tài khoản chủ repo.
1. Đổi mật khẩu GitHub và bật xác thực hai lớp ở **Settings → Password and authentication**.
2. Đăng xuất các máy lạ ở **Settings → Sessions**; xóa khóa cũ ở **Developer settings → Personal access tokens** và **SSH and GPG keys**.
3. Trên Render và TiDB Cloud, chỉ để những người thật sự cần có quyền vào.
