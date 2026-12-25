# T07 — Công Thức Sức Chứa Hộp Quà & Ma Trận Quy Tắc Gợi Ý Quà Tặng (Không AI)

**Dự án:** GiftCraft — Website Thương mại điện tử Quà tặng Cá nhân hóa  
**Phụ trách:** Lê Thị Hồng Thảo (Vai trò C — Backend/DB)  
**Đối chiếu mã nguồn:** `backend/src/modules/giftbox/giftbox.routes.js`, `backend/src/modules/recommendation/recommendation.routes.js`

---

## 1. Quy tắc & Công thức Gift Box Builder

### 1.1. Đơn vị sức chứa (Capacity Units)
Mỗi thực thể trong bảng `products` được gắn phân loại `item_type ∈ {'gift', 'box', 'card', 'wrap'}`:
- **Hộp quà (`item_type = 'box'`)**: có thuộc tính `max_capacity` (tổng đơn vị sức chứa tối đa, ví dụ: Size S = `6`, Size M = `10`, Size L = `15` đơn vị).
- **Món quà (`item_type = 'gift'`)**: có thuộc tính `capacity_units` (đơn vị chiếm chỗ trong hộp, ví dụ: thiệp/phụ kiện nhỏ = `1`, nến thơm/sổ tay = `2`, gấu bông = `3` đơn vị).

**Công thức sức chứa sử dụng và còn trống:**

```text
UsedCapacity      = Σ (capacity_units[i] × quantity[i])   (i = 1..n)
RemainingCapacity = max_capacity(box) - UsedCapacity
```

**Điều kiện hợp lệ (bắt buộc ở cả Frontend & Backend):**
1. Phải chọn 1 mẫu hộp đang hoạt động (`is_active = 1`) và có ít nhất 1 món quà (`items.length >= 1`).
2. `UsedCapacity <= max_capacity(box)` (vượt quá → HTTP `400`).
3. Gộp các dòng trùng `product_id` trước khi kiểm tra tồn kho: `stock[i] >= quantity[i] × box_quantity` (thiếu kho → HTTP `409`).
4. Lời chúc trên thiệp (`card_message`): tối đa **100 ký tự**, lọc bỏ thẻ HTML/script nhưng giữ ký tự cảm xúc như `<3`. **Nếu có nhập lời chúc thì bắt buộc phải chọn mẫu thiệp trả phí** (`card_product_id != null`).

### 1.2. Công thức tính giá hộp quà & đơn hàng (Backend-only Pricing)
Server **tuyệt đối bỏ qua** mọi giá do Client gửi lên, tự truy vấn giá gốc từ MySQL:

```text
TotalBoxPrice = P_box + Σ (P_gift[i] × q[i]) + P_card + P_wrap   (i = 1..n)
```

Trong đó:
- `P_box`: giá mẫu hộp quà đã chọn.
- `P_gift[i], q[i]`: đơn giá và số lượng món quà thứ `i` trong hộp.
- `P_card`: phí mẫu thiệp chúc mừng (`0` nếu không chọn).
- `P_wrap`: phí kiểu gói quà & ruy băng (`0` nếu không chọn).

**Tổng thanh toán đơn hàng:**

```text
TotalAmount = max(0, Subtotal - DiscountAmount + ShippingFee)
```

- Miễn phí vận chuyển khi `Subtotal >= free_shipping_threshold` (mặc định `500.000đ` theo phương thức giao hàng).

---

## 2. Ma trận Quy tắc Gợi ý Quà tặng (Rule-Based — Không dùng AI)

### 2.1. Bước 1 — Lọc cứng (Hard Filters)
Chỉ đưa vào tập ứng viên các **sản phẩm lẻ (`item_type = 'gift'`)** và **Combo (`combos`)** thỏa mãn đồng thời:
- `is_active = 1` và còn hàng (`stock > 0`; với Combo, **mọi sản phẩm thành phần** trong `combo_items` phải đều `is_active = 1` và `stock >= ci.quantity`).
- Giá nằm trong ngân sách: `budget_min <= price <= budget_max` (với `budget_max > 0`, `budget_min <= budget_max`).

### 2.2. Bước 2 — Chấm điểm theo Ma trận Quy tắc (Scoring Matrix)

| Tiêu chí khớp | Điều kiện kiểm tra | Điểm cộng | Lý do hiển thị (`match_reasons`) |
|---|---|---:|---|
| Điểm nền (Base Score) | Mọi ứng viên qua bước lọc cứng | `+10` | *(Mặc định: Trong mức ngân sách đã chọn)* |
| Đối tượng nhận (`recipient`) | `recipient` khớp tag trong cột `recipients` | `+30` | `Phù hợp tặng {recipient}` |
| Dịp tặng (`occasion`) | `occasion` khớp tag trong cột `occasions` | `+30` | `Hợp dịp {occasion}` |
| Sở thích / Phong cách (`hobby`) | `hobby` khớp tag trong cột `hobbies` | `+25` | `Đúng phong cách {hobby}` |
| Quy tắc tăng cường động (`recommendation_rules`) | Mọi rule đang bật (`is_active = 1`) có tag khớp với item | `+boost_score` | *(Cấu hình linh hoạt bởi Admin, mặc định `+20`)* |
| Tối ưu tầm ngân sách | `0.45 × budget_max <= price <= budget_max` | `+15` | *(Ưu tiên quà tương xứng ngân sách, tránh đẩy đồ quá rẻ)* |

### 2.3. Bước 3 — Sắp xếp & Trả kết quả
- Sắp xếp giảm dần theo `score`; nếu bằng điểm thì sắp xếp tăng dần theo `price` (`ORDER BY score DESC, price ASC`).
- Trả về tối đa **12 gợi ý tốt nhất** (`top 12`). Nếu `total_matched = 0`, trả về thông báo gợi ý người dùng tăng ngân sách hoặc nới lỏng tiêu chí lọc.
