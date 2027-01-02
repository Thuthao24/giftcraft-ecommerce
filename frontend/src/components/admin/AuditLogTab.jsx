import React, { useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Search, ShieldCheck } from 'lucide-react';
import { formatVND } from '../../api/client';
import { formatDateTimeVN } from '../../utils/labels';
import { Button, Empty, Pager, fieldClass } from './ui';
import { useAdminList, useDebounced } from './useAdminList';

const ENTITY_OPTIONS = [
  { value: '', label: 'Tất cả đối tượng' },
  { value: 'product', label: 'Sản phẩm & Giá' },
  { value: 'combo', label: 'Combo' },
  { value: 'order', label: 'Hoàn tiền đơn hàng' },
  { value: 'return', label: 'Đổi trả' },
  { value: 'review', label: 'Đánh giá' },
  { value: 'voucher', label: 'Khuyến mãi (Voucher)' },
  { value: 'user', label: 'Nhân viên & Khách hàng' },
  { value: 'shipping_method', label: 'Vận chuyển' },
  { value: 'settings', label: 'Cài đặt hệ thống' },
  { value: 'upload', label: 'Tệp tải lên (Ảnh)' },
];

const ACTION_OPTIONS = [
  { value: '', label: 'Tất cả hành động' },
  { value: 'PRODUCT_CREATE', label: 'Tạo sản phẩm' },
  { value: 'PRODUCT_PRICE_UPDATE', label: 'Đổi giá sản phẩm / giá vốn' },
  { value: 'PRODUCT_UPDATE', label: 'Cập nhật sản phẩm' },
  { value: 'PRODUCT_RESTOCK', label: 'Điều chỉnh tồn kho' },
  { value: 'PRODUCT_DELETE', label: 'Ngừng kinh doanh sản phẩm' },
  { value: 'COMBO_CREATE', label: 'Tạo combo' },
  { value: 'COMBO_UPDATE', label: 'Sửa combo' },
  { value: 'ORDER_REFUND', label: 'Hoàn tiền đơn hủy / giao thất bại' },
  { value: 'RETURN_APPROVED', label: 'Duyệt đổi trả' },
  { value: 'RETURN_REJECTED', label: 'Từ chối đổi trả' },
  { value: 'RETURN_REFUNDED', label: 'Hoàn tiền đổi trả' },
  { value: 'RETURN_REPLACED', label: 'Tạo đơn gửi bù' },
  { value: 'REVIEW_VISIBILITY', label: 'Ẩn / hiện đánh giá' },
  { value: 'REVIEW_DELETE', label: 'Xóa đánh giá' },
  { value: 'VOUCHER_CREATE', label: 'Tạo voucher' },
  { value: 'VOUCHER_UPDATE', label: 'Cập nhật voucher' },
  { value: 'VOUCHER_LOCK', label: 'Khóa voucher' },
  { value: 'VOUCHER_UNLOCK', label: 'Mở khóa voucher' },
  { value: 'CUSTOMER_LOCK', label: 'Khóa tài khoản khách' },
  { value: 'CUSTOMER_UNLOCK', label: 'Mở khóa tài khoản khách' },
  { value: 'STAFF_ROLE_GRANT', label: 'Cấp quyền nhân viên' },
  { value: 'STAFF_ROLE_REVOKE', label: 'Gỡ quyền nhân viên' },
  { value: 'SHIPPING_METHOD_CREATE', label: 'Thêm gói vận chuyển' },
  { value: 'SHIPPING_METHOD_UPDATE', label: 'Cập nhật gói vận chuyển' },
  { value: 'SETTINGS_UPDATE', label: 'Lưu cài đặt hệ thống' },
  { value: 'UPLOAD_ORPHAN_CLEANUP', label: 'Dọn ảnh không dùng' },
];

