# Đặc Tả API (API Contract) và Mã Giả Thuật Toán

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

## 2. Danh sách các API Endpoints (15 module, 111 API)

### 2.1. Health & Auth (`/api/health`, `/api/auth`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/health` | Public | Deep healthcheck (kiểm tra kết nối DB & latency). |
| `GET` | `/api/auth/email-config-status` | Public | Kiểm tra trạng thái cấu hình gửi thư (Google Apps Script, Brevo hoặc Gmail SMTP). |
| `POST` | `/api/auth/register/request-otp` | Public | Bước 1 đăng ký: gửi mã OTP 6 số về email (cooldown 60s). |
| `POST` | `/api/auth/register/resend-otp` | Public | Gửi lại mã OTP đăng ký. |
| `POST` | `/api/auth/register/verify-otp` | Public | Bước 2 đăng ký: xác thực OTP (khóa sau 5 lần sai) & cấp JWT. |
| `POST` | `/api/auth/register` | Public | Chặn đăng ký bỏ qua OTP (yêu cầu luồng 2 bước). |
| `POST` | `/api/auth/login` | Public | Đăng nhập, chống brute-force lockout, trả JWT + user. |
| `POST` | `/api/auth/logout` | Auth | Đăng xuất & tăng `token_version` để thu hồi JWT cũ. |
| `GET` | `/api/auth/me` | Auth | Lấy thông tin người dùng hiện tại. |
| `PUT` | `/api/auth/profile` | Auth | Cập nhật họ tên, SĐT, địa chỉ mặc định (chặn HTML/XSS). |
| `PUT` | `/api/auth/password` | Auth | Đổi mật khẩu & thu hồi toàn bộ JWT cũ. |
| `POST` | `/api/auth/forgot-password/request-otp` | Public | Gửi mã đặt lại mật khẩu về email. |
| `POST` | `/api/auth/forgot-password/reset` | Public | Xác nhận mã và đặt mật khẩu mới. |
| `GET` | `/api/auth/addresses` | Auth | Sổ địa chỉ của tôi. |
| `POST` | `/api/auth/addresses` | Auth | Thêm địa chỉ (phường/xã, tỉnh/thành phố). |
| `PUT` | `/api/auth/addresses/:id` | Auth | Sửa địa chỉ. |
| `DELETE` | `/api/auth/addresses/:id` | Auth | Xóa địa chỉ. |
| `POST` | `/api/auth/admin/test-smtp` | Admin | Kiểm tra gửi thư từ trang quản trị. |

### 2.2. Danh mục & Sản phẩm (`/api/categories`, `/api/products`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/categories` | Public | Lấy danh sách danh mục đang hoạt động. |
| `GET` | `/api/products` | Public | Tìm kiếm, lọc đa tiêu chí (`category`, `q`, `min_price`, `max_price`, `occasion`, `recipient`, `hobby`, `sort`, phân trang). |
| `GET` | `/api/products/:id` | Public | Chi tiết sản phẩm (ẩn `cost_price`) kèm danh sách đánh giá. |
| `GET` | `/api/testimonials` | Public | Đánh giá tiêu biểu hiển thị ở trang chủ. |
| `POST` | `/api/products/:id/stock-alert` | Public | Đăng ký nhận email khi có hàng lại. |
| `GET` | `/api/admin/products` | Admin, Staff | Danh sách toàn bộ sản phẩm, kể cả sản phẩm ẩn (Staff không thấy `cost_price`). |
| `POST` | `/api/admin/products` | Admin | Tạo sản phẩm mới. |
| `PUT` | `/api/admin/products/:id` | Admin | Cập nhật thông tin/giá/trạng thái sản phẩm. |
| `POST` | `/api/admin/products/:id/restock` | Admin | Nhập thêm kho & ghi `inventory_logs`. |
| `DELETE` | `/api/admin/products/:id` | Admin | Ẩn / xóa mềm sản phẩm. |
| `POST` | `/api/admin/categories` | Admin | Thêm danh mục mới. |
| `GET` | `/api/admin/inventory-logs` | Admin, Staff | Lịch sử biến động tồn kho. |
| `GET` | `/api/admin/inventory-logs/export-csv` | Admin, Staff | Xuất lịch sử kho ra CSV. |

