export const ADMIN_NAV_ITEMS = [
  { key: 'dashboard', label: 'Tổng quan', shortLabel: 'Tổng quan' },
  { key: 'orders', label: 'Đơn hàng', shortLabel: 'Đơn hàng' },
  { key: 'products', label: 'Sản phẩm & Kho', shortLabel: 'Sản phẩm' },
  { key: 'combos', label: 'Hộp quà & Combo', shortLabel: 'Combo' },
  { key: 'vouchers', label: 'Khuyến mãi', shortLabel: 'Khuyến mãi' },
  { key: 'crm', label: 'Khách hàng', shortLabel: 'Khách hàng' },
  { key: 'shipping', label: 'Vận chuyển', shortLabel: 'Vận chuyển' },
  { key: 'rules', label: 'Quy tắc gợi ý', shortLabel: 'Gợi ý' },
  { key: 'reviews', label: 'Đánh giá', shortLabel: 'Đánh giá' },
  { key: 'returns', label: 'Đổi trả & Khiếu nại', shortLabel: 'Đổi trả' },
  { key: 'audit', label: 'Nhật ký quản trị', shortLabel: 'Nhật ký' },
];

export const VALID_ADMIN_TABS = new Set(ADMIN_NAV_ITEMS.map((item) => item.key));

export function normalizeAdminTab(rawTab) {
  const key = String(rawTab || '').trim();
  return VALID_ADMIN_TABS.has(key) ? key : 'dashboard';
}

// FIX-29: warehouse/support staff only see the screens their role may use
const STAFF_TABS = new Set(['orders', 'products', 'reviews']);

export function getAdminNavItems(role) {
  return role === 'staff' ? ADMIN_NAV_ITEMS.filter((item) => STAFF_TABS.has(item.key)) : ADMIN_NAV_ITEMS;
}

export function resolveAdminTab(rawTab, role) {
  const key = normalizeAdminTab(rawTab);
  return role === 'staff' && !STAFF_TABS.has(key) ? 'orders' : key;
}

export function isShopAccount(user) {
  return user?.role === 'admin' || user?.role === 'staff';
}

const STORE_VIEW_KEY = 'giftcraft_store_view';
export const STORE_VIEW_URL = '/?view=store';

// Only the browser tab opened from "Xem cửa hàng" carries this flag
export function isStoreView() {
  try {
    if (new URLSearchParams(window.location.search).get('view') === 'store') {
      sessionStorage.setItem(STORE_VIEW_KEY, '1');
    }
    return sessionStorage.getItem(STORE_VIEW_KEY) === '1';
  } catch {
    return false;
  }
}

// Which admin screen a notification belongs to
export function notificationTarget(notif) {
  switch (notif.type) {
    case 'NEW_RETURN':
      return '/admin?tab=returns';
    case 'LOW_RATING':
      return '/admin?tab=reviews&rating=low';
    case 'LOW_STOCK':
      return '/admin?tab=products&view=low-stock';
    default:
      return notif.order_id ? `/admin?tab=orders&orderId=${notif.order_id}` : '/admin?tab=orders';
  }
}

// Things waiting for the shop, grouped by the screen where they are handled
export function tabBadgeCounts(counts = {}) {
  const n = (key) => Number(counts[key] || 0);
  return {
    orders: n('pending_confirmation') + n('overdue') + n('pending_refund') + n('return_stock_pending'),
    returns: n('returns'),
    reviews: n('low_ratings'),
    products: n('low_stock'),
  };
}
