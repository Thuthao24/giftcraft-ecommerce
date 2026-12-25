# T14 — API Contract (76 Endpoints) & Pseudocode Thuật Toán Lõi

**Dự án:** GiftCraft — Website Thương mại điện tử Quà tặng Cá nhân hóa  
**Phụ trách:** Lê Thị Hồng Thảo (Vai trò C — Backend/DB)  
**Base URL Local:** `http://localhost:5000/api`  
**File Postman import trực tiếp:** `docs/T14_GiftCraft.postman_collection.json`

---

## 1. Quy ước chung API Contract
- **Content-Type:** `application/json; charset=utf-8`
- **Xác thực:** Header `Authorization: Bearer <JWT_TOKEN>` (hiệu lực 7 ngày, kiểm tra `token_version` trong DB).
- **Tracing:** Mọi response đều trả header `X-Request-Id`.
- **Format chuẩn thành công:**
  ```json
  { "success": true, "message": "...", "data": {} }
  ```
- **Format chuẩn lỗi:**
  ```json
  { "success": false, "message": "Thông báo lỗi tiếng Việt rõ ràng", "request_id": "..." }
  ```
- **Mã trạng thái chính:** `200 OK`, `201 Created`, `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`, `429 Too Many Requests`, `500/503`.

---

## 2. Danh sách đầy đủ API Endpoints (12 Modules — 76 Endpoints)

### 2.1. Health & Auth (`/api/health`, `/api/auth`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/health` | Public | Deep healthcheck (kiểm tra kết nối DB & latency). |
| `GET` | `/api/auth/email-config-status` | Public | Kiểm tra trạng thái cấu hình Gmail SMTP. |
| `POST` | `/api/auth/register/request-otp` | Public | Bước 1 đăng ký: gửi mã OTP 6 số về Gmail (cooldown 60s). |
| `POST` | `/api/auth/register/resend-otp` | Public | Gửi lại mã OTP đăng ký. |
| `POST` | `/api/auth/register/verify-otp` | Public | Bước 2 đăng ký: xác thực OTP (khóa sau 5 lần sai) & cấp JWT. |
| `POST` | `/api/auth/register` | Public | Chặn đăng ký bỏ qua OTP (yêu cầu luồng 2 bước). |
| `POST` | `/api/auth/login` | Public | Đăng nhập, chống brute-force lockout, trả JWT + user. |
| `POST` | `/api/auth/logout` | Auth | Đăng xuất & tăng `token_version` để thu hồi JWT cũ. |
| `GET` | `/api/auth/me` | Auth | Lấy thông tin người dùng hiện tại. |
| `PUT` | `/api/auth/profile` | Auth | Cập nhật họ tên, SĐT, địa chỉ mặc định (chặn HTML/XSS). |
| `PUT` | `/api/auth/password` | Auth | Đổi mật khẩu & thu hồi toàn bộ JWT cũ. |
| `POST` | `/api/auth/admin/test-smtp` | Admin | Kiểm tra gửi email SMTP từ trang quản trị. |

### 2.2. Danh mục & Sản phẩm (`/api/categories`, `/api/products`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/categories` | Public | Lấy danh sách danh mục đang hoạt động. |
| `GET` | `/api/products` | Public | Tìm kiếm, lọc đa tiêu chí (`category`, `q`, `min_price`, `max_price`, `occasion`, `recipient`, `hobby`, `sort`, phân trang). |
| `GET` | `/api/products/:id` | Public | Chi tiết sản phẩm (ẩn `cost_price`) kèm danh sách đánh giá. |
| `GET` | `/api/admin/products` | Admin | Danh sách toàn bộ sản phẩm (gồm `cost_price` và sản phẩm ẩn). |
| `POST` | `/api/admin/products` | Admin | Tạo sản phẩm mới. |
| `PUT` | `/api/admin/products/:id` | Admin | Cập nhật thông tin/giá/trạng thái sản phẩm. |
| `POST` | `/api/admin/products/:id/restock` | Admin | Nhập thêm kho & ghi `inventory_logs`. |
| `DELETE` | `/api/admin/products/:id` | Admin | Ẩn / xóa mềm sản phẩm. |
| `POST` | `/api/admin/categories` | Admin | Thêm danh mục mới. |
| `GET` | `/api/admin/inventory-logs` | Admin | Lịch sử biến động tồn kho. |

