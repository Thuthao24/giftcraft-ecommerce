// Shared checks for checkout and the address book; the server validates again
export function cleanPhone(raw) {
  return String(raw || '').trim().replace(/[\s.-]/g, '');
}

export function isValidPhone(raw) {
  const phone = cleanPhone(raw);
  return /^\+?\d{9,15}$/.test(phone) && !(phone.startsWith('0') && (phone.length < 10 || phone.length > 11));
}

export const EMPTY_RECIPIENT = { recipient_name: '', recipient_phone: '', province: '', district: '', street: '' };

export function recipientError(r) {
  if (r.recipient_name.trim().length < 2) return 'Nhập họ tên người nhận quà.';
  if (!isValidPhone(r.recipient_phone)) return 'Số điện thoại người nhận cần 10–11 chữ số, ví dụ 0912345678.';
  if (r.province.trim().length < 2) return 'Chọn tỉnh / thành phố giao hàng.';
  if (r.district.trim().length < 2) return 'Chọn hoặc nhập quận / huyện giao hàng.';
  if (r.street.trim().length < 4) return 'Nhập địa chỉ cụ thể: số nhà, tên đường, phường/xã.';
  return '';
}
