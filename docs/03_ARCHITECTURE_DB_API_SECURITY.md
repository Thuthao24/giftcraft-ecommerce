# GIAI ĐOẠN 3 – KIẾN TRÚC PHẦN MỀM, CSDL, API & BẢO MẬT

## 1. Kiến trúc tổng thể (Modular Monolith – Layered Architecture)

```text
[ReactJS + Tailwind CSS SPA (Vite)]
          │  HTTPS / REST JSON + JWT Bearer Token
          ▼
[Express API Layer] (Helmet, CORS, Rate Limiter, Input Validator, Auth/RBAC)
          │
          ▼
[Domain Modules: Controller -> Service -> Repository]
  ├── auth            (UC01, UC02, UC03)
  ├── catalog         (UC04, UC05, UC17)
  ├── giftbox         (UC07, UC08, UC16)
  ├── recommendation  (UC09, UC23)
  ├── cart            (UC10)
  ├── voucher         (UC11, UC19)
  ├── shipping        (UC22)
  ├── order           (UC12, UC13, UC14, UC18)
  ├── review          (UC06)
  ├── returnRequest   (UC14, UC25)
  ├── crm             (UC20)
  └── analytics       (UC15, UC24)
          │
          ▼
[MySQL 8.0 Database] (ACID Transactions, Foreign Keys, Indexes, Audit Logs)
          │
          └── External Integration: VNPay Sandbox (HMAC-SHA512)
```

## 2. Thiết kế Cơ sở dữ liệu (16 bảng chuẩn hóa 3NF – `database/schema.sql`)

| STT | Tên bảng | Mục đích & Ràng buộc chính |
| :---: | :--- | :--- |
| 1 | `users` | Tài khoản (`email UNIQUE`, `password_hash` bcrypt, `role` ENUM `customer`/`admin`, `is_locked`, `phone`, `default_address`) |
| 2 | `categories` | 8 danh mục quà tặng (`slug UNIQUE`, `name`, `description`) |
| 3 | `products` | Sản phẩm thật & phụ kiện (`sku UNIQUE`, `category_id FK`, `price >= 0`, `cost_price`, `stock >= 0`, `capacity_units`, `item_type`: `gift`/`box`/`card`/`wrap`, `max_capacity`, `recipients`, `occasions`, `hobbies`, `is_active`) |
| 4 | `combos` & `combo_items` | 15 combo dựng sẵn liên kết các sản phẩm thành phần (`combo_id FK`, `product_id FK`, `quantity`) |
| 5 | `vouchers` | Mã giảm giá (`code UNIQUE`, `discount_type`, `discount_value`, `max_discount`, `min_order_value`, `usage_limit`, `used_count`, `per_user_limit`, `start_at`, `end_at`, `is_active`) |
| 6 | `shipping_methods` | Biểu phí giao hàng (`code UNIQUE`, `name`, `zone`, `fee`, `free_shipping_threshold`, `estimated_days`, `is_active`) |
| 7 | `carts` & `cart_items` | Giỏ hàng người dùng lưu cả SP lẻ (`item_kind = 'product'`) và hộp quà tự thiết kế (`item_kind = 'custom_box'`, kèm JSON cấu hình hộp) |
| 8 | `orders` | Đơn hàng (`order_code UNIQUE`, `user_id FK`, `idempotency_key`, `status`, `payment_method`, `payment_status`, `subtotal`, `discount_amount`, `shipping_fee`, `total_amount`, `recipient_name`, `recipient_phone`, `shipping_address`, `hide_price`, `delivery_date`, `carrier_name`, `tracking_code`, `stock_restored`) |
| 9 | `order_items` | Chi tiết sản phẩm lẻ trong đơn (snapshot `product_name`, `unit_price`, `quantity`) |
| 10 | `order_gift_boxes` & `order_gift_box_items` | Hộp quà tự thiết kế trong đơn (`box_product_id`, `box_name`, `box_price`, `card_product_id`, `card_fee`, `card_message VARCHAR(100)`, `wrap_product_id`, `wrap_fee`, `total_box_price`) và danh sách món thành phần bên trong để trừ/hoàn kho chính xác |
| 11 | `payments` | Lịch sử giao dịch thanh toán (`order_id FK`, `txn_ref UNIQUE`, `provider`, `amount`, `status`, `raw_response`) |
| 12 | `order_status_history` | Timeline hành trình đơn hàng (`order_id FK`, `status`, `location_note`, `changed_by`, `created_at`) |
| 13 | `reviews` | Đánh giá SP đã mua (`user_id`, `order_id`, `product_id`, `rating 1..5`, `comment`, `status`, `admin_reply`, `UNIQUE(user_id, order_id, product_id)`) |
| 14 | `return_requests` | Yêu cầu khiếu nại/đổi trả/hoàn tiền (`order_id FK`, `user_id FK`, `reason`, `evidence_url`, `status`, `refund_amount`, `admin_note`, `restocked`) |
| 15 | `recommendation_rules` | Cấu hình mùa lễ/ưu tiên gợi ý của Admin (`name`, `occasion_tag`, `recipient_tag`, `hobby_tag`, `boost_score`, `is_active`) |
| 16 | `inventory_logs` | Nhật ký biến động tồn kho (`product_id FK`, `change_qty`, `reason`, `ref_order_id`, `actor_id`, `created_at`) |