### 2.3. Gift Box Builder & Combos (`/api/giftbox`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/giftbox/options` | Public | Lấy toàn bộ hộp, thiệp, gói quà, món quà & combo cho Builder. |
| `POST` | `/api/giftbox/preview` | Public | Validate sức chứa, tồn kho, lời chúc ≤ 100 ký tự & tính giá hộp. |
| `GET` | `/api/giftbox/combos` | Public | Danh sách combo đang mở bán kèm thành phần chi tiết. |
| `GET` | `/api/giftbox/combos/:id` | Public | Chi tiết một combo. |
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
| `DELETE` | `/api/recommendations/admin/rules/:id` | Admin | Xóa quy tắc gợi ý. |

### 2.5. Giỏ hàng, Voucher & Vận chuyển (`/api/cart`, `/api/vouchers`, `/api/shipping`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `GET` | `/api/cart` | Auth | Lấy giỏ hàng DB kèm giá cập nhật mới nhất. |
| `POST` | `/api/cart/preview` | Public | Tính lại giá và tồn kho cho giỏ tạm của khách chưa đăng nhập. |
| `POST` | `/api/cart/sync` | Auth | Đồng bộ giỏ hàng từ Client lên DB sau đăng nhập. |
| `POST` | `/api/cart/items` | Auth | Thêm sản phẩm lẻ / hộp quà tự thiết kế / combo vào giỏ. |
| `PUT` | `/api/cart/items/:id` | Auth | Cập nhật số lượng item trong giỏ (kiểm tra tồn kho). |
| `PUT` | `/api/cart/items/:id/config` | Auth | Sửa cấu hình hộp quà đã có trong giỏ. |
| `DELETE` | `/api/cart/items/:id` | Auth | Xóa 1 item khỏi giỏ. |
| `DELETE` | `/api/cart` | Auth | Xóa toàn bộ giỏ hàng. |
| `GET` | `/api/vouchers/public` | Public | Danh sách voucher công khai có thể lưu. |
| `GET` | `/api/vouchers/my-wallet` | Auth | Ví voucher đã lưu của khách hàng (tự xếp hạng ưu đãi tốt nhất). |
| `POST` | `/api/vouchers/:id/claim` | Auth | Lưu voucher vào ví (atomic chống vượt `usage_limit`). |
| `POST` | `/api/vouchers/validate` | Auth | Kiểm tra điều kiện & tính mức giảm của mã voucher. |
| `GET/POST/PATCH` | `/api/vouchers/admin[/:id]` | Admin | Quản lý CRUD & khóa thủ công voucher. |
| `GET` | `/api/shipping/methods` | Public | Danh sách phương thức vận chuyển theo vùng. |
| `POST` | `/api/shipping/calculate` | Public | Tính phí vận chuyển; miễn phí khi tiền hàng sau Voucher đạt ngưỡng. |
| `GET/POST/PUT` | `/api/shipping/admin/methods[/:id]` | Admin | Quản lý phương thức giao hàng. |