### 2.3. Gift Box Builder & Combos (`/api/giftbox`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/giftbox/options` | Public | Lấy toàn bộ hộp, thiệp, gói quà, món quà & combo cho Builder. |
| `POST` | `/api/giftbox/preview` | Public | Validate sức chứa, tồn kho, lời chúc ≤ 100 ký tự & tính giá hộp. |
| `GET` | `/api/giftbox/combos` | Public | Danh sách combo đang mở bán kèm thành phần chi tiết. |
| `GET` | `/api/giftbox/admin/combos` | Admin | Toàn bộ combo (kể cả đã ẩn). |
| `POST` | `/api/giftbox/admin/combos` | Admin | Tạo combo mới kèm thành phần (`combo_items`). |
| `PATCH` | `/api/giftbox/admin/combos/:id` | Admin | Cập nhật / bật tắt combo. |

### 2.4. Gợi ý Quà tặng (`/api/recommendations`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `POST` | `/api/recommendations/suggest` | Public | Gợi ý top 12 sản phẩm/combo theo quy tắc (`recipient`, `occasion`, `hobby`, `budget_min`, `budget_max`). |
| `GET` | `/api/recommendations/admin/rules` | Admin | Danh sách quy tắc tăng điểm gợi ý. |
| `POST` | `/api/recommendations/admin/rules` | Admin | Tạo quy tắc gợi ý mới. |
| `PATCH` | `/api/recommendations/admin/rules/:id` | Admin | Bật / tắt quy tắc gợi ý. |

### 2.5. Giỏ hàng, Voucher & Vận chuyển (`/api/cart`, `/api/vouchers`, `/api/shipping`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/cart` | Auth | Lấy giỏ hàng DB kèm giá cập nhật mới nhất. |
| `POST` | `/api/cart/sync` | Auth | Đồng bộ giỏ hàng từ Client lên DB sau đăng nhập. |
| `POST` | `/api/cart/items` | Auth | Thêm sản phẩm lẻ / hộp quà tự thiết kế / combo vào giỏ. |
| `PUT` | `/api/cart/items/:id` | Auth | Cập nhật số lượng item trong giỏ (kiểm tra tồn kho). |
| `DELETE` | `/api/cart/items/:id` | Auth | Xóa 1 item khỏi giỏ. |
| `DELETE` | `/api/cart` | Auth | Xóa toàn bộ giỏ hàng. |
| `GET` | `/api/vouchers/public` | Public | Danh sách voucher công khai có thể lưu. |
| `GET` | `/api/vouchers/my-wallet` | Auth | Ví voucher đã lưu của khách hàng (tự xếp hạng ưu đãi tốt nhất). |
| `POST` | `/api/vouchers/:id/claim` | Auth | Lưu voucher vào ví (atomic chống vượt `usage_limit`). |
| `POST` | `/api/vouchers/validate` | Auth | Kiểm tra điều kiện & tính mức giảm của mã voucher. |
| `GET/POST/PATCH` | `/api/vouchers/admin[/:id]` | Admin | Quản lý CRUD & khóa thủ công voucher. |
| `GET` | `/api/shipping/methods` | Public | Danh sách phương thức vận chuyển theo vùng. |
| `POST` | `/api/shipping/calculate` | Public | Tính phí vận chuyển (miễn phí khi đạt ngưỡng). |
| `GET/POST/PUT` | `/api/shipping/admin/methods[/:id]` | Admin | Quản lý phương thức giao hàng. |