## 3. Đặc tả API RESTful chính

- **Auth (`UC01`–`UC03`):** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `PUT /api/auth/profile`, `PUT /api/auth/password`
- **Catalog (`UC04`, `UC05`, `UC17`):** `GET /api/categories`, `GET /api/products`, `GET /api/products/:id`, `POST/PUT/DELETE /api/admin/products`, `POST /api/admin/products/:id/restock`
- **Gift Box (`UC07`, `UC08`, `UC16`):** `GET /api/giftbox/options` (boxes, cards, wraps, gifts, combos), `POST /api/giftbox/preview` (kiểm tra sức chứa, tồn kho & tính giá live), `POST/PUT/DELETE /api/admin/combos`
- **Recommendation (`UC09`, `UC23`):** `POST /api/recommendations/suggest`, `GET/POST/PUT/DELETE /api/admin/recommendation-rules`
- **Cart (`UC10`):** `GET /api/cart`, `POST /api/cart/items`, `PUT /api/cart/items/:id`, `DELETE /api/cart/items/:id`, `DELETE /api/cart`
- **Voucher (`UC11`, `UC19`):** `POST /api/vouchers/validate`, `GET/POST/PUT/DELETE /api/admin/vouchers`
- **Shipping (`UC22`):** `GET /api/shipping/methods`, `POST /api/shipping/calculate`, `GET/POST/PUT/DELETE /api/admin/shipping-methods`
- **Orders & VNPay (`UC12`, `UC13`, `UC14`, `UC18`):** `POST /api/orders`, `GET /api/orders/my`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET /api/payments/vnpay/return`, `GET /api/payments/vnpay/ipn`, `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status`
- **Reviews (`UC06`):** `GET /api/products/:id/reviews`, `POST /api/reviews`, `GET /api/admin/reviews`, `PATCH /api/admin/reviews/:id`, `DELETE /api/admin/reviews/:id`
- **Returns/Complaints (`UC14`, `UC25`):** `POST /api/returns`, `GET /api/returns/my`, `GET /api/admin/returns`, `PATCH /api/admin/returns/:id`
- **CRM & Analytics (`UC15`, `UC20`, `UC24`):** `GET /api/admin/crm/customers`, `GET /api/admin/analytics/dashboard`, `GET /api/admin/analytics/low-stock`, `GET /api/admin/analytics/export-csv`

## 4. Thiết kế Bảo mật (Security by Design – OWASP Top 10)
1. **Password Hashing:** `bcryptjs` (cost factor 10), tuyệt đối không lưu plain-text và không trả `password_hash` trong API.
2. **Authentication & RBAC:** JWT ký bằng `JWT_SECRET` từ `.env`, middleware `requireAuth` & `requireRole('admin')` kiểm tra trên mọi route nhạy cảm; kiểm tra `order.user_id === req.user.id` chống **IDOR**.
3. **SQL Injection Prevention:** 100% truy vấn sử dụng **Parameterized Queries (`?`)**, tuyệt đối không nối chuỗi SQL từ input người dùng.
4. **Price Tampering & Mass Assignment Protection:** Whitelist trường đầu vào ở tầng Controller/Validator; mọi tính toán tiền thực hiện ở Backend Service.
5. **Security Headers & Rate Limiting:** `helmet`, CORS giới hạn origin, rate-limiter trên route đăng nhập và đặt hàng.
6. **Safe Error Handling:** Không trả stack trace nội bộ ra response production; ghi structured log có ngữ cảnh.