### 2.6. Đơn hàng & Thanh toán VNPay (`/api/orders`, `/api/payments`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `POST` | `/api/orders` | Auth | Tạo đơn hàng Atomic Transaction (COD hoặc VNPay), hỗ trợ `Idempotency-Key`. |
| `GET` | `/api/orders/my` | Auth | Lịch sử đơn hàng của khách hàng. |
| `GET` | `/api/orders/:id` | Auth | Chi tiết đơn hàng & lịch sử trạng thái vận chuyển. |
| `POST` | `/api/orders/:id/cancel` | Auth | Khách tự hủy đơn: `PENDING_PAYMENT` bất cứ lúc nào; `PENDING_CONFIRMATION` hoặc đơn VNPay đã trả tiền đang `CONFIRMED` trong 30 phút → hoàn kho, hoàn voucher, chờ hoàn tiền nếu đã trả. |
| `POST` | `/api/orders/:id/reorder` | Auth | Đưa lại các món của đơn cũ vào giỏ. |
| `POST` | `/api/orders/:id/retry-payment` | Auth | Tạo lại link thanh toán VNPay cho đơn `PENDING_PAYMENT`. |
| `GET` | `/api/payments/vnpay/return` | Public | Xử lý callback VNPay Return (xác thực HMAC-SHA512 + `vnp_Amount`). |
| `GET` | `/api/payments/vnpay/ipn` | Public | Webhook IPN từ VNPay, trả `{ RspCode, Message }` (`00` ghi nhận, `02` đã xử lý, `01` không có đơn, `04` sai số tiền, `97` sai chữ ký, `99` lỗi khác). |
| `GET` | `/api/payments/vnpay/mode` | Public | Kiểm tra chế độ VNPay (`demo` hay `sandbox`). |
| `GET` | `/api/payments/vnpay/session/:txnRef` | Auth | Thông tin phiên thanh toán cho trang giả lập. |
| `POST` | `/api/payments/vnpay/sandbox-complete` | Auth | Ký giả lập giao dịch VNPay trong môi trường demo, chỉ cho người đặt đơn. |
| `GET` | `/api/orders/admin/all` | Admin, Staff | Danh sách toàn bộ đơn hàng (lọc theo trạng thái/tìm kiếm). |
| `PATCH` | `/api/orders/admin/:id/status` | Admin, Staff | Cập nhật trạng thái đơn theo State Machine & mã vận đơn. Staff không được chuyển sang `REFUNDED`. |
| `PATCH` | `/api/orders/admin/:id/details` | Admin, Staff | Sửa người nhận, địa chỉ cùng khu vực phí, lịch giao, lời chúc trước khi đóng gói. |
| `POST` | `/api/orders/admin/:id/redeliver` | Admin, Staff | Hẹn giao lại đơn giao thất bại (tối đa 2 lần). |
| `POST` | `/api/orders/admin/:id/confirm-return-receipt` | Admin, Staff | Nhận kiện hoàn về kho, chỉ nhập lại món còn nguyên. |
| `POST` | `/api/orders/admin/:id/complete-refund` | Admin | Ghi nhận đã hoàn tiền (lớn hơn 0đ). Đơn trả hai lần: chỉ hoàn khoản thừa. |
| `POST` | `/api/orders/:id/switch-to-cod` | Auth | Đổi đơn VNPay chưa trả tiền sang COD. |
| `PUT` | `/api/orders/:id/refund-bank` | Auth | Khách gửi tài khoản nhận tiền hoàn. |
| `POST` | `/api/orders/admin/expire-unpaid` | Admin | Quét & hủy các đơn VNPay quá hạn 15 phút, tự động hoàn kho. |
| `GET` | `/api/orders/admin/notifications` | Admin, Staff | Thông báo đơn hàng mới. |
| `PATCH` | `/api/orders/admin/notifications/read-all` | Admin, Staff | Đánh dấu đã đọc tất cả. |
| `PATCH` | `/api/orders/admin/notifications/:notifId/read` | Admin, Staff | Đánh dấu đã đọc một thông báo. |

### 2.7. Đánh giá, Đổi trả, CRM & Thống kê (`/api/reviews`, `/api/returns`, `/api/admin/...`)
| Method | Endpoint | Quyền | Mô tả |
|---|---|---|---|
| `POST` | `/api/reviews` | Auth | Gửi đánh giá sản phẩm (chỉ cho đơn đã `COMPLETED`). |
| `PUT` | `/api/reviews/:id` | Auth | Khách sửa đánh giá của mình. |
| `GET` | `/api/reviews/admin` | Admin, Staff | Danh sách đánh giá. |
| `PATCH` | `/api/reviews/admin/:id` | Admin, Staff | Duyệt, ẩn, phản hồi đánh giá. |
| `DELETE` | `/api/reviews/admin/:id` | Admin | Xóa đánh giá. |
| `POST` | `/api/returns` | Auth | Gửi yêu cầu đổi trả/hoàn tiền (trong 48h sau khi hoàn tất). |
| `GET` | `/api/returns/my` | Auth | Danh sách yêu cầu đổi trả của tôi. |
| `PUT` | `/api/returns/:id/bank` | Auth | Khách gửi tài khoản nhận tiền hoàn cho yêu cầu đổi trả. |
| `GET/PATCH` | `/api/returns/admin[/:id]` | Admin | Duyệt, từ chối, hoàn tiền. Hoàn ≥ tiền hàng là hoàn toàn bộ; ít hơn là hoàn một phần, đơn vẫn `COMPLETED`. |
| `POST` | `/api/returns/admin/:id/replacement` | Admin | Tạo đơn gửi bù hoặc đổi món 0đ. Tạo lại được khi đơn bù trước đã hủy, hoặc giao hỏng và hàng đã về kho. |
| `POST` | `/api/uploads` | Auth | Tải ảnh lên (JPG, PNG, WebP; tối đa 800 KB sau khi nén). |
| `GET` | `/api/uploads/:id` | Public | Xem ảnh đã tải lên. |
| `POST` | `/api/uploads/admin/cleanup` | Admin | Dọn ảnh không còn được dùng. |
| `GET` | `/api/settings` | Public | Xem quy định giao hàng. |
| `PUT` | `/api/settings` | Admin | Lưu quy định giao hàng. |
| `GET` | `/api/admin/audit-logs` | Admin | Nhật ký thao tác quản trị. |
| `GET` | `/api/admin/crm/customers` | Admin | Danh sách khách hàng & tổng chi tiêu. |
| `GET` | `/api/admin/crm/customers/:id/orders` | Admin | Đơn hàng của một khách. |
| `GET` | `/api/admin/crm/staff` | Admin | Danh sách nhân viên. |
| `PATCH` | `/api/admin/crm/staff` | Admin | Cấp hoặc thu quyền nhân viên. |
| `PATCH` | `/api/admin/crm/customers/:id/lock` | Admin | Khóa / mở khóa tài khoản khách hàng. |
| `GET` | `/api/admin/analytics/dashboard` | Admin | Doanh thu thực nhận, lợi nhuận gộp (COGS chính xác), biểu đồ trạng thái, top SP. |
| `GET` | `/api/admin/analytics/low-stock` | Admin | Cảnh báo sản phẩm tồn kho thấp (ngưỡng riêng từng sản phẩm, mặc định 5). |
| `GET` | `/api/admin/analytics/export-csv` | Admin | Xuất báo cáo đơn hàng CSV (chống CSV Formula Injection). |

