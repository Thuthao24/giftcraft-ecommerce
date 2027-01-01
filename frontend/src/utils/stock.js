// FIX-26: customers see availability, never the exact warehouse quantity (except when nearly gone)
export function stockStatus(rawStock, unit = '') {
  const stock = Math.max(0, Number(rawStock || 0));
  if (stock < 1) return { available: false, label: 'Hết hàng', className: 'text-red-600' };
  if (stock <= 3) return { available: true, label: `Chỉ còn ${stock}${unit ? ` ${unit}` : ''}`, className: 'text-amber-700' };
  return { available: true, label: 'Còn hàng', className: 'text-emerald-700' };
}
