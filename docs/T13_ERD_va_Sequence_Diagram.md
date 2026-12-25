# T13 — Thiết Kế Cơ Sở Dữ Liệu (ERD 24 Bảng) & Sequence Diagram

**Dự án:** GiftCraft — Website Thương mại điện tử Quà tặng Cá nhân hóa  
**Phụ trách:** Lê Thị Hồng Thảo (Vai trò C — Backend/DB)  
**Đối chiếu mã nguồn:** `database/schema.sql` (MySQL 8.0, InnoDB, `utf8mb4_unicode_ci`, chuẩn hóa 3NF)

---

## 1. Tổng quan 24 bảng trong `database/schema.sql`

| Nhóm nghiệp vụ | Danh sách bảng | Số lượng |
|---|---|---:|
| **Người dùng & Xác thực** | `users`, `email_verifications`, `admin_notifications` | 3 |
| **Danh mục, Sản phẩm & Combo** | `categories`, `products`, `combos`, `combo_items`, `inventory_logs`, `recommendation_rules` | 6 |
| **Giỏ hàng, Voucher & Vận chuyển** | `carts`, `cart_items`, `vouchers`, `user_vouchers`, `shipping_methods` | 5 |
| **Đơn hàng & Snapshot Hộp quà/Combo** | `orders`, `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` | 6 |
| **Thanh toán, Vận đơn & Hậu mãi** | `payments`, `order_status_history`, `reviews`, `return_requests` | 4 |
| **Tổng cộng** | | **24 bảng** |

---

## 2. Sơ đồ ERD (Entity-Relationship Diagram)