### 2.6. Đơn hàng & Thanh toán VNPay (`/api/orders`, `/api/payments`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `POST` | `/api/orders` | Auth | Tạo đơn hàng Atomic Transaction (COD hoặc VNPay), hỗ trợ `Idempotency-Key`. |
| `GET` | `/api/orders/my` | Auth | Lịch sử đơn hàng của khách hàng. |
| `GET` | `/api/orders/:id` | Auth | Chi tiết đơn hàng & lịch sử trạng thái vận chuyển. |
| `POST` | `/api/orders/:id/cancel` | Auth | Khách tự hủy đơn (trước `CONFIRMED`, trong 30 phút) → hoàn kho + hoàn voucher. |
| `POST` | `/api/orders/:id/retry-payment` | Auth | Tạo lại link thanh toán VNPay cho đơn `PENDING_PAYMENT`. |
| `GET` | `/api/payments/vnpay/return` | Public | Xử lý callback VNPay Return (xác thực HMAC-SHA512 + `vnp_Amount`). |
| `GET` | `/api/payments/vnpay/ipn` | Public | Webhook IPN từ VNPay. |
| `GET` | `/api/payments/vnpay/mode` | Public | Kiểm tra chế độ VNPay (`demo` hay `sandbox`). |
| `POST` | `/api/payments/vnpay/sandbox-complete` | Public | Ký giả lập giao dịch VNPay trong môi trường demo. |
| `GET` | `/api/orders/admin/all` | Admin | Danh sách toàn bộ đơn hàng (lọc theo trạng thái/tìm kiếm). |
| `PATCH` | `/api/orders/admin/:id/status` | Admin | Cập nhật trạng thái đơn theo State Machine & cập nhật mã vận đơn. |
| `POST` | `/api/orders/admin/expire-unpaid` | Admin | Quét & hủy các đơn VNPay quá hạn 15 phút, tự động hoàn kho. |
| `GET/PATCH` | `/api/orders/admin/notifications[...]` | Admin | Xem & đánh dấu đã đọc thông báo đơn hàng mới. |

### 2.7. Đánh giá, Đổi trả, CRM & Thống kê (`/api/reviews`, `/api/returns`, `/api/admin/...`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `POST` | `/api/reviews` | Auth | Gửi đánh giá sản phẩm (chỉ cho đơn đã `COMPLETED`). |
| `GET/PATCH/DELETE` | `/api/reviews/admin[/:id]` | Admin | Duyệt/ẩn/phản hồi/xóa đánh giá. |
| `POST` | `/api/returns` | Auth | Gửi yêu cầu đổi trả/hoàn tiền (trong 48h sau khi hoàn tất). |
| `GET` | `/api/returns/my` | Auth | Danh sách yêu cầu đổi trả của tôi. |
| `GET/PATCH` | `/api/returns/admin[/:id]` | Admin | Duyệt / từ chối / hoàn tiền yêu cầu đổi trả. |
| `GET` | `/api/admin/crm/customers` | Admin | Danh sách khách hàng & tổng chi tiêu. |
| `PATCH` | `/api/admin/crm/customers/:id/lock` | Admin | Khóa / mở khóa tài khoản khách hàng. |
| `GET` | `/api/admin/analytics/dashboard` | Admin | Doanh thu thực nhận, lợi nhuận gộp (COGS chính xác), biểu đồ trạng thái, top SP. |
| `GET` | `/api/admin/analytics/low-stock` | Admin | Cảnh báo sản phẩm tồn kho thấp (< 5). |
| `GET` | `/api/admin/analytics/export-csv` | Admin | Xuất báo cáo đơn hàng CSV (chống CSV Formula Injection). |

---

## 3. Pseudocode 3 Thuật Toán Lõi

### 3.1. Thuật toán Validate & Tính giá Gift Box (`validateAndPriceGiftBox`)
```text
FUNCTION validateAndPriceGiftBox(payload, boxQty):
    ASSERT payload.box_product_id IS NOT NULL
    ASSERT length(payload.card_message) <= 100
    cleanMsg <- sanitizePlainText(payload.card_message)
    IF length(cleanMsg) > 0 AND payload.card_product_id IS NULL:
        THROW 400 "Cần chọn mẫu thiệp trả phí trước khi nhập lời chúc"
    ASSERT payload.items.length >= 1

    box <- SELECT * FROM products WHERE id = box_product_id AND item_type = 'box' AND is_active = 1
    IF NOT box: THROW 404
    IF box.stock < boxQty: THROW 409

    // Gộp các item trùng product_id để kiểm tra tồn kho chính xác
    mergedItems <- Map<product_id, sum(quantity)>
    usedCapacity <- 0; itemsSubtotal <- 0

    FOR EACH (pid, qty) IN mergedItems:
        prod <- SELECT * FROM products WHERE id = pid AND item_type = 'gift' AND is_active = 1
        IF NOT prod: THROW 404
        IF prod.stock < qty * boxQty: THROW 409
        usedCapacity <- usedCapacity + prod.capacity_units * qty
        itemsSubtotal <- itemsSubtotal + prod.price * qty

    IF usedCapacity > box.max_capacity:
        THROW 400 "Vượt quá sức chứa tối đa của hộp"

    cardFee <- validateAndGetFee(card_product_id, 'card', boxQty)
    wrapFee <- validateAndGetFee(wrap_product_id, 'wrap', boxQty)

    totalBoxPrice <- box.price + itemsSubtotal + cardFee + wrapFee
    RETURN { box, resolvedItems, card, wrap, usedCapacity, remainingCapacity, totalBoxPrice }
```