const ENTITY_META = {
  product: { label: 'Sản phẩm & Giá', badge: 'bg-rose-50 text-brand-700 border-rose-200' },
  combo: { label: 'Combo', badge: 'bg-rose-50 text-brand-700 border-rose-200' },
  order: { label: 'Đơn hàng', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  return: { label: 'Đổi trả', badge: 'bg-orange-50 text-orange-800 border-orange-200' },
  review: { label: 'Đánh giá', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  voucher: { label: 'Khuyến mãi', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  user: { label: 'Nhân viên / Khách', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  shipping_method: { label: 'Vận chuyển', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  settings: { label: 'Cài đặt', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  upload: { label: 'Tệp tải lên', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
};

const ACTION_META = {
  PRODUCT_CREATE: { label: 'Tạo sản phẩm', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  PRODUCT_UPDATE: { label: 'Cập nhật sản phẩm', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  PRODUCT_PRICE_UPDATE: { label: 'Đổi giá sản phẩm', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  PRODUCT_RESTOCK: { label: 'Điều chỉnh tồn kho', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  PRODUCT_DELETE: { label: 'Ngừng kinh doanh', tone: 'bg-red-50 text-red-700 border-red-200' },
  COMBO_CREATE: { label: 'Tạo combo', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  COMBO_UPDATE: { label: 'Sửa combo', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  ORDER_REFUND: { label: 'Hoàn tiền', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  RETURN_APPROVED: { label: 'Duyệt đổi trả', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  RETURN_REJECTED: { label: 'Từ chối đổi trả', tone: 'bg-red-50 text-red-700 border-red-200' },
  RETURN_REFUNDED: { label: 'Hoàn tiền đổi trả', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  RETURN_REPLACED: { label: 'Tạo đơn gửi bù', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  REVIEW_VISIBILITY: { label: 'Ẩn / hiện đánh giá', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  REVIEW_DELETE: { label: 'Xóa đánh giá', tone: 'bg-red-50 text-red-700 border-red-200' },
  VOUCHER_CREATE: { label: 'Tạo voucher', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  VOUCHER_UPDATE: { label: 'Cập nhật voucher', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  VOUCHER_LOCK: { label: 'Khóa voucher', tone: 'bg-red-50 text-red-700 border-red-200' },
  VOUCHER_UNLOCK: { label: 'Mở khóa voucher', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  CUSTOMER_LOCK: { label: 'Khóa khách hàng', tone: 'bg-red-50 text-red-700 border-red-200' },
  CUSTOMER_UNLOCK: { label: 'Mở khóa khách hàng', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  STAFF_ROLE_GRANT: { label: 'Cấp quyền nhân viên', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  STAFF_ROLE_REVOKE: { label: 'Gỡ quyền nhân viên', tone: 'bg-red-50 text-red-700 border-red-200' },
  SHIPPING_METHOD_CREATE: { label: 'Thêm gói vận chuyển', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  SHIPPING_METHOD_UPDATE: { label: 'Cập nhật vận chuyển', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  SETTINGS_UPDATE: { label: 'Cập nhật cài đặt', tone: 'bg-slate-100 text-slate-800 border-slate-300' },
  UPLOAD_ORPHAN_CLEANUP: { label: 'Dọn ảnh không dùng', tone: 'bg-teal-50 text-teal-700 border-teal-200' },
};

function getEntityMeta(entityType) {
  const key = String(entityType || '').toLowerCase();
  return ENTITY_META[key] || { label: entityType || 'Hệ thống', badge: 'bg-slate-100 text-slate-700 border-slate-200' };
}

function getActionMeta(action) {
  const key = String(action || '').toUpperCase();
  if (ACTION_META[key]) return ACTION_META[key];
  if (key.includes('DELETE') || key.includes('REVOKE') || key.includes('LOCK')) {
    return { label: action, tone: 'bg-red-50 text-red-700 border-red-200' };
  }
  if (key.includes('CREATE') || key.includes('GRANT') || key.includes('UNLOCK')) {
    return { label: action, tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  return { label: action || 'Thao tác', tone: 'bg-blue-50 text-blue-700 border-blue-200' };
}

function parseJsonSafe(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return String(raw);
  }
}

const FIELD_LABELS = {
  name: 'Tên', sku: 'Mã SKU', code: 'Mã', item_type: 'Loại', price: 'Giá bán', cost_price: 'Giá vốn', stock: 'Tồn kho',
  is_active: 'Đang bán / đang bật', delta: 'Số lượng thay đổi', reason: 'Lý do', is_locked: 'Bị khóa', role: 'Vai trò',
  is_manually_locked: 'Khóa tay', usage_limit: 'Tổng số lượt', per_user_limit: 'Lượt mỗi khách', min_order_value: 'Đơn tối thiểu',
  discount_type: 'Kiểu giảm', discount_value: 'Mức giảm', max_discount: 'Giảm tối đa', distribution_type: 'Cách phát mã',
  fee: 'Phí giao', zone: 'Khu vực', free_shipping_threshold: 'Miễn phí giao từ', max_freeship_discount: 'Giảm phí giao tối đa',
  estimated_days: 'Thời gian giao', delivery_max_days: 'Nhận đặt trước tối đa (ngày)', express_excluded_areas: 'Nơi chưa giao hỏa tốc',
  confirm_alert_hours: 'Báo đơn chờ xác nhận sau (giờ)', refund_amount: 'Số tiền hoàn', refund_reference: 'Mã giao dịch hoàn',
  admin_note: 'Ghi chú', items_changed: 'Đổi món trong combo', rating: 'Số sao', comment: 'Nội dung', older_than_hours: 'Ảnh cũ hơn (giờ)',
  scanned_count: 'Số ảnh đã xem', deleted_count: 'Số ảnh đã xóa', freed_bytes: 'Dung lượng giải phóng (byte)',
};
const MONEY_FIELDS = new Set(['price', 'cost_price', 'min_order_value', 'max_discount', 'fee', 'free_shipping_threshold', 'max_freeship_discount', 'refund_amount']);
const YES_NO_FIELDS = new Set(['is_active', 'is_locked', 'is_manually_locked', 'items_changed']);
const VALUE_LABELS = {
  customer: 'Khách hàng', staff: 'Nhân viên', percent: 'Phần trăm', fixed: 'Số tiền', CLAIMABLE: 'Khách tự lưu', MANUAL_CODE: 'Nhập mã',
  inner_city: 'Nội thành', outer_province: 'Ngoại tỉnh', gift: 'Quà tặng', box: 'Hộp quà', card: 'Thiệp', wrap: 'Kiểu gói',
};

function showValue(field, value) {
  if (value === null || value === undefined || value === '') return 'trống';
  if (YES_NO_FIELDS.has(field) || typeof value === 'boolean') return Number(value) ? 'Có' : 'Không';
  if (MONEY_FIELDS.has(field)) return formatVND(value);
  if (Array.isArray(value)) return value.join(', ') || 'trống';
  return typeof value === 'object' ? JSON.stringify(value) : VALUE_LABELS[value] || String(value);
}

function ChangeList({ beforeRaw, afterRaw }) {
  const before = parseJsonSafe(beforeRaw) || {};
  const after = parseJsonSafe(afterRaw) || {};
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => FIELD_LABELS[k] && JSON.stringify(before[k]) !== JSON.stringify(after[k])
  );
  if (!fields.length) return <p className="text-xs text-slate-600">Các thông tin chính không đổi (có thể chỉ sửa mô tả hoặc ảnh).</p>;
  return (
    <dl className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 text-xs">
      {fields.map((k) => (
        <div key={k} className="px-3 py-2 sm:flex gap-3">
          <dt className="sm:w-52 shrink-0 text-slate-600">{FIELD_LABELS[k]}</dt>
          <dd className="font-semibold text-slate-900 break-words min-w-0">
            {k in before && <span className="text-slate-500">{showValue(k, before[k])}</span>}
            {k in before && k in after && ' → '}
            {k in after && showValue(k, after[k])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function AuditLogTab({ reloadKey, onError }) {
  const [query, setQuery] = useState('');
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [expandedIds, setExpandedIds] = useState({});

  const q = useDebounced(query.trim(), 350);
  const params = { page, limit: 25 };
  if (q) params.q = q;
  if (entityType) params.entity_type = entityType;
  if (action) params.action = action;

  const { rows, pagination } = useAdminList('/admin/audit-logs', params, reloadKey, onError);

  const toggleExpand = (id) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetFilters = () => {
    setQuery('');
    setEntityType('');
    setAction('');
    setPage(1);
  };

  const hasFilters = Boolean(query || entityType || action);

  return (
    <div className="space-y-4">
      {/* Info & Filter Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2 text-slate-700">
            <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
            <span>
              Ghi nhận tự động các thay đổi nhạy cảm: <strong>giá và sản phẩm, combo, voucher, hoàn tiền, đổi trả, tài khoản, phí giao</strong>.
            </span>
          </div>
          {pagination && (
            <span className="font-semibold text-slate-500 tabular-nums">
              Tổng {pagination.total} bản ghi
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <label className="lg:col-span-5 relative block">
            <span className="sr-only">Tìm kiếm nhật ký quản trị</span>
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo mô tả, người thao tác, email, mã đối tượng..."
              className={`${fieldClass} !mt-0 pl-9`}
            />
          </label>

          <select
            aria-label="Lọc theo đối tượng"
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            className={`${fieldClass} !mt-0 lg:col-span-3`}
          >
            {ENTITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <select
            aria-label="Lọc theo hành động"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className={`${fieldClass} !mt-0 lg:col-span-3`}
          >
            {ACTION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <div className="lg:col-span-1 flex justify-end">
            <Button onClick={resetFilters} disabled={!hasFilters} className="w-full" aria-label="Đặt lại bộ lọc">
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="lg:hidden">Đặt lại</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Loading / Empty */}
      {!rows ? (
        <div className="bg-white rounded-2xl border border-slate-200">
          <Empty>Đang tải nhật ký quản trị...</Empty>
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200">
          <Empty>Chưa có bản ghi nhật ký nào khớp bộ lọc.</Empty>
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <ul className="md:hidden space-y-3">
            {rows.map((log) => {
              const entityMeta = getEntityMeta(log.entity_type);
              const actionMeta = getActionMeta(log.action);
              const expanded = Boolean(expandedIds[log.id]);
              const hasDiff = log.before_json !== null && log.before_json !== undefined || log.after_json !== null && log.after_json !== undefined;

              return (
                <li key={log.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${entityMeta.badge}`}>
                        {entityMeta.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${actionMeta.tone}`}>
                        {actionMeta.label}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">{formatDateTimeVN(log.created_at)}</span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900 leading-snug">
                    {log.summary || `${actionMeta.label} #${log.entity_id || ''}`}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="min-w-0 break-all">
                      <strong className="text-slate-800">{log.actor_name || 'Hệ thống'}</strong>
                      {log.actor_email ? ` (${log.actor_email})` : ''}
                    </span>
                    {log.entity_id !== null && log.entity_id !== undefined && String(log.entity_id) !== '' && (
                      <span className="font-mono text-slate-500">ID: {log.entity_id}</span>
                    )}
                  </div>

                  {hasDiff && (
                    <div className="pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggleExpand(log.id)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 text-brand-700 font-semibold hover:underline"
                      >
                        {expanded ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
                        {expanded ? 'Thu gọn thay đổi' : 'Xem thay đổi'}
                      </button>
                      {expanded && (
                        <div className="mt-2">
                          <ChangeList beforeRaw={log.before_json} afterRaw={log.after_json} />
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Desktop Table */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full min-w-[820px] text-xs text-left">
              <thead className="bg-slate-50 uppercase text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-3">Thời gian</th>
                  <th className="p-3">Người thực hiện</th>
                  <th className="p-3">Đối tượng &amp; Hành động</th>
                  <th className="p-3">Mô tả thay đổi</th>
                  <th className="p-3 text-right">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((log) => {
                  const entityMeta = getEntityMeta(log.entity_type);
                  const actionMeta = getActionMeta(log.action);
                  const expanded = Boolean(expandedIds[log.id]);
                  const hasDiff = (log.before_json !== null && log.before_json !== undefined) || (log.after_json !== null && log.after_json !== undefined);

                  return (
                    <React.Fragment key={log.id}>
                      <tr className="hover:bg-slate-50/70 align-top">
                        <td className="p-3 whitespace-nowrap text-slate-500 tabular-nums">
                          {formatDateTimeVN(log.created_at)}
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-900">{log.actor_name || 'Hệ thống'}</div>
                          {log.actor_email && <div className="text-[11px] text-slate-500 break-all">{log.actor_email}</div>}
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${entityMeta.badge}`}>
                              {entityMeta.label}
                              {log.entity_id !== null && log.entity_id !== undefined && String(log.entity_id) !== '' ? ` #${log.entity_id}` : ''}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${actionMeta.tone}`}>
                              {actionMeta.label}
                            </span>
                          </div>
                        </td>
                        <td className="p-3 text-slate-800 font-medium max-w-md">
                          {log.summary || `${actionMeta.label} #${log.entity_id || ''}`}
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          {hasDiff ? (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() => toggleExpand(log.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-brand-400 hover:text-brand-700 font-semibold transition"
                            >
                              {expanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> Thu gọn
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /> Xem thay đổi
                                </>
                              )}
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-slate-50/60">
                          <td colSpan={5} className="p-3.5">
                            <ChangeList beforeRaw={log.before_json} afterRaw={log.after_json} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Pager pagination={pagination} onPage={setPage} />
    </div>
  );
}