*(Có thể dán trực tiếp mã Mermaid dưới đây vào https://mermaid.live hoặc Draw.io → Arrange → Insert → Advanced → Mermaid để xuất ảnh PNG sắc nét chèn vào Báo cáo.)*

```mermaid
erDiagram
    users ||--o| carts : "has"
    users ||--o{ orders : "places"
    users ||--o{ user_vouchers : "claims"
    users ||--o{ reviews : "writes"
    users ||--o{ return_requests : "submits"
    users ||--o{ inventory_logs : "acts_on"
    users ||--o{ order_status_history : "changes"

    categories ||--o{ products : "contains"
    products ||--o{ combo_items : "in_combo"
    combos ||--o{ combo_items : "has_components"
    products ||--o{ inventory_logs : "tracked_by"

    carts ||--o{ cart_items : "contains"
    products ||--o{ cart_items : "referenced_by"
    combos ||--o{ cart_items : "referenced_by"

    vouchers ||--o{ user_vouchers : "saved_in"
    vouchers ||--o{ orders : "applied_to"
    shipping_methods ||--o{ orders : "used_by"

    orders ||--o{ order_items : "has_single_items"
    orders ||--o{ order_gift_boxes : "has_custom_boxes"
    order_gift_boxes ||--o{ order_gift_box_items : "contains_gifts"
    orders ||--o{ order_combos : "has_combos"
    order_combos ||--o{ order_combo_items : "snapshots"

    orders ||--o{ payments : "paid_by"
    orders ||--o{ order_status_history : "logs_status"
    orders ||--o{ reviews : "verified_by"
    orders ||--o{ return_requests : "has_returns"
    orders ||--o{ admin_notifications : "triggers"

    products ||--o{ order_items : "ordered_as"
    products ||--o{ order_gift_boxes : "box_card_wrap"
    products ||--o{ order_gift_box_items : "gift_in_box"
    combos ||--o{ order_combos : "ordered_as"
    products ||--o{ order_combo_items : "combo_component"
    products ||--o{ reviews : "reviewed"

    users {
        int id PK
        varchar full_name
        varchar email UK
        varchar password_hash
        enum role
        tinyint email_verified
        tinyint is_locked
        int token_version
    }

    categories {
        int id PK
        varchar slug UK
        varchar name
    }

    products {
        int id PK
        varchar sku UK
        int category_id FK
        enum item_type
        decimal cost_price
        decimal price
        int stock
        int capacity_units
        int max_capacity
        tinyint is_active
    }

    combos {
        int id PK
        varchar code UK
        varchar name
        decimal price
        tinyint is_active
    }

    orders {
        int id PK
        varchar order_code UK
        int user_id FK
        varchar idempotency_key
        varchar status
        enum payment_method
        enum payment_status
        int voucher_id FK
        int shipping_method_id FK
        decimal subtotal
        decimal discount_amount
        decimal shipping_fee
        decimal total_amount
        tinyint stock_restored
    }

    order_gift_boxes {
        int id PK
        int order_id FK
        int box_product_id FK
        int card_product_id FK
        int wrap_product_id FK
        varchar card_message
        decimal total_box_price
    }

    payments {
        int id PK
        int order_id FK
        varchar txn_ref UK
        varchar provider
        decimal amount
        enum status
        varchar response_code
    }

    vouchers {
        int id PK
        varchar code UK
        enum distribution_type
        enum discount_type
        decimal discount_value
        int usage_limit
        int used_count
        tinyint is_active
    }
```

### Điểm nổi bật về thiết kế dữ liệu
- **Snapshot bất biến (Immutable Snapshots):** Các bảng `order_items`, `order_gift_boxes`, `order_gift_box_items`, `order_combos`, `order_combo_items` lưu cứng `unit_price` và `unit_cost_price` tại thời điểm đặt hàng để báo cáo doanh thu/lợi nhuận gộp không bao giờ bị sai lệch khi Admin đổi giá bán hoặc cấu phần combo về sau.
- **Chống đặt trùng (Idempotency):** `UNIQUE KEY uq_orders_user_idem (user_id, idempotency_key)` trên bảng `orders`.
- **Chống bán vượt tồn kho:** Ràng buộc `CHECK (stock >= 0)` kết hợp câu lệnh nguyên tử `UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`.
- **Thu hồi JWT tức thì:** Cột `users.token_version` tăng mỗi khi đăng xuất hoặc đổi mật khẩu.

---

## 3. Sequence Diagram — Đặt hàng (Atomic Transaction) & Thanh toán VNPay Sandbox

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Khách hàng (ReactJS)
    participant API as Backend API (Express)
    participant DB as MySQL 8.0 (InnoDB)
    participant VNPay as Cổng VNPay Sandbox

    Customer->>API: POST /api/orders (Bearer JWT, Idempotency-Key, items/boxes/combos, voucher, shipping)
    API->>DB: BEGIN TRANSACTION
    API->>DB: Kiểm tra Idempotency-Key (uq_orders_user_idem)
    API->>DB: Truy vấn giá & sức chứa thật từ bảng products / combos (bỏ qua giá client)
    API->>DB: Kiểm tra & khóa Voucher (FOR UPDATE), tính phí ship theo vùng
    loop Với từng SKU (SP lẻ, Hộp, Thiệp, Gói, Quà trong hộp, Thành phần Combo)
        API->>DB: UPDATE products SET stock = stock - qty WHERE id = ? AND stock >= qty
        alt Không đủ tồn kho (affectedRows = 0)
            DB-->>API: ROLLBACK
            API-->>Customer: HTTP 409 Conflict (Hết hàng / không đủ tồn kho)
        end
        API->>DB: INSERT inventory_logs (-qty)
    end
    API->>DB: INSERT orders + order_items / order_gift_boxes / order_combos (Snapshot giá vốn & bán)
    API->>DB: INSERT order_status_history + admin_notifications + xóa cart_items
    alt Thanh toán COD
        API->>DB: COMMIT
        API-->>Customer: HTTP 201 Created (order_code, status = PENDING_CONFIRMATION)
    else Thanh toán VNPay
        API->>DB: INSERT payments (status = PENDING, txn_ref)
        API->>DB: COMMIT
        API->>API: Ký URL thanh toán bằng HMAC-SHA512 (GMT+7, vnp_ExpireDate = +15 phút)
        API-->>Customer: HTTP 201 Created + payment_url
        Customer->>VNPay: Chuyển hướng sang cổng thanh toán VNPay
        VNPay-->>Customer: Redirect về /payment-result kèm query params + vnp_SecureHash
        Customer->>API: GET /api/payments/vnpay/return (hoặc VNPay gọi /vnpay/ipn)
        API->>API: Xác thực HMAC-SHA512 (timingSafeEqual) & đối chiếu vnp_Amount
        API->>DB: BEGIN TRANSACTION + SELECT orders FOR UPDATE
        alt Chữ ký hợp lệ & vnp_ResponseCode = "00" & đơn chưa hủy
            API->>DB: UPDATE payments = SUCCESS, orders (payment_status = PAID, status = CONFIRMED)
            API->>DB: COMMIT
            API-->>Customer: HTTP 200 (Thanh toán thành công)
        else Thanh toán thất bại / Hủy / Quá hạn 15 phút
            API->>DB: UPDATE payments = FAILED, orders = PAYMENT_FAILED
            API->>DB: Hoàn tồn kho toàn bộ thành phần (stock_restored = 1) + hoàn lượt Voucher
            API->>DB: COMMIT
            API-->>Customer: HTTP 200 (Thanh toán thất bại — đã hoàn kho)
        end
    end
```
