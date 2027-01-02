// Shared checks for checkout and the address book; the server validates again
export function cleanPhone(raw) {
  return String(raw || '').trim().replace(/[\s.-]/g, '');
}

export function isValidPhone(raw) {
  const phone = cleanPhone(raw);
  return /^\+?\d{9,15}$/.test(phone) && !(phone.startsWith('0') && (phone.length < 10 || phone.length > 11));
}

// `district` holds the old district of addresses saved before 01/07/2025, or an optional old-address hint
export const EMPTY_RECIPIENT = { recipient_name: '', recipient_phone: '', province: '', ward: '', district: '', street: '' };

export function recipientErrors(r) {
  const errors = {};
  if (String(r?.recipient_name || '').trim().length < 2) {
    errors.recipient_name = 'Nhập họ tên người nhận quà.';
  }
  if (!isValidPhone(r?.recipient_phone)) {
    errors.recipient_phone = 'Số điện thoại người nhận cần 10–11 chữ số, ví dụ 0912345678.';
  }
  if (String(r?.province || '').trim().length < 2) {
    errors.province = 'Chọn tỉnh / thành phố giao hàng.';
  }
  if (String(r?.ward || '').trim().length < 2 && String(r?.district || '').trim().length < 2) {
    errors.ward = 'Chọn hoặc nhập phường / xã giao hàng.';
  }
  if (String(r?.street || '').trim().length < 4) {
    errors.street = 'Nhập địa chỉ cụ thể: số nhà, tên đường.';
  }
  return errors;
}

export function recipientError(r) {
  return Object.values(recipientErrors(r))[0] || '';
}
