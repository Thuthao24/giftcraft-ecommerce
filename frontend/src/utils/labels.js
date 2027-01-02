export const ORDER_STATUS_META = {
  PENDING_PAYMENT: { label: 'Chờ thanh toán', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  PENDING_CONFIRMATION: { label: 'Chờ xác nhận', badge: 'bg-yellow-50 text-yellow-800 border-yellow-200' },
  CONFIRMED: { label: 'Đã xác nhận', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  PACKING: { label: 'Đang đóng gói', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  SHIPPING: { label: 'Đang giao hàng', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  COMPLETED: { label: 'Hoàn thành', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  DELIVERY_FAILED: { label: 'Giao thất bại', badge: 'bg-red-50 text-red-700 border-red-200' },
  PAYMENT_FAILED: { label: 'Thanh toán lỗi', badge: 'bg-red-50 text-red-700 border-red-200' },
  CANCELLED: { label: 'Đã hủy', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
  RETURN_REQUESTED: { label: 'Yêu cầu đổi trả', badge: 'bg-orange-50 text-orange-700 border-orange-200' },
  REFUNDING: { label: 'Đang xử lý đổi trả', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  REFUNDED: { label: 'Đã hoàn tiền', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
};

export const PAYMENT_STATUS_META = {
  UNPAID: { label: 'Chưa thanh toán', className: 'text-amber-700' },
  PAID: { label: 'Đã thanh toán', className: 'text-emerald-700' },
  FAILED: { label: 'Thất bại', className: 'text-red-600' },
  PENDING_REFUND: { label: 'Chờ hoàn tiền', className: 'text-red-700' },
  REFUNDED: { label: 'Đã hoàn tiền', className: 'text-teal-700' },
};

export const REFUND_STATUS_META = {
  NONE: { label: 'Không phát sinh', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
  PENDING_REFUND: { label: 'Chờ hoàn tiền', badge: 'bg-red-50 text-red-700 border-red-300' },
  PARTIAL_REFUNDED: { label: 'Đã hoàn một phần', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  REFUNDED: { label: 'Đã hoàn tiền', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
};

export const ITEM_TYPE_META = {
  gift: { label: 'Quà tặng', badge: 'bg-rose-50 text-brand-700 border-rose-200' },
  box: { label: 'Hộp quà', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  card: { label: 'Thiệp', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  wrap: { label: 'Kiểu gói', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

export const VOUCHER_STATUS_META = {
  ACTIVE: { label: 'Đang hoạt động', badge: 'bg-emerald-50 text-emerald-700' },
  UPCOMING: { label: 'Sắp mở', badge: 'bg-blue-50 text-blue-700' },
  EXPIRED: { label: 'Đã hết hạn', badge: 'bg-slate-100 text-slate-600' },
  SOLD_OUT: { label: 'Hết lượt', badge: 'bg-amber-50 text-amber-700' },
  EXHAUSTED: { label: 'Hết lượt sử dụng', badge: 'bg-amber-50 text-amber-700' },
  FULLY_CLAIMED: { label: 'Đã hết suất lưu', badge: 'bg-orange-50 text-orange-700' },
  LOCKED: { label: 'Đang khóa', badge: 'bg-red-50 text-red-700' },
};

export const RETURN_STATUS_META = {
  PENDING: { label: 'Chờ tiếp nhận', badge: 'bg-amber-50 text-amber-700' },
  APPROVED: { label: 'Đã duyệt', badge: 'bg-blue-50 text-blue-700' },
  REJECTED: { label: 'Từ chối', badge: 'bg-red-50 text-red-700' },
  REFUNDED: { label: 'Đã hoàn tiền', badge: 'bg-emerald-50 text-emerald-700' },
  REPLACED: { label: 'Đã gửi bù', badge: 'bg-emerald-50 text-emerald-700' },
};

// How a return request is settled: what the customer asks for and what the shop decides
export const RESOLUTION_LABEL = {
  RESEND: 'Gửi bù món lỗi',
  EXCHANGE: 'Đổi món khác',
  REFUND: 'Hoàn tiền',
};

export const ZONE_LABEL = {
  inner_city: 'Nội thành TP.HCM',
  outer_province: 'Ngoại tỉnh / Toàn quốc',
  all: 'Toàn quốc',
};

export function getOrderStatusMeta(status) {
  return ORDER_STATUS_META[status] || { label: status, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
}

export function getPaymentStatusMeta(status) {
  return PAYMENT_STATUS_META[status] || { label: status, className: 'text-slate-600' };
}

export function getRefundStatusMeta(status) {
  return REFUND_STATUS_META[status] || { label: status || 'Không phát sinh', badge: 'bg-slate-100 text-slate-600 border-slate-200' };
}

export function getItemTypeMeta(type) {
  return ITEM_TYPE_META[type] || { label: type, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
}

export function getVoucherStatusMeta(status) {
  return VOUCHER_STATUS_META[status] || { label: status, badge: 'bg-slate-100 text-slate-700' };
}

export function getReturnStatusMeta(status) {
  return RETURN_STATUS_META[status] || { label: status, badge: 'bg-slate-100 text-slate-700' };
}

export const HUB_LABEL = {
  'Ho Chi Minh': 'TP.HCM',
  'Ha Noi': 'Hà Nội',
  'Tinh khac': 'Tỉnh khác',
};

export function formatHubLabel(hub) {
  const key = String(hub || '').trim();
  if (!key) return 'TP.HCM';
  return HUB_LABEL[key] || key;
}

export function formatDateTimeVN(value, { dateOnly = false } = {}) {
  if (!value) return '—';
  let date;
  if (value instanceof Date) {
    date = value;
  } else {
    const raw = String(value).trim();
    if (!raw) return '—';
    // MySQL DATETIME strings ("YYYY-MM-DD HH:mm:ss") are stored in UTC on the server
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) {
      date = new Date(`${raw.replace(' ', 'T')}Z`);
    } else {
      date = new Date(raw);
    }
  }
  if (Number.isNaN(date.getTime())) return String(value);

  const opts = dateOnly
    ? { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }
    : {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      };
  return new Intl.DateTimeFormat('vi-VN', opts).format(date);
}