### 3.2. Thuật toán Gợi ý Quà tặng theo Quy tắc (`suggestGifts`)
```text
FUNCTION suggestGifts(recipient, occasion, hobby, budgetMin, budgetMax):
    ASSERT budgetMax > 0 AND budgetMin <= budgetMax
    rules <- SELECT * FROM recommendation_rules WHERE is_active = 1
    gifts <- SELECT products WHERE item_type = 'gift' AND is_active = 1 AND stock > 0
             AND price BETWEEN budgetMin AND budgetMax
    combos <- SELECT combos WHERE is_active = 1 AND price BETWEEN budgetMin AND budgetMax
              AND ALL combo_items HAVE (product.is_active = 1 AND product.stock >= combo_item.quantity)

    candidates <- []
    FOR EACH item IN (gifts UNION combos):
        score <- 10
        IF recipient IN item.recipients: score <- score + 30
        IF occasion  IN item.occasions:  score <- score + 30
        IF hobby     IN item.hobbies:    score <- score + 25
        FOR EACH rule IN rules:
            IF item MATCHES (rule.occasion_tag, rule.recipient_tag, rule.hobby_tag):
                score <- score + rule.boost_score
        IF item.price >= 0.45 * budgetMax AND item.price <= budgetMax:
            score <- score + 15
        candidates.APPEND({ item, score })

    SORT candidates BY score DESC, price ASC
    RETURN TOP 12 OF candidates
```

### 3.3. Thuật toán Đặt hàng Nguyên tử (`createOrderAtomicTransaction`)
```text
FUNCTION createOrder(user, payload, idempotencyKey):
    BEGIN DB TRANSACTION
    IF idempotencyKey EXISTS FOR (user.id, idempotencyKey):
        RETURN existingOrder (HTTP 200)

    // 1. Validate & tính giá hoàn toàn từ DB (chống sửa giá client)
    subtotal <- 0
    FOR EACH singleItem IN payload.items:
        price, cost <- queryProduct(singleItem.product_id)
        subtotal += price * singleItem.quantity
    FOR EACH customBox IN payload.custom_boxes:
        boxRes <- validateAndPriceGiftBox(customBox, customBox.quantity)
        subtotal += boxRes.totalBoxPrice * customBox.quantity
    FOR EACH combo IN payload.combos:
        comboRes <- validateActiveComboAndComponents(combo.combo_id, combo.quantity)
        subtotal += comboRes.price * combo.quantity

    // 2. Validate vùng giao hàng & Voucher (FOR UPDATE)
    shippingFee <- calculateShippingFee(payload.shipping_method_id, address.province, subtotal)
    discount <- evaluateAndConsumeVoucher(tx, payload.voucher_code, user.id, subtotal)
    totalAmount <- MAX(0, subtotal - discount + shippingFee)

    // 3. Tạo đơn hàng + Snapshot giá bán & giá vốn
    orderId <- INSERT INTO orders (...)
    INSERT order_items / order_gift_boxes / order_gift_box_items / order_combos / order_combo_items

    // 4. Trừ tồn kho nguyên tử cho mọi SKU tham gia
    FOR EACH (productId, totalQtyNeeded) IN aggregatedSkuDeductions:
        affected <- UPDATE products SET stock = stock - totalQtyNeeded
                    WHERE id = productId AND is_active = 1 AND stock >= totalQtyNeeded
        IF affected == 0:
            ROLLBACK TRANSACTION
            THROW 409 "Không đủ tồn kho"
        INSERT INTO inventory_logs (productId, -totalQtyNeeded, orderId)

    INSERT order_status_history, admin_notifications; CLEAR user cart
    IF payment_method == 'VNPAY' AND totalAmount > 0:
        INSERT payments (status = 'PENDING', txn_ref)
        paymentUrl <- buildVnpayUrlHmacSha512(txn_ref, totalAmount, expire = +15m)
    COMMIT TRANSACTION
    RETURN { order, paymentUrl }
```