---

## 3. Mã giả (Pseudocode) các thuật toán chính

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
            // Xét các nhãn khác rỗng của quy tắc: khách phải chọn đúng VÀ sản phẩm phải có
            IF EVERY non-empty tag OF rule EQUALS customer's choice AND IS IN item's tags:
                score <- score + rule.boost_score
        IF item.price >= 0.45 * budgetMax AND item.price <= budgetMax:
            score <- score + 15
        candidates.APPEND({ item, score })

    SORT candidates BY score DESC, price ASC
    suggestedBox <- phối 2-3 món điểm cao vừa sức chứa và ngân sách
    RETURN TOP 12 OF candidates, suggestedBox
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

    // 2. Voucher trước, phí giao hàng sau
    voucher <- SELECT * FROM vouchers WHERE code = payload.voucher_code FOR UPDATE
    discount <- evaluateAndConsumeVoucher(voucher, user.id, subtotal)
    goodsPaid <- subtotal - discount
    shippingFee <- calculateShippingFee(payload.shipping_method_id, address, goodsPaid)
    totalAmount <- MAX(0, goodsPaid + shippingFee)
    IF payload.expected_total IS GIVEN AND payload.expected_total != totalAmount:
        ROLLBACK; THROW 409 "Giá hoặc phí đã thay đổi, vui lòng kiểm tra lại"

    // 3. Tạo đơn hàng
    isFreeVnpay <- payment_method == 'VNPAY' AND totalAmount == 0
    orderId <- INSERT INTO orders (status = PENDING_PAYMENT nếu VNPay còn phải trả, ngược lại PENDING_CONFIRMATION)

    // 4. Trừ tồn kho theo thứ tự product_id tăng dần để hai đơn không khóa chéo nhau
    FOR EACH (productId, totalQtyNeeded) IN aggregatedSkuDeductions ORDER BY productId ASC:
        affected <- UPDATE products SET stock = stock - totalQtyNeeded
                    WHERE id = productId AND is_active = 1 AND stock >= totalQtyNeeded
        IF affected == 0:
            ROLLBACK TRANSACTION
            THROW 409 "Không đủ tồn kho"
        INSERT INTO inventory_logs (productId, -totalQtyNeeded, orderId)

    // 5. Bản chụp giá bán, giá vốn và các bản ghi kèm theo
    INSERT order_items / order_gift_boxes / order_gift_box_items / order_combos / order_combo_items
    INSERT order_status_history
    INSERT payments (method, txn_ref, status = isFreeVnpay ? 'SUCCESS' : 'PENDING')   // cả COD và VNPay
    REMOVE ordered lines FROM cart
    INSERT admin_notifications
    IF payment_method == 'VNPAY' AND totalAmount > 0:
        paymentUrl <- buildVnpayUrlHmacSha512(txn_ref, totalAmount, expire = +15m)
    COMMIT TRANSACTION
    RETURN { order, paymentUrl }
```
