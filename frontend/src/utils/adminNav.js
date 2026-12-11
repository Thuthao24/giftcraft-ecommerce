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
];

export const VALID_ADMIN_TABS = new Set(ADMIN_NAV_ITEMS.map((item) => item.key));

export function normalizeAdminTab(rawTab) {
  const key = String(rawTab || '').trim();
  return VALID_ADMIN_TABS.has(key) ? key : 'dashboard';
}
