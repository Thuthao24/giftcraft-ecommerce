import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import {
  Download,
  AlertTriangle,
  Plus,
  Eye,
  X,
  RefreshCw,
  PackagePlus,
  Pencil,
  EyeOff,
  CheckCircle2,
  ArrowDownCircle,
  ArrowUpCircle,
  Mail,
  Send,
  Loader2,
  Printer,
  Search,
  Truck,
  RotateCcw,
  CreditCard,
  Package,
  Gift,
  Calendar,
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import ProductImage from '../components/ProductImage';
import PrintOrderSlips from '../components/PrintOrderSlips';
import ReasonDialog from '../components/ReasonDialog';
import { Button, Empty, Field, Pager } from '../components/admin/ui';
import ProductDialog from '../components/admin/ProductDialog';
import AlertCenter from '../components/admin/AlertCenter';
import CombosTab from '../components/admin/CombosTab';
import CrmTab from '../components/admin/CrmTab';
import ReturnsTab, { faultyItems } from '../components/admin/ReturnsTab';
import ReviewsTab from '../components/admin/ReviewsTab';
import RulesTab from '../components/admin/RulesTab';
import SalesInsights from '../components/admin/SalesInsights';
import ShippingTab from '../components/admin/ShippingTab';
import VoucherTab from '../components/admin/VoucherTab';
import { useAuth } from '../context/AuthContext';
import { ADMIN_NAV_ITEMS, getAdminNavItems, resolveAdminTab, tabBadgeCounts } from '../utils/adminNav';
import {
  ORDER_STATUS_META,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  getRefundStatusMeta,
  getItemTypeMeta,
  getReturnStatusMeta,
  formatHubLabel,
  formatDateTimeVN,
} from '../utils/labels';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip);

const STOCK_REASON_PRESETS = [
  'Nhập lô hàng mới từ nhà cung cấp',
  'Kiểm kê điều chỉnh tồn kho thực tế',
  'Chuyển kho nội bộ',
  'Xuất hủy hàng lỗi / hư hỏng',
];

const CARRIER_OPTIONS = [
  { value: 'GHN', label: 'GHN (Giao Hàng Nhanh)' },
  { value: 'GHTK', label: 'GHTK (Giao Hàng Tiết Kiệm)' },
  { value: 'Viettel Post', label: 'Viettel Post' },
  { value: 'Ahamove', label: 'Ahamove (Hỏa tốc)' },
  { value: 'Nội bộ GiftCraft', label: 'Nội bộ GiftCraft (Shipper cửa hàng)' },
];

const DELIVERY_SLOT_OPTIONS = [
  { value: '', label: 'Tất cả khung giờ' },
  { value: '08:00-12:00', label: 'Sáng (08:00-12:00)' },
  { value: '13:00-17:00', label: 'Chiều (13:00-17:00)' },
  { value: '17:00-21:00', label: 'Tối (17:00-21:00)' },
  { value: 'Giờ hành chính (theo ĐVVC)', label: 'Giờ hành chính (Ngoại tỉnh)' },
];

const QUICK_ORDER_CHIPS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'urgent_today', label: 'Hỏa tốc hôm nay' },
  { key: 'hide_price', label: 'Đơn Ẩn giá' },
  { key: 'pending_refund', label: 'Chờ hoàn tiền VNPay' },
  { key: 'return_pending', label: 'Chờ nhận hàng hoàn' },
];

const STATUS_CHART_OPTIONS = { scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } } };

const CHIP_COUNT_KEYS = { pending_refund: 'pending_refund', return_pending: 'return_stock_pending' };

const STATUS_REASONS = {
  CANCELLED: ['Khách yêu cầu hủy', 'Hết hàng', 'Không liên lạc được với khách', 'Địa chỉ không giao được'],
  DELIVERY_FAILED: ['Không liên lạc được người nhận', 'Người nhận từ chối nhận', 'Sai địa chỉ', 'Hàng hư hỏng khi vận chuyển'],
};

function formatShortDate(dateStr) {
  if (!dateStr) return '—';
  const raw = String(dateStr).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-');
    return `${d}/${m}/${y}`;
  }
  return raw;
}

function resolveItemSku(item, productsById) {
  return item?.sku || item?.product_sku || productsById?.[item?.product_id]?.sku || '';
}

function resolveBoxPartSku(box, skuKey, idKey, productsById) {
  return box?.[skuKey] || productsById?.[box?.[idKey]]?.sku || '';
}

/**
 * Extract deduplicated physical restockable product lines from an order detail payload
 * (covers single items, custom gift box shells/cards/wraps/inner items, and combo inner items).
 */
function extractOrderRestockableItems(detail, productsById = {}) {
  const byProductId = new Map();
  const addLine = (productId, name, sku, qty, sourceLabel) => {
    const pid = Number(productId);
    const q = Number(qty || 0);
    if (!pid || q <= 0) return;
    if (byProductId.has(pid)) {
      const existing = byProductId.get(pid);
      existing.maxQty += q;
      existing.quantity += q;
      if (sourceLabel && !existing.sources.includes(sourceLabel)) {
        existing.sources.push(sourceLabel);
      }
    } else {
      byProductId.set(pid, {
        product_id: pid,
        name: name || productsById?.[pid]?.name || `Sản phẩm #${pid}`,
        sku: sku || productsById?.[pid]?.sku || '',
        maxQty: q,
        quantity: q,
        selected: true,
        sources: sourceLabel ? [sourceLabel] : [],
      });
    }
  };

  for (const it of detail?.items || []) {
    addLine(it.product_id, it.product_name, resolveItemSku(it, productsById), it.quantity, 'SP lẻ');
  }

  for (const b of detail?.gift_boxes || []) {
    const bQty = Number(b.quantity || 1);
    addLine(b.box_product_id, b.box_name, resolveBoxPartSku(b, 'box_sku', 'box_product_id', productsById), bQty, 'Vỏ hộp');
    if (b.card_product_id) {
      addLine(b.card_product_id, b.card_name, resolveBoxPartSku(b, 'card_sku', 'card_product_id', productsById), bQty, 'Thiệp');
    }
    if (b.wrap_product_id) {
      addLine(b.wrap_product_id, b.wrap_name, resolveBoxPartSku(b, 'wrap_sku', 'wrap_product_id', productsById), bQty, 'Gói quà');
    }
    for (const bi of b.items || []) {
      addLine(
        bi.product_id,
        bi.product_name,
        resolveItemSku(bi, productsById),
        Number(bi.quantity || 1) * bQty,
        'Trong hộp'
      );
    }
  }

  for (const c of detail?.combos || []) {
    const cQty = Number(c.quantity || 1);
    for (const ci of c.items || []) {
      addLine(
        ci.product_id,
        ci.product_name,
        resolveItemSku(ci, productsById),
        Number(ci.quantity || 1) * cQty,
        `Combo ${c.combo_name}`
      );
    }
  }

  return Array.from(byProductId.values());
}

export default function AdminDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const tab = resolveAdminTab(searchParams.get('tab'), user?.role);
  const setTab = (nextTab, extra = {}) => setSearchParams({ tab: nextTab, ...extra });
  const lowStockOnly = tab === 'products' && searchParams.get('view') === 'low-stock';
  const [actionCounts, setActionCounts] = useState({});
  const [reloadKey, setReloadKey] = useState(0);

  // FIX-01 & FIX-10: Shared real-data toggle & dashboard date basis
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [dateBasis, setDateBasis] = useState('completed'); // 'completed' | 'created'
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Core data states
  const [dash, setDash] = useState(null);
  const [orders, setOrders] = useState([]);
  const [orderPagination, setOrderPagination] = useState({ total: 0, page: 1, total_pages: 1 });
  const [orderPage, setOrderPage] = useState(1);
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderQuickChip, setOrderQuickChip] = useState('all'); // 'all' | 'urgent_today' | 'hide_price' | 'pending_refund' | 'return_pending'
  const [orderSearchInput, setOrderSearchInput] = useState('');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [orderSlotFilter, setOrderSlotFilter] = useState('');
  const [orderSort, setOrderSort] = useState('newest'); // 'newest' | 'delivery_asc'
  const [selectedOrderIds, setSelectedOrderIds] = useState([]);
  const [orderDetail, setOrderDetail] = useState(null);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);

  // Print slips modal state
  const [printSlipOrders, setPrintSlipOrders] = useState([]);
  const [printSlipMode, setPrintSlipMode] = useState('packing');
  const [printLoading, setPrintLoading] = useState(false);

  // Per-order Shipping modal (FIX-09)
  const [shippingModalOrder, setShippingModalOrder] = useState(null);
  const [shipCarrier, setShipCarrier] = useState('GHN');
  const [shipTrackingCode, setShipTrackingCode] = useState('');
  const [shipLocationNote, setShipLocationNote] = useState('');
  const [shipFormError, setShipFormError] = useState('');

  // Confirm destructive order status modal (DELIVERY_FAILED / CANCELLED)
  const [statusConfirmModal, setStatusConfirmModal] = useState(null); // { order, nextStatus }

  // FIX-05: Confirm return receipt & item-level restock modal for DELIVERY_FAILED
  const [returnReceiptModal, setReturnReceiptModal] = useState(null); // { order, items: [...] }
  const [returnReceiptNote, setReturnReceiptNote] = useState('');
  const [returnReceiptLoading, setReturnReceiptLoading] = useState(false);

  // FIX-10: Complete VNPay refund modal for PENDING_REFUND
  const [refundModalOrder, setRefundModalOrder] = useState(null);
  const [refundAmountActual, setRefundAmountActual] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [refundNote, setRefundNote] = useState('');

  // FIX-05: Returns tab Step 2 item-level restock & refund modal
  const [returnProcessModal, setReturnProcessModal] = useState(null); // { ret, orderDetail, items: [...] }
  const [returnRefundAmount, setReturnRefundAmount] = useState('');
  const [returnRefundRef, setReturnRefundRef] = useState('');
  const [returnAdminNote, setReturnAdminNote] = useState('');
  const [returnModalLoading, setReturnModalLoading] = useState(false);

  // Catalog, Combos, Inventory Logs, Vouchers, CRM, Returns, Reviews, Shipping, Rules
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [invLogs, setInvLogs] = useState([]);
  const [invLogPagination, setInvLogPagination] = useState({ total: 0, page: 1, limit: 25, total_pages: 1 });
  const [invFilterProductId, setInvFilterProductId] = useState('');
  const [invFilterDirection, setInvFilterDirection] = useState('');
  const [invFilterFrom, setInvFilterFrom] = useState('');
  const [invFilterTo, setInvFilterTo] = useState('');
  const [invLogPage, setInvLogPage] = useState(1);

  const [prodQuery, setProdQuery] = useState('');
  const [prodTypeFilter, setProdTypeFilter] = useState('');
  const [prodStatusFilter, setProdStatusFilter] = useState('active');

  // Product / Stock / Combo / SMTP Modals
  const [editingProd, setEditingProd] = useState(null);
  const [stockModalProd, setStockModalProd] = useState(null);
  const [stockDirection, setStockDirection] = useState('in');
  const [stockQty, setStockQty] = useState('10');
  const [stockReason, setStockReason] = useState(STOCK_REASON_PRESETS[0]);
  const [smtpModalOpen, setSmtpModalOpen] = useState(false);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState(null);
  const [smtpConfigured, setSmtpConfigured] = useState(null);

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [newCat, setNewCat] = useState({ name: '', slug: '', description: '' });
  const [newCatOpen, setNewCatOpen] = useState(false);
  const searchDebounceRef = useRef(null);
  const searchMountedRef = useRef(false);
  const invLogMountedRef = useRef(false);

  const productsById = useMemo(() => {
    const map = {};
    for (const p of products) {
      map[p.id] = p;
    }
    return map;
  }, [products]);

  // Debounce orders search input
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return undefined;
    }
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setOrderSearchQuery(orderSearchInput.trim());
      setOrderPage(1);
    }, 350);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [orderSearchInput]);

  const buildOrderParams = (overrides = {}) => {
    const chip = overrides.quickChip ?? orderQuickChip;
    const params = {
      page: overrides.orderPage ?? orderPage,
      limit: 30,
      include_simulated: (overrides.includeSimulated ?? includeSimulated) ? 1 : 0,
      sort: overrides.orderSort ?? orderSort,
    };
    const q = overrides.q ?? orderSearchQuery;
    if (q) params.q = q;
    const slot = overrides.slot ?? orderSlotFilter;
    if (slot) params.delivery_slot = slot;

    if (chip === 'urgent_today') {
      params.urgent_today = 1;
    } else if (chip === 'hide_price') {
      params.hide_price = 1;
    } else if (chip === 'pending_refund') {
      params.refund_status = 'PENDING_REFUND';
    } else if (chip === 'return_pending') {
      params.status = 'DELIVERY_FAILED';
      params.return_stock_pending = 1;
    }

    const st = overrides.status !== undefined ? overrides.status : orderStatusFilter;
    if (st && chip !== 'return_pending') {
      params.status = st;
    }
    return params;
  };

  const loadInventoryLogs = async (overrides = {}) => {
    try {
      const params = {
        page: overrides.page ?? invLogPage,
        limit: 25,
      };
      const pid = overrides.product_id !== undefined ? overrides.product_id : invFilterProductId;
      const dir = overrides.direction !== undefined ? overrides.direction : invFilterDirection;
      const f = overrides.from !== undefined ? overrides.from : invFilterFrom;
      const t = overrides.to !== undefined ? overrides.to : invFilterTo;
      if (pid) params.product_id = pid;
      if (dir) params.direction = dir;
      if (f) params.from = f;
      if (t) params.to = t;
      const res = await api.get('/admin/inventory-logs', { params });
      const rows = res.data.data || [];
      setInvLogs(rows);
      if (res.data.pagination) {
        setInvLogPagination(res.data.pagination);
      } else {
        setInvLogPagination({ total: rows.length, page: params.page, limit: 25, total_pages: 1 });
      }
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải nhật ký tồn kho.');
    }
  };

  // Loads only what the open tab shows; the other tabs load their own lists
  const loadAll = async (overrides = {}) => {
    const load = async (url, apply, params) => apply((await api.get(url, params ? { params } : undefined)).data);
    const requests = [load('/orders/admin/notifications', (d) => setActionCounts(d.data.action_counts || {}), { limit: 1 })];
    if (tab === 'dashboard') {
      const params = { include_simulated: includeSimulated ? 1 : 0, date_basis: dateBasis };
      const from = overrides.from ?? dateFrom;
      const to = overrides.to ?? dateTo;
      if (from) params.from = from;
      if (to) params.to = to;
      requests.push(load('/admin/analytics/dashboard', (d) => setDash(d.data), params));
    }
    if (tab === 'orders') {
      requests.push(
        load('/orders/admin/all', (d) => {
          setOrders(d.data || []);
          if (d.pagination) setOrderPagination(d.pagination);
        }, buildOrderParams())
      );
    }
    if (['orders', 'products', 'combos', 'returns'].includes(tab)) {
      requests.push(load('/admin/products', (d) => setProducts(d.data || []), { limit: 200 }));
    }
    if (['products', 'combos'].includes(tab)) {
      requests.push(load('/categories', (d) => setCategories(d.data || [])));
    }
    if (tab === 'products') requests.push(loadInventoryLogs());
    try {
      await Promise.all(requests);
    } catch (e) {
      setErr(e.response?.data?.message || 'Chưa tải được dữ liệu quản trị. Vui lòng thử lại.');
    }
  };

  const runAction = async (fn, successMsg) => {
    setErr('');
    setMsg('');
    try {
      await fn();
      if (successMsg) setMsg(successMsg);
      setReloadKey((k) => k + 1);
      window.dispatchEvent(new Event('giftcraft:refresh-admin-notifications'));
      await loadAll();
      return true;
    } catch (e) {
      setErr(e.response?.data?.message || 'Thao tác chưa thành công. Vui lòng thử lại.');
      return false;
    }
  };

  const orderIdParam = searchParams.get('orderId');

  useEffect(() => {
    if (!msg) return undefined;
    const timer = setTimeout(() => setMsg(''), 6000);
    return () => clearTimeout(timer);
  }, [msg]);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get('/auth/email-config-status')
      .then((res) => setSmtpConfigured(Boolean(res.data.data.smtp_configured)))
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [
    tab,
    orderPage,
    orderStatusFilter,
    orderQuickChip,
    orderSearchQuery,
    orderSlotFilter,
    orderSort,
    includeSimulated,
    dateBasis,
  ]);

  useEffect(() => {
    if (!invLogMountedRef.current) {
      invLogMountedRef.current = true;
      return;
    }
    loadInventoryLogs();
  }, [invLogPage]);

  useEffect(() => {
    if (orderIdParam && Number(orderIdParam) > 0) {
      openOrderDetail(Number(orderIdParam));
    }
  }, [orderIdParam]);

  // Clear batch selection when order filters change
  useEffect(() => {
    setSelectedOrderIds([]);
  }, [orderPage, orderStatusFilter, orderQuickChip, orderSearchQuery, orderSlotFilter, orderSort, includeSimulated]);

  const closeOrderDetail = () => {
    setOrderDetail(null);
    if (searchParams.get('orderId')) {
      setSearchParams({ tab });
    }
  };

  const openOrderDetail = async (id) => {
    setErr('');
    setOrderDetailLoading(true);
    try {
      const res = await api.get(`/orders/${id}`);
      setOrderDetail(res.data.data);
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải chi tiết đơn hàng.');
    } finally {
      setOrderDetailLoading(false);
    }
  };

  // Visible orders (client safety filter for 'return_pending' chip)
  const visibleOrders = useMemo(() => {
    if (orderQuickChip === 'return_pending') {
      return orders.filter((o) => o.status === 'DELIVERY_FAILED' && Number(o.return_stock_pending) === 1);
    }
    return orders;
  }, [orders, orderQuickChip]);

  // Multi-select checkboxes for batch printing
  const allVisibleSelected =
    visibleOrders.length > 0 && visibleOrders.every((o) => selectedOrderIds.includes(o.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(visibleOrders.map((o) => o.id));
    }
  };

  const toggleSelectOrder = (id) => {
    setSelectedOrderIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const openPrintForOrders = async (orderOrIds, mode = 'packing') => {
    setErr('');
    // If single already-loaded full detail object passed
    if (Array.isArray(orderOrIds) && orderOrIds.length > 0 && typeof orderOrIds[0] === 'object') {
      setPrintSlipMode(mode);
      setPrintSlipOrders(orderOrIds);
      return;
    }
    const ids = Array.isArray(orderOrIds) ? orderOrIds : [orderOrIds];
    if (ids.length === 0) return;
    setPrintLoading(true);
    try {
      const responses = await Promise.all(ids.map((id) => api.get(`/orders/${id}`)));
      const loaded = responses.map((r) => r.data.data).filter(Boolean);
      setPrintSlipMode(mode);
      setPrintSlipOrders(loaded);
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải dữ liệu chi tiết đơn để in phiếu.');
    } finally {
      setPrintLoading(false);
    }
  };

  // FIX-09: Per-order Shipping Modal handlers
  const openShippingModal = (order) => {
    setShippingModalOrder(order);
    setShipCarrier(order.carrier_name && CARRIER_OPTIONS.some((c) => c.value === order.carrier_name) ? order.carrier_name : 'GHN');
    setShipTrackingCode(order.tracking_code || '');
    setShipLocationNote('');
    setShipFormError('');
  };

  const submitShippingModal = async (e) => {
    e.preventDefault();
    if (!shippingModalOrder) return;
    const isInternal = shipCarrier === 'Nội bộ GiftCraft';
    const cleanCode = shipTrackingCode.trim();
    if (!isInternal && !cleanCode) {
      setShipFormError('Bắt buộc nhập mã vận đơn thực tế từ ĐVVC (chỉ miễn khi chọn "Nội bộ GiftCraft").');
      return;
    }
    const target = shippingModalOrder;
    setShipFormError('');
    await runAction(async () => {
      await api.patch(`/orders/admin/${target.id}/status`, {
        status: 'SHIPPING',
        carrier_name: shipCarrier,
        tracking_code: cleanCode,
        location_note:
          shipLocationNote.trim() ||
          `Đã bàn giao cho ${shipCarrier}${cleanCode ? ` (Mã vận đơn: ${cleanCode})` : ''}`,
      });
      setShippingModalOrder(null);
      if (orderDetail && orderDetail.id === target.id) {
        const refreshed = await api.get(`/orders/${target.id}`);
        setOrderDetail(refreshed.data.data);
      }
    }, `Đã bàn giao đơn ${target.order_code} cho ${shipCarrier}.`);
  };

  const updateOrderStatusSimple = (order, status, customNote = '') =>
    runAction(async () => {
      await api.patch(`/orders/admin/${order.id}/status`, {
        status,
        location_note: customNote.trim() || `Cập nhật trạng thái: ${getOrderStatusMeta(status).label}`,
      });
      if (orderDetail && orderDetail.id === order.id) {
        const refreshed = await api.get(`/orders/${order.id}`);
        setOrderDetail(refreshed.data.data);
      }
    }, `Đã cập nhật đơn ${order.order_code} sang "${getOrderStatusMeta(status).label}".`);

  const submitStatusConfirm = async (reason) => {
    const { order, nextStatus } = statusConfirmModal;
    await api.patch(`/orders/admin/${order.id}/status`, { status: nextStatus, reason, location_note: reason });
    setStatusConfirmModal(null);
    await runAction(async () => {
      if (orderDetail && orderDetail.id === order.id) {
        const refreshed = await api.get(`/orders/${order.id}`);
        setOrderDetail(refreshed.data.data);
      }
    }, `Đã cập nhật đơn ${order.order_code} sang "${getOrderStatusMeta(nextStatus).label}".`);
  };

  // FIX-05: Confirm return receipt modal for DELIVERY_FAILED
  const openReturnReceiptModal = async (order) => {
    setErr('');
    setReturnReceiptLoading(true);
    try {
      const detail =
        orderDetail && orderDetail.id === order.id
          ? orderDetail
          : (await api.get(`/orders/${order.id}`)).data.data;
      const items = extractOrderRestockableItems(detail, productsById);
      setReturnReceiptModal({ order: detail, items });
      setReturnReceiptNote('');
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải danh sách sản phẩm trong đơn để kiểm kho hoàn.');
    } finally {
      setReturnReceiptLoading(false);
    }
  };

  const submitReturnReceipt = async (e) => {
    e.preventDefault();
    if (!returnReceiptModal) return;
    const { order, items } = returnReceiptModal;
    const restockItems = items
      .filter((it) => it.selected && Number(it.quantity) > 0)
      .map((it) => ({
        product_id: it.product_id,
        quantity: Math.min(it.maxQty, Math.max(1, Math.trunc(Number(it.quantity)))),
      }));

    await runAction(async () => {
      await api.post(`/orders/admin/${order.id}/confirm-return-receipt`, {
        restock_items: restockItems,
        damaged_note: returnReceiptNote.trim(),
      });
      setReturnReceiptModal(null);
      if (orderDetail && orderDetail.id === order.id) {
        const refreshed = await api.get(`/orders/${order.id}`);
        setOrderDetail(refreshed.data.data);
      }
    }, `Đã xác nhận nhận hàng hoàn đơn ${order.order_code} (nhập lại kho ${restockItems.length} dòng sản phẩm nguyên vẹn).`);
  };

  // FIX-10: Complete VNPay refund modal
  const openRefundModal = (order) => {
    setRefundModalOrder(order);
    setRefundAmountActual(String(Number(order.total_amount || 0)));
    setRefundReference(order.refund_reference || '');
    setRefundNote('');
    setErr('');
  };

  const submitCompleteRefund = async (e) => {
    e.preventDefault();
    if (!refundModalOrder) return;
    const amt = Number(refundAmountActual);
    if (!Number.isFinite(amt) || amt <= 0) {
      setErr('Số tiền thực hoàn phải lớn hơn 0.');
      return;
    }
    if (!refundReference.trim()) {
      setErr('Vui lòng nhập mã giao dịch chuyển khoản / đối soát hoàn tiền.');
      return;
    }
    const target = refundModalOrder;
    await runAction(async () => {
      await api.post(`/orders/admin/${target.id}/complete-refund`, {
        refund_amount_actual: amt,
        refund_reference: refundReference.trim(),
        note: refundNote.trim(),
      });
      setRefundModalOrder(null);
      if (orderDetail && orderDetail.id === target.id) {
        const refreshed = await api.get(`/orders/${target.id}`);
        setOrderDetail(refreshed.data.data);
      }
    }, `Đã xác nhận hoàn tiền ${formatVND(amt)} cho đơn ${target.order_code} (Mã GD: ${refundReference.trim()}).`);
  };

  // FIX-05: Returns tab Step 2 (APPROVED -> REFUNDED) modal with item-level restock checklist
  const openReturnProcessModal = async (ret) => {
    setErr('');
    setReturnModalLoading(true);
    try {
      const res = await api.get(`/orders/${ret.order_id}`);
      const detail = res.data.data;
      // Units the customer reported as broken start unselected, so they are not restocked by accident
      const faulty = new Map(faultyItems(ret).map((f) => [Number(f.product_id), Number(f.quantity || 1)]));
      const items = extractOrderRestockableItems(detail, productsById).map((item) => {
        const good = item.maxQty - (faulty.get(item.product_id) || 0);
        return faulty.has(item.product_id) ? { ...item, selected: good > 0, quantity: Math.max(1, good), faulty: true } : item;
      });
      setReturnProcessModal({ ret, orderDetail: detail, items });
      setReturnRefundAmount(String(Number(ret.refund_amount || detail.total_amount || 0)));
      setReturnRefundRef(ret.refund_reference || '');
      setReturnAdminNote('Đã kiểm tra hàng hoàn và xử lý hoàn tiền cho khách.');
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải chi tiết đơn hàng cho yêu cầu đổi trả.');
    } finally {
      setReturnModalLoading(false);
    }
  };

  const submitReturnRefundModal = async (e) => {
    e.preventDefault();
    if (!returnProcessModal) return;
    const { ret, items } = returnProcessModal;
    const amt = Number(returnRefundAmount);
    const maxAmt = Number(ret.total_amount || returnProcessModal.orderDetail?.total_amount || 0);
    if (!Number.isFinite(amt) || amt <= 0 || (maxAmt > 0 && amt > maxAmt)) {
      setErr(`Số tiền hoàn phải trong khoảng 1đ – ${formatVND(maxAmt)}.`);
      return;
    }
    const restockItems = items
      .filter((it) => it.selected && Number(it.quantity) > 0)
      .map((it) => ({
        product_id: it.product_id,
        quantity: Math.min(it.maxQty, Math.max(1, Math.trunc(Number(it.quantity)))),
      }));

    await runAction(async () => {
      await api.patch(`/returns/admin/${ret.id}`, {
        status: 'REFUNDED',
        refund_amount: amt,
        refund_reference: returnRefundRef.trim(),
        admin_note: returnAdminNote.trim() || 'Đã kiểm hàng hoàn & hoàn tiền.',
        restock_items: restockItems,
      });
      setReturnProcessModal(null);
    }, `Đã hoàn tiền ${formatVND(amt)} cho yêu cầu #${ret.id} (nhập lại kho ${restockItems.length} sản phẩm nguyên vẹn).`);
  };

  // Stock adjustment modal
  const openStockModal = (prod) => {
    setStockModalProd(prod);
    setStockDirection('in');
    setStockQty('10');
    setStockReason(STOCK_REASON_PRESETS[0]);
    setErr('');
  };

  const submitStockAdjustment = (e) => {
    e.preventDefault();
    if (!stockModalProd) return;
    const rawQty = Math.trunc(Number(stockQty));
    if (!Number.isInteger(rawQty) || rawQty < 1) {
      setErr('Vui lòng nhập số lượng nguyên lớn hơn 0.');
      return;
    }
    const delta = stockDirection === 'in' ? rawQty : -rawQty;
    const nextStock = Number(stockModalProd.stock) + delta;
    if (nextStock < 0) {
      setErr(`Không thể xuất vượt quá tồn kho hiện tại (${stockModalProd.stock}).`);
      return;
    }
    const target = stockModalProd;
    runAction(async () => {
      await api.post(`/admin/products/${target.id}/restock`, {
        quantity: delta,
        reason: stockReason.trim() || (delta > 0 ? 'Nhập kho quản trị' : 'Điều chỉnh giảm tồn kho'),
      });
      setStockModalProd(null);
    }, `Đã ${delta > 0 ? `nhập thêm ${rawQty}` : `xuất giảm ${rawQty}`} sản phẩm ${target.sku} (tồn mới: ${nextStock}).`);
  };

  const expireUnpaidSweep = () =>
    runAction(async () => {
      const res = await api.post('/orders/admin/expire-unpaid');
      setMsg(res.data.message);
    });

  const toggleProductActive = (p) =>
    runAction(
      () => api.put(`/admin/products/${p.id}`, { is_active: p.is_active ? 0 : 1 }),
      `Đã ${p.is_active ? 'ẩn khỏi cửa hàng' : 'mở bán lại'} sản phẩm ${p.sku}.`
    );

  const createCategory = (e) => {
    e.preventDefault();
    runAction(async () => {
      await api.post('/admin/categories', newCat);
      setNewCat({ name: '', slug: '', description: '' });
      setNewCatOpen(false);
    }, 'Đã thêm danh mục sản phẩm mới.');
  };

  // FIX-01 & FIX-10: Export revenue CSV with include_simulated & date_basis
  const exportCsv = async () => {
    setErr('');
    try {
      const params = {
        include_simulated: includeSimulated ? 1 : 0,
        date_basis: dateBasis,
      };
      if (dateFrom) params.from = dateFrom;
      if (dateTo) params.to = dateTo;
      const res = await api.get('/admin/analytics/export-csv', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `giftcraft-revenue-report${includeSimulated ? '-all' : '-real'}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErr('Xuất báo cáo CSV thất bại.');
    }
  };

  // FIX-11: Export inventory logs CSV with active filters
  const exportInventoryLogsCsv = async () => {
    setErr('');
    try {
      const params = {};
      if (invFilterProductId) params.product_id = invFilterProductId;
      if (invFilterDirection) params.direction = invFilterDirection;
      if (invFilterFrom) params.from = invFilterFrom;
      if (invFilterTo) params.to = invFilterTo;
      const res = await api.get('/admin/inventory-logs/export-csv', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'giftcraft-inventory-logs.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErr(e.response?.data?.message || 'Xuất CSV kiểm kê kho thất bại.');
    }
  };

  const isLowStock = (p) =>
    Number(p.stock) <= Number(p.low_stock_threshold ?? (['box', 'card', 'wrap'].includes(p.item_type) ? 15 : 5));

  const filteredProducts = products.filter((p) => {
    if (lowStockOnly) return Number(p.is_active) && isLowStock(p);
    if (prodStatusFilter === 'active' && !Number(p.is_active)) return false;
    if (prodStatusFilter === 'inactive' && Number(p.is_active)) return false;
    if (prodTypeFilter && p.item_type !== prodTypeFilter) return false;
    if (prodQuery) {
      const kw = prodQuery.toLowerCase();
      return String(p.name).toLowerCase().includes(kw) || String(p.sku).toLowerCase().includes(kw);
    }
    return true;
  });

  const activeProductsCount = products.filter((p) => Number(p.is_active)).length;

  const chartData = dash
    ? {
        labels: (dash.orders_by_status || []).map((x) => getOrderStatusMeta(x.status).label),
        datasets: [
          {
            label: 'Số lượng đơn hàng',
            data: (dash.orders_by_status || []).map((x) => Number(x.count)),
            backgroundColor: '#e11d48',
            borderRadius: 6,
          },
        ],
      }
    : null;

  const previewNextStock = stockModalProd
    ? Number(stockModalProd.stock) +
      (stockDirection === 'in'
        ? Math.max(0, Math.trunc(Number(stockQty) || 0))
        : -Math.max(0, Math.trunc(Number(stockQty) || 0)))
    : 0;

  const runSmtpTest = async (e, sendEmail = false) => {
    if (e) e.preventDefault();
    if (smtpTesting) return;
    setSmtpTesting(true);
    setSmtpResult(null);
    try {
      const payload = sendEmail && smtpTestEmail.trim() ? { test_email: smtpTestEmail.trim() } : {};
      const res = await api.post('/auth/admin/test-smtp', payload);
      setSmtpResult({
        ok: true,
        message: res.data?.message || 'Kết nối Gmail SMTP thành công.',
        data: res.data?.data || null,
      });
      setSmtpConfigured(true);
    } catch (e2) {
      setSmtpResult({
        ok: false,
        message: e2.response?.data?.message || e2.message || 'Kiểm tra Gmail SMTP thất bại.',
      });
    } finally {
      setSmtpTesting(false);
    }
  };

  const tabBadges = tabBadgeCounts(actionCounts);
  const currentNavMeta = ADMIN_NAV_ITEMS.find((x) => x.key === tab) || ADMIN_NAV_ITEMS[0];

  const openOrderQueue = (chip) => {
    setOrderStatusFilter('');
    setOrderSlotFilter('');
    setOrderSearchInput('');
    setOrderSearchQuery('');
    setOrderQuickChip(chip);
    setOrderPage(1);
    setTab('orders');
  };
  const openAlert = (key) => {
    if (key === 'pending_refund') openOrderQueue('pending_refund');
    else if (key === 'returns') {
      if (!Number(actionCounts.returns) && Number(actionCounts.return_stock_pending)) openOrderQueue('return_pending');
      else setTab('returns');
    } else if (key === 'low_ratings') setTab('reviews', { rating: 'low' });
    else setTab('products', { view: 'low-stock' });
  };
  const simToggleControl = (
    <label className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer select-none text-xs font-semibold text-slate-700 hover:bg-slate-100 transition">
      <input
        type="checkbox"
        checked={includeSimulated}
        onChange={(e) => {
          setIncludeSimulated(e.target.checked);
          setOrderPage(1);
        }}
        className="w-4 h-4 rounded accent-brand-600"
      />
      <span>Bao gồm dữ liệu mẫu (mô phỏng)</span>
      <span
        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
          includeSimulated ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'
        }`}
      >
        {includeSimulated ? 'Đang bật mẫu' : 'Chỉ dữ liệu thật'}
      </span>
    </label>
  );

  // Dashboard summary helpers
  const summary = dash?.summary || {};
  const netProductRevenue = Number(summary.net_product_revenue ?? summary.realized_revenue ?? 0);
  const shippingCollected = Number(summary.shipping_collected ?? 0);
  const shippingSubsidyTotal = Number(summary.shipping_subsidy_total ?? 0);
  const grossProfit = Number(summary.gross_profit ?? 0);
  const estimatedCogs = Number(summary.estimated_cogs ?? 0);
  const actualRefundedAmount = Number(summary.actual_refunded_amount ?? summary.refunded_amount ?? 0);
  const pendingRefundCount = Number(summary.pending_refund_count ?? 0);
  const pendingRefundAmount = Number(summary.pending_refund_amount ?? 0);

  return (
    <div className="gc-admin max-w-7xl mx-auto px-3 sm:px-6 py-6 sm:py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{currentNavMeta.label}</h1>
          </div>
        </div>
        {isAdmin && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSmtpModalOpen(true);
              setSmtpResult(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition ${
              smtpConfigured
                ? 'bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
            }`}
          >
            <Mail className="w-4 h-4" aria-hidden="true" />
            <span>{smtpConfigured ? 'Gmail SMTP: Sẵn sàng' : 'Kiểm tra Gmail SMTP'}</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 shadow-sm transition"
          >
            <Download className="w-4 h-4" aria-hidden="true" /> Xuất báo cáo CSV
          </button>
        </div>
        )}
      </div>

      {/* Stays above open dialogs, otherwise their errors would be hidden */}
      {(err || msg) && (
        <div
          role={err ? 'alert' : 'status'}
          className={`fixed z-[80] left-3 right-3 bottom-20 md:left-auto md:right-5 md:bottom-5 md:max-w-md p-3.5 rounded-xl border shadow-lg text-sm font-medium flex items-start gap-2 ${
            err ? 'bg-red-50 border-red-300 text-red-800' : 'bg-emerald-50 border-emerald-300 text-emerald-800'
          }`}
        >
          {err ? <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />}
          <span className="flex-1 min-w-0 break-words">{err || msg}</span>
          <button type="button" aria-label="Đóng thông báo" onClick={() => { setErr(''); setMsg(''); }} className="p-1 -m-1 shrink-0">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Mobile & Tablet Horizontal Quick Pill Strip */}
      <div className="relative xl:hidden mb-5">
        <div className="flex overflow-x-auto no-scrollbar gap-2 text-xs font-semibold pb-1 pr-8">
          {getAdminNavItems(user?.role).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`px-3 py-2 rounded-xl border whitespace-nowrap shrink-0 transition ${
                tab === item.key
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              {item.shortLabel}
              {tabBadges[item.key] > 0 && (
                <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${tab === item.key ? 'bg-white text-slate-900' : 'bg-red-600 text-white'}`}>
                  {tabBadges[item.key]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 bottom-1 w-9 bg-gradient-to-l from-rose-50/95 via-rose-50/60 to-transparent"
        />
      </div>

      {/* ========================== DASHBOARD ========================== */}
      {tab === 'dashboard' && dash && (
        <div className="space-y-6">
          <AlertCenter counts={actionCounts} onOpen={openAlert} />
          {/* FIX-01 & FIX-10 Control Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              {simToggleControl}
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="dash-date-basis" className="font-semibold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                  <span>Mốc lọc ngày:</span>
                </label>
                <select
                  id="dash-date-basis"
                  value={dateBasis}
                  onChange={(e) => setDateBasis(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                >
                  <option value="completed">Theo ngày hoàn thành</option>
                  <option value="created">Theo ngày đặt đơn</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="dash-date-from" className="block font-semibold text-slate-600 mb-1">Từ ngày</label>
                <input
                  id="dash-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label htmlFor="dash-date-to" className="block font-semibold text-slate-600 mb-1">Đến ngày</label>
                <input
                  id="dash-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>
              <button
                type="button"
                onClick={() => loadAll({ from: dateFrom, to: dateTo })}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 min-h-[38px]"
              >
                Lọc báo cáo
              </button>
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  loadAll({ from: '', to: '' });
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 font-semibold hover:bg-slate-50 min-h-[38px]"
              >
                Đặt lại
              </button>
            </div>
          </div>

          {/* FIX-10: Standardized Accounting KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Doanh thu bán hàng thuần</div>
              <div className="text-lg sm:text-xl font-extrabold text-brand-700 mt-1 tabular-nums">
                {formatVND(netProductRevenue)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {summary.completed_orders ?? 0} đơn hoàn thành · Đã trừ voucher
              </div>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Phí vận chuyển thu hộ</div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {formatVND(shippingCollected)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Phí ship khách trả trên đơn hoàn thành
              </div>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-amber-200">
              <div className="text-xs font-semibold text-amber-700">Trợ giá Freeship</div>
              <div className="text-lg sm:text-xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {formatVND(shippingSubsidyTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Chi phí cửa hàng hỗ trợ miễn phí ship
              </div>
            </div>

            <div
              className={`bg-white p-4 sm:p-5 rounded-2xl border ${
                grossProfit < 0 ? 'border-red-300 bg-red-50/30' : 'border-emerald-200'
              }`}
            >
              <div
                className={`text-xs font-semibold ${
                  grossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                Lợi nhuận gộp thực tế
              </div>
              <div
                className={`text-lg sm:text-xl font-extrabold mt-1 tabular-nums ${
                  grossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {formatVND(grossProfit)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Đã trừ giá vốn ({formatVND(estimatedCogs)}) &amp; trợ giá ship ({formatVND(shippingSubsidyTotal)})
              </div>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Tiền thực hoàn</div>
              <div className="text-lg sm:text-xl font-extrabold text-teal-700 mt-1 tabular-nums">
                {formatVND(actualRefundedAmount)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Tổng tiền đã xác nhận hoàn trả cho khách
              </div>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Tổng số đơn hàng</div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {summary.total_orders ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Hoàn thành: {summary.completed_orders ?? 0} · Đã hủy: {summary.cancelled_orders ?? 0}
              </div>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-red-200">
              <div className="text-xs text-red-600 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Tồn kho dưới ngưỡng
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-red-700 mt-1 tabular-nums">
                {dash.low_stock_count} sản phẩm
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Theo ngưỡng riêng từng sản phẩm &amp; bao bì
              </div>
            </div>

            <div
              className={`p-4 sm:p-5 rounded-2xl border ${
                pendingRefundCount > 0 ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200'
              }`}
            >
              <div className={`text-xs font-semibold ${pendingRefundCount > 0 ? 'text-red-700' : 'text-slate-500'}`}>
                Chờ hoàn tiền VNPay
              </div>
              <div
                className={`text-lg sm:text-xl font-extrabold mt-1 tabular-nums ${
                  pendingRefundCount > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {pendingRefundCount} đơn
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-2">
                <span>{formatVND(pendingRefundAmount)}</span>
                {pendingRefundCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openOrderQueue('pending_refund')}
                    className="font-bold text-red-700 underline"
                  >
                    Xử lý ngay
                  </button>
                )}
              </div>
            </div>
          </div>

          <SalesInsights trend={dash.daily_trend || []} channelMix={dash.channel_mix || {}} summary={summary} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="min-w-0 bg-white p-5 rounded-2xl border border-slate-200">
              <h2 className="font-bold text-slate-900 mb-4">Thống kê đơn hàng theo trạng thái</h2>
              {chartData && <Bar data={chartData} options={STATUS_CHART_OPTIONS} />}
            </div>
            <div className="min-w-0 bg-white p-5 rounded-2xl border border-slate-200 space-y-5">
              <div>
                <h2 className="font-bold text-slate-900 mb-3">Top sản phẩm bán chạy</h2>
                <div className="space-y-1.5 text-xs">
                  {(dash.top_products || []).length === 0 ? (
                    <p className="text-slate-500">Chưa có dữ liệu đơn hoàn thành trong khoảng lọc này.</p>
                  ) : (
                    (dash.top_products || []).slice(0, 5).map((tp) => (
                      <div key={tp.product_id} className="flex justify-between gap-2 p-2.5 rounded-xl bg-slate-50">
                        <span className="font-medium text-slate-800 truncate">{tp.product_name}</span>
                        <span className="font-bold text-brand-700 shrink-0 tabular-nums">
                          Đã bán {tp.total_sold} · {formatVND(tp.revenue)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <div>
                <h2 className="font-bold text-slate-900 mb-3">Sản phẩm sắp hết hàng (Dưới ngưỡng tồn)</h2>
                <div className="space-y-2 text-sm max-h-64 overflow-y-auto pr-1">
                  {(dash.low_stock_products || []).length === 0 ? (
                    <p className="text-xs text-slate-500">Tất cả sản phẩm đều đang đủ tồn kho an toàn.</p>
                  ) : (
                    dash.low_stock_products.map((p) => (
                      <div key={p.id} className="flex justify-between items-center gap-2 p-2.5 rounded-xl bg-red-50/70 border border-red-100">
                        <div className="min-w-0">
                          <span className="font-semibold text-xs sm:text-sm text-slate-900 truncate block">
                            {p.sku} – {p.name}
                          </span>
                          <span className="text-xs text-red-700 font-bold">
                            Tồn: {p.stock} / Ngưỡng: {p.low_stock_threshold ?? 5}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openStockModal(p)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
                        >
                          <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" /> Nhập kho
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================== ORDERS ========================== */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {/* FIX-09: Search, Quick Priority Chips, Slot, Sort, Real-Data Toggle */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
            {/* Quick Priority Warehouse Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Bộ lọc nhanh vận hành kho">
                {QUICK_ORDER_CHIPS.map((chip) => {
                  const active = orderQuickChip === chip.key;
                  const isAlertChip = chip.key === 'pending_refund' || chip.key === 'return_pending';
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => {
                        setOrderQuickChip(chip.key);
                        if (chip.key === 'urgent_today') setOrderSort('delivery_asc');
                        if (chip.key !== 'all') setOrderStatusFilter('');
                        setOrderPage(1);
                      }}
                      className={`px-3 py-2 rounded-xl border font-semibold transition min-h-[36px] ${
                        active
                          ? isAlertChip
                            ? 'bg-red-600 text-white border-red-600 shadow-sm'
                            : 'bg-brand-600 text-white border-brand-600 shadow-sm'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {chip.label}
                      {Number(actionCounts[CHIP_COUNT_KEYS[chip.key]]) > 0 ? ` (${actionCounts[CHIP_COUNT_KEYS[chip.key]]})` : ''}
                    </button>
                  );
                })}
              </div>
              {simToggleControl}
            </div>

            {/* Search + Filters + Sort + Expire Sweep */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
              <div className="lg:col-span-4 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  value={orderSearchInput}
                  onChange={(e) => setOrderSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setOrderSearchQuery(orderSearchInput.trim());
                      setOrderPage(1);
                    }
                  }}
                  placeholder="Mã đơn, tên khách, SĐT, mã vận đơn..."
                  className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:border-brand-500"
                />
                {orderSearchInput && (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={() => {
                      setOrderSearchInput('');
                      setOrderSearchQuery('');
                      setOrderPage(1);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label="Lọc trạng thái đơn hàng"
                value={orderStatusFilter}
                disabled={orderQuickChip === 'return_pending'}
                onChange={(e) => {
                  setOrderStatusFilter(e.target.value);
                  setOrderPage(1);
                }}
                className="lg:col-span-2 px-3 py-2.5 rounded-xl border border-slate-300 bg-white disabled:opacity-50"
              >
                <option value="">Tất cả trạng thái</option>
                {Object.entries(ORDER_STATUS_META).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>

              <select
                aria-label="Lọc khung giờ hẹn giao"
                value={orderSlotFilter}
                onChange={(e) => {
                  setOrderSlotFilter(e.target.value);
                  setOrderPage(1);
                }}
                className="lg:col-span-2 px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
              >
                {DELIVERY_SLOT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>

              <select
                aria-label="Sắp xếp đơn hàng"
                value={orderSort}
                onChange={(e) => {
                  setOrderSort(e.target.value);
                  setOrderPage(1);
                }}
                className="lg:col-span-2 px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
              >
                <option value="newest">Mới nhất</option>
                <option value="delivery_asc">Giờ hẹn giao gấp nhất</option>
              </select>

              {isAdmin && (
                <button
                  type="button"
                  onClick={expireUnpaidSweep}
                  className="lg:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Hủy đơn quá hạn trả tiền
                </button>
              )}
            </div>
          </div>

          {/* Batch Print Bar when orders are selected */}
          {selectedOrderIds.length > 0 && (
            <div className="bg-slate-900 text-white px-4 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs shadow-md">
              <div className="font-bold">
                Đã chọn <span className="text-rose-400">{selectedOrderIds.length}</span> đơn hàng để in hàng loạt
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={printLoading}
                  onClick={() => openPrintForOrders(selectedOrderIds, 'packing')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 font-semibold disabled:opacity-50"
                >
                  {printLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" aria-hidden="true" />}
                  In hàng loạt Phiếu đóng gói
                </button>
                <button
                  type="button"
                  disabled={printLoading}
                  onClick={() => openPrintForOrders(selectedOrderIds, 'delivery')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold disabled:opacity-50"
                >
                  {printLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" aria-hidden="true" />}
                  In hàng loạt Phiếu giao hàng
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderIds([])}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
          )}

          {/* Orders Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="md:hidden px-3 py-2 bg-slate-50/90 border-b border-slate-100 text-[11px] font-medium text-slate-500 flex items-center justify-between">
              <span>Bảng danh sách đơn hàng ({visibleOrders.length})</span>
              <span>Vuốt ngang để xem cột Xử lý →</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm text-left">
                <thead className="bg-slate-50 text-xs uppercase text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="p-3 w-10">
                      <input
                        type="checkbox"
                        aria-label="Chọn tất cả đơn trên trang"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="w-4 h-4 rounded accent-brand-600"
                      />
                    </th>
                    <th className="p-3">Mã đơn &amp; Cờ kho</th>
                    <th className="p-3">Khách / Người nhận</th>
                    <th className="p-3">Lịch hẹn &amp; Thanh toán</th>
                    <th className="p-3">Tổng tiền</th>
                    <th className="p-3">Trạng thái</th>
                    <th className="p-3">Xử lý</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-xs text-slate-500">
                        Không có đơn hàng nào khớp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    visibleOrders.map((o) => {
                      const st = getOrderStatusMeta(o.status);
                      const pay = getPaymentStatusMeta(o.payment_status);
                      const isHidePrice = Boolean(Number(o.hide_price));
                      const isPendingRefund = o.refund_status === 'PENDING_REFUND';
                      const isReturnStockPending = o.status === 'DELIVERY_FAILED' && Number(o.return_stock_pending) === 1;
                      const isSelected = selectedOrderIds.includes(o.id);

                      return (
                        <tr key={o.id} className={isSelected ? 'bg-rose-50/40' : 'hover:bg-slate-50/60'}>
                          <td className="p-3 align-top">
                            <input
                              type="checkbox"
                              aria-label={`Chọn đơn ${o.order_code}`}
                              checked={isSelected}
                              onChange={() => toggleSelectOrder(o.id)}
                              className="w-4 h-4 mt-0.5 rounded accent-brand-600"
                            />
                          </td>
                          <td className="p-3 align-top">
                            <button
                              type="button"
                              onClick={() => openOrderDetail(o.id)}
                              className="inline-flex items-center gap-1.5 font-mono font-bold text-brand-700 hover:underline text-xs sm:text-sm"
                            >
                              <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {o.order_code}
                            </button>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {isHidePrice && (
                                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-extrabold">
                                  ẨN GIÁ
                                </span>
                              )}
                              {isPendingRefund && (
                                <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-300 text-[10px] font-bold">
                                  Chờ hoàn VNPay
                                </span>
                              )}
                              {isReturnStockPending && (
                                <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-300 text-[10px] font-bold">
                                  Chờ nhận hoàn
                                </span>
                              )}
                              {Boolean(Number(o.is_simulated)) && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-semibold">
                                  Mẫu
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3 align-top text-xs">
                            <div className="font-semibold text-slate-900">{o.recipient_name || o.customer_name}</div>
                            <div className="text-slate-500">{o.recipient_phone}</div>
                            {o.customer_name && o.customer_name !== o.recipient_name && (
                              <div className="text-[11px] text-slate-400">TK: {o.customer_name}</div>
                            )}
                          </td>
                          <td className="p-3 align-top text-xs whitespace-nowrap space-y-0.5">
                            <div>
                              <strong>{formatHubLabel(o.delivery_hub)}</strong> · {o.payment_method}
                            </div>
                            <div className={`font-semibold ${pay.className}`}>{pay.label}</div>
                            {(o.delivery_date || o.delivery_time_slot) && (
                              <div className="text-[11px] text-slate-600">
                                Hẹn: {formatShortDate(o.delivery_date)}
                                {o.delivery_time_slot ? ` · ${o.delivery_time_slot}` : ''}
                              </div>
                            )}
                            {o.tracking_code && (
                              <div className="text-[11px] font-mono text-indigo-700">
                                {o.carrier_name ? `${o.carrier_name}: ` : ''}{o.tracking_code}
                              </div>
                            )}
                          </td>
                          <td className="p-3 align-top font-bold text-brand-700 tabular-nums whitespace-nowrap">
                            {formatVND(o.total_amount)}
                          </td>
                          <td className="p-3 align-top">
                            <span className={`px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${st.badge}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="p-3 align-top">
                            <div className="flex gap-1.5 flex-wrap">
                              {o.status === 'PENDING_CONFIRMATION' && (
                                <button
                                  type="button"
                                  onClick={() => updateOrderStatusSimple(o, 'CONFIRMED')}
                                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                                >
                                  Xác nhận
                                </button>
                              )}
                              {o.status === 'CONFIRMED' && (
                                <button
                                  type="button"
                                  onClick={() => updateOrderStatusSimple(o, 'PACKING')}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
                                >
                                  Đóng gói
                                </button>
                              )}
                              {o.status === 'PACKING' && (
                                <button
                                  type="button"
                                  onClick={() => openShippingModal(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                                >
                                  <Truck className="w-3.5 h-3.5" aria-hidden="true" /> Giao ĐVVC
                                </button>
                              )}
                              {o.status === 'SHIPPING' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => updateOrderStatusSimple(o, 'COMPLETED')}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                                  >
                                    Hoàn thành
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setStatusConfirmModal({ order: o, nextStatus: 'DELIVERY_FAILED' });
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                                  >
                                    Giao thất bại
                                  </button>
                                </>
                              )}
                              {['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(o.status) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStatusConfirmModal({ order: o, nextStatus: 'CANCELLED' });
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 text-xs font-semibold hover:bg-red-100"
                                >
                                  Hủy &amp; Hoàn kho
                                </button>
                              )}
                              {isReturnStockPending && (
                                <button
                                  type="button"
                                  disabled={returnReceiptLoading}
                                  onClick={() => openReturnReceiptModal(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Xác nhận nhận hàng hoàn &amp; Nhập kho
                                </button>
                              )}
                              {isAdmin && isPendingRefund && (
                                <button
                                  type="button"
                                  onClick={() => openRefundModal(o)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                                >
                                  <CreditCard className="w-3.5 h-3.5" aria-hidden="true" /> Xác nhận đã hoàn tiền
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <Pager pagination={{ ...orderPagination, page: orderPage }} onPage={setOrderPage} />
        </div>
      )}

      {/* ========================== PRODUCTS & INVENTORY ========================== */}
      {tab === 'products' && (
        <div className="space-y-6">
          {isAdmin && (
            <div className="space-y-3">
              <div className="flex flex-wrap justify-end gap-2">
                <Button aria-expanded={newCatOpen} onClick={() => setNewCatOpen((open) => !open)}>Thêm danh mục</Button>
                <Button kind="primary" onClick={() => setEditingProd({})}><Plus className="w-4 h-4" aria-hidden="true" /> Thêm sản phẩm</Button>
              </div>
              {newCatOpen && (
                <form onSubmit={createCategory} className="bg-white p-4 rounded-2xl border border-slate-200 grid sm:grid-cols-4 gap-3 items-end">
                  <Field label="Tên danh mục *" required placeholder="Socola thủ công" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} />
                  <Field label="Đường dẫn (slug) *" required placeholder="socola-thu-cong" value={newCat.slug} onChange={(e) => setNewCat({ ...newCat, slug: e.target.value })} />
                  <Field label="Mô tả ngắn" value={newCat.description} onChange={(e) => setNewCat({ ...newCat, description: e.target.value })} />
                  <Button kind="primary" type="submit">Tạo danh mục</Button>
                </form>
              )}
            </div>
          )}

          {/* Product Search & Filter */}
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              aria-pressed={lowStockOnly}
              onClick={() => setTab('products', lowStockOnly ? {} : { view: 'low-stock' })}
              className={`min-h-[40px] px-3.5 rounded-xl border font-semibold ${lowStockOnly ? 'bg-red-600 border-red-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
            >
              Sắp hết hàng ({Number(actionCounts.low_stock || 0)})
            </button>
            <input
              aria-label="Tìm sản phẩm"
              value={prodQuery}
              onChange={(e) => setProdQuery(e.target.value)}
              placeholder="Tìm theo tên sản phẩm hoặc mã SKU..."
              className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white"
            />
            <select
              aria-label="Lọc theo phân loại"
              value={prodTypeFilter}
              onChange={(e) => setProdTypeFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
            >
              <option value="">Tất cả phân loại</option>
              <option value="gift">Quà tặng</option>
              <option value="box">Hộp quà</option>
              <option value="card">Thiệp chúc mừng</option>
              <option value="wrap">Kiểu gói quà</option>
            </select>
            <select
              aria-label="Lọc theo tình trạng bán"
              value={prodStatusFilter}
              onChange={(e) => setProdStatusFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
            >
              <option value="active">Đang kinh doanh ({activeProductsCount})</option>
              <option value="inactive">Đã ẩn / Ngừng bán ({products.length - activeProductsCount})</option>
              <option value="all">Tất cả ({products.length})</option>
            </select>
          </div>

          {/* Products Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto max-h-[560px] overflow-y-auto">
            <table className="w-full min-w-[760px] text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-3">Sản phẩm</th>
                  <th className="p-3">Phân loại</th>
                  <th className="p-3">{isAdmin ? 'Giá vốn / Giá bán' : 'Giá bán'}</th>
                  <th className="p-3">Tồn kho</th>
                  <th className="p-3">Trạng thái</th>
                  {isAdmin && <th className="p-3 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProducts.length === 0 && (
                  <tr>
                    <td colSpan={6}><Empty>{lowStockOnly ? 'Không có sản phẩm nào sắp hết.' : 'Không có sản phẩm nào khớp bộ lọc.'}</Empty></td>
                  </tr>
                )}
                {filteredProducts.map((p) => {
                  const typeMeta = getItemTypeMeta(p.item_type);
                  const threshold = Number(p.low_stock_threshold ?? (['box', 'card', 'wrap'].includes(p.item_type) ? 15 : 5));
                  const low = isLowStock(p);
                  const belowCost = isAdmin && Number(p.price) < Number(p.cost_price);

                  return (
                    <tr key={p.id} className={!p.is_active ? 'opacity-60 bg-slate-50/60' : 'hover:bg-slate-50/50'}>
                      <td className="p-3">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          <ProductImage src={p.image_url} alt={p.name} className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 line-clamp-1">{p.name}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {p.sku}
                              {p.dimensions ? ` · ${p.dimensions}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-semibold whitespace-nowrap ${typeMeta.badge}`}>
                          {typeMeta.label}
                          {p.item_type === 'box' ? ` · ${p.max_capacity} đv` : ` · ${p.capacity_units} đv`}
                        </span>
                      </td>
                      <td className="p-3 text-xs whitespace-nowrap tabular-nums">
                        {isAdmin && <div className="text-slate-600">Vốn: {formatVND(p.cost_price)}</div>}
                        <div className={`font-bold text-sm ${belowCost ? 'text-red-600' : 'text-brand-700'}`}>
                          {formatVND(p.price)}
                        </div>
                        {belowCost && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold">
                            Dưới giá vốn
                          </span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap tabular-nums">
                        <span className={`font-extrabold text-sm ${low ? 'text-red-600' : 'text-slate-800'}`}>
                          {p.stock}
                        </span>
                        <span className="text-[11px] text-slate-400 ml-1">báo khi còn {threshold}</span>
                        {low && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-50 text-red-600 text-[10px] font-bold">
                            Thấp
                          </span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        {p.is_active ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                            Đang bán
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-full">
                            Đã ẩn
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                      <td className="p-3">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditingProd(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 text-xs font-semibold transition"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => openStockModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold transition"
                          >
                            <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" /> Điều chỉnh kho
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleProductActive(p)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                              p.is_active
                                ? 'bg-red-50 text-red-700 hover:bg-red-100'
                                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {p.is_active ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" /> Ẩn
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" /> Mở bán
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* FIX-11: Inventory Audit Trail with Filter Bar, Pagination & CSV Export */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900">
                  Nhật ký nhập / xuất tồn kho ({invLogPagination.total || invLogs.length} bản ghi)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Lọc theo sản phẩm, chiều nhập/xuất, khoảng ngày và xuất file CSV phục vụ kiểm kê.
                </p>
              </div>
              <button
                type="button"
                onClick={exportInventoryLogsCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" /> Xuất CSV kiểm kê
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3 rounded-xl border border-slate-200/80">
              <div className="lg:col-span-4">
                <label className="block font-semibold text-slate-600 mb-1">Sản phẩm</label>
                <select
                  value={invFilterProductId}
                  onChange={(e) => setInvFilterProductId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Tất cả sản phẩm</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} – {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Chiều biến động</label>
                <select
                  value={invFilterDirection}
                  onChange={(e) => setInvFilterDirection(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Tất cả</option>
                  <option value="in">Nhập kho (+)</option>
                  <option value="out">Xuất / Giảm (-)</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Từ ngày</label>
                <input
                  type="date"
                  value={invFilterFrom}
                  onChange={(e) => setInvFilterFrom(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Đến ngày</label>
                <input
                  type="date"
                  value={invFilterTo}
                  onChange={(e) => setInvFilterTo(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div className="lg:col-span-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setInvLogPage(1);
                    loadInventoryLogs({ page: 1 });
                  }}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800"
                >
                  Lọc
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvFilterProductId('');
                    setInvFilterDirection('');
                    setInvFilterFrom('');
                    setInvFilterTo('');
                    setInvLogPage(1);
                    loadInventoryLogs({ product_id: '', direction: '', from: '', to: '', page: 1 });
                  }}
                  className="py-2 px-2.5 rounded-lg border border-slate-300 bg-white font-semibold hover:bg-slate-100"
                >
                  Đặt lại
                </button>
              </div>
            </div>

            {invLogs.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">Không tìm thấy biến động kho phù hợp với bộ lọc.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-xs text-left">
                  <thead className="bg-slate-50 uppercase text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">Thời gian</th>
                      <th className="p-2.5">Sản phẩm</th>
                      <th className="p-2.5">Biến động</th>
                      <th className="p-2.5">Lý do</th>
                      <th className="p-2.5">Người thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50/60">
                        <td className="p-2.5 whitespace-nowrap text-slate-500 tabular-nums">
                          {formatDateTimeVN(l.created_at)}
                        </td>
                        <td className="p-2.5">
                          <strong className="font-mono text-slate-900">{l.sku}</strong> – {l.product_name}
                        </td>
                        <td className="p-2.5 whitespace-nowrap font-extrabold tabular-nums">
                          <span className={Number(l.change_qty) >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                            {Number(l.change_qty) > 0 ? `+${l.change_qty}` : l.change_qty}
                          </span>
                        </td>
                        <td className="p-2.5 text-slate-700">
                          {l.reason}
                          {l.ref_order_id && (
                            <button
                              type="button"
                              onClick={() => openOrderDetail(l.ref_order_id)}
                              className="ml-1.5 text-brand-700 font-semibold hover:underline"
                            >
                              (Đơn {l.ref_order_code || `#${l.ref_order_id}`})
                            </button>
                          )}
                        </td>
                        <td className="p-2.5 whitespace-nowrap text-slate-600">
                          {l.actor_name || 'Hệ thống'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <Pager pagination={{ ...invLogPagination, page: invLogPage }} onPage={setInvLogPage} />
          </div>
        </div>
      )}

      {tab === 'combos' && (
        <CombosTab products={products} reloadKey={reloadKey} runAction={runAction} onError={setErr} onEditProduct={setEditingProd} />
      )}
      {tab === 'vouchers' && <VoucherTab reloadKey={reloadKey} runAction={runAction} onError={setErr} />}
      {tab === 'crm' && (
        <CrmTab includeSimulated={includeSimulated} simToggle={simToggleControl} reloadKey={reloadKey} runAction={runAction} onError={setErr} onOpenOrder={openOrderDetail} />
      )}
      {tab === 'shipping' && <ShippingTab reloadKey={reloadKey} runAction={runAction} onError={setErr} />}
      {tab === 'rules' && <RulesTab reloadKey={reloadKey} runAction={runAction} onError={setErr} />}
      {tab === 'reviews' && (
        <ReviewsTab
          initialLowRating={searchParams.get('rating') === 'low'}
          includeSimulated={includeSimulated}
          simToggle={simToggleControl}
          isAdmin={isAdmin}
          reloadKey={reloadKey}
          runAction={runAction}
          onError={setErr}
          onOpenOrder={openOrderDetail}
        />
      )}
      {tab === 'returns' && (
        <ReturnsTab
          includeSimulated={includeSimulated}
          simToggle={simToggleControl}
          reloadKey={reloadKey}
          runAction={runAction}
          onError={setErr}
          onOpenOrder={openOrderDetail}
          onRefund={openReturnProcessModal}
          refundLoading={returnModalLoading}
        />
      )}

      {/* ========================== MODAL: ORDER DETAIL (FIX-09) ========================== */}
      {(orderDetail || orderDetailLoading) && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết đơn hàng"
        >
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 text-xs shadow-xl border border-slate-200">
            {orderDetailLoading && !orderDetail ? (
              <div className="py-12 flex items-center justify-center gap-2 text-slate-600">
                <Loader2 className="w-5 h-5 animate-spin text-brand-600" /> Đang tải chi tiết đơn hàng...
              </div>
            ) : (
              orderDetail && (
                <>
                  {/* Modal Header */}
                  <div className="flex flex-wrap justify-between items-start gap-2 border-b border-slate-200 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-900 font-mono">
                          Đơn {orderDetail.order_code}
                        </h3>
                        <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${getOrderStatusMeta(orderDetail.status).badge}`}>
                          {getOrderStatusMeta(orderDetail.status).label}
                        </span>
                        {orderDetail.refund_status && orderDetail.refund_status !== 'NONE' && (
                          <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${getRefundStatusMeta(orderDetail.refund_status).badge}`}>
                            {getRefundStatusMeta(orderDetail.refund_status).label}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Đặt lúc: {formatDateTimeVN(orderDetail.created_at)}
                        {orderDetail.completed_at ? ` · Hoàn thành: ${formatDateTimeVN(orderDetail.completed_at)}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openPrintForOrders([orderDetail], 'packing')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800"
                      >
                        <Printer className="w-3.5 h-3.5" aria-hidden="true" /> In Phiếu đóng gói
                      </button>
                      <button
                        type="button"
                        onClick={() => openPrintForOrders([orderDetail], 'delivery')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700"
                      >
                        <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                        In Phiếu giao hàng{Number(orderDetail.hide_price) === 1 ? ' (Ẩn giá)' : ''}
                      </button>
                      <button
                        type="button"
                        aria-label="Đóng chi tiết đơn"
                        onClick={closeOrderDetail}
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* CRITICAL: HIDE PRICE RED BANNER */}
                  {Boolean(Number(orderDetail.hide_price)) && (
                    <div className="p-3.5 rounded-xl bg-red-600 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2.5 shadow-sm">
                      <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
                      <span>ĐƠN ẨN GIÁ — TUYỆT ĐỐI KHÔNG IN GIÁ TIỀN LÊN PHIẾU GIAO</span>
                    </div>
                  )}

                  {/* Recipient, Sender, Schedule, Note & Payment Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/80">
                    <div className="space-y-1.5">
                      <div>
                        <strong className="text-slate-700">Người nhận:</strong>{' '}
                        <span className="font-bold text-slate-900">{orderDetail.recipient_name}</span> ({orderDetail.recipient_phone})
                      </div>
                      <div>
                        <strong className="text-slate-700">Địa chỉ giao:</strong> {orderDetail.shipping_address}
                      </div>
                      {(Number(orderDetail.is_gift_for_other) === 1 || orderDetail.sender_name || orderDetail.sender_phone) && (
                        <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-brand-700 font-semibold">
                          Gửi tặng người khác · Người gửi: {orderDetail.sender_name || 'Khách đặt hàng'}
                          {orderDetail.sender_phone ? ` (${orderDetail.sender_phone})` : ''}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div>
                        <strong className="text-slate-700">Khu vực &amp; Gói ship:</strong>{' '}
                        {formatHubLabel(orderDetail.delivery_hub)} · {orderDetail.shipping_method_name || 'Tiêu chuẩn'}
                      </div>
                      <div>
                        <strong className="text-slate-700">Lịch hẹn giao:</strong>{' '}
                        <span className="font-bold text-brand-700">
                          {formatShortDate(orderDetail.delivery_date)}
                          {orderDetail.delivery_time_slot ? ` (${orderDetail.delivery_time_slot})` : ''}
                        </span>
                      </div>
                      <div>
                        <strong className="text-slate-700">Thanh toán:</strong> {orderDetail.payment_method} (
                        <span className={`font-semibold ${getPaymentStatusMeta(orderDetail.payment_status).className}`}>
                          {getPaymentStatusMeta(orderDetail.payment_status).label}
                        </span>
                        )
                      </div>
                      <div>
                        <strong className="text-slate-700">Vận đơn:</strong>{' '}
                        {orderDetail.carrier_name || 'Chưa gán'}
                        {orderDetail.tracking_code ? ` · ${orderDetail.tracking_code}` : ' · Chưa có mã'}
                      </div>
                    </div>

                    {orderDetail.delivery_note && (
                      <div className="sm:col-span-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                        <strong>Ghi chú giao hàng:</strong> {orderDetail.delivery_note}
                      </div>
                    )}

                    {(orderDetail.refund_status === 'PENDING_REFUND' || orderDetail.refund_status === 'REFUNDED') && (
                      <div className="sm:col-span-2 p-2.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong>Đối soát hoàn tiền:</strong> {getRefundStatusMeta(orderDetail.refund_status).label}
                          {Number(orderDetail.refund_amount_actual) > 0 && (
                            <> · Thực hoàn: <strong>{formatVND(orderDetail.refund_amount_actual)}</strong></>
                          )}
                          {orderDetail.refund_reference && (
                            <> · Mã GD: <span className="font-mono font-bold">{orderDetail.refund_reference}</span></>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Quick Fulfillment Actions inside Modal */}
                  {(orderDetail.status === 'PACKING' ||
                    (orderDetail.status === 'DELIVERY_FAILED' && Number(orderDetail.return_stock_pending) === 1) ||
                    (isAdmin && orderDetail.refund_status === 'PENDING_REFUND')) && (
                    <div className="flex flex-wrap gap-2">
                      {orderDetail.status === 'PACKING' && (
                        <button
                          type="button"
                          onClick={() => openShippingModal(orderDetail)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
                        >
                          <Truck className="w-4 h-4" aria-hidden="true" /> Giao ĐVVC
                        </button>
                      )}
                      {orderDetail.status === 'DELIVERY_FAILED' && Number(orderDetail.return_stock_pending) === 1 && (
                        <button
                          type="button"
                          onClick={() => openReturnReceiptModal(orderDetail)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-600 text-white font-semibold hover:bg-orange-700"
                        >
                          <RotateCcw className="w-4 h-4" aria-hidden="true" /> Xác nhận nhận hàng hoàn &amp; Nhập kho
                        </button>
                      )}
                      {isAdmin && orderDetail.refund_status === 'PENDING_REFUND' && (
                        <button
                          type="button"
                          onClick={() => openRefundModal(orderDetail)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white font-semibold hover:bg-red-700"
                        >
                          <CreditCard className="w-4 h-4" aria-hidden="true" /> Xác nhận đã hoàn tiền
                        </button>
                      )}
                    </div>
                  )}

                  {/* Full Packing Breakdown */}
                  <div className="space-y-3">
                    <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Package className="w-4 h-4 text-brand-600" aria-hidden="true" />
                      <span>Chi tiết sản phẩm &amp; đóng gói</span>
                    </div>

                    {/* Custom Gift Boxes */}
                    {(orderDetail.gift_boxes || []).map((b, idx) => {
                      const boxSku = resolveBoxPartSku(b, 'box_sku', 'box_product_id', productsById);
                      const cardSku = resolveBoxPartSku(b, 'card_sku', 'card_product_id', productsById);
                      const wrapSku = resolveBoxPartSku(b, 'wrap_sku', 'wrap_product_id', productsById);
                      const bQty = Number(b.quantity || 1);
                      return (
                        <div key={b.id || idx} className="rounded-xl border border-rose-200 bg-rose-50/40 p-3.5 space-y-2">
                          <div className="flex flex-wrap justify-between items-center gap-2 border-b border-rose-200/70 pb-2">
                            <div className="font-bold text-brand-700 flex items-center gap-1.5">
                              <Gift className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>
                                {/^hộp\b/i.test(String(b.box_name || '').trim()) ? b.box_name : `Hộp ${b.box_name}`}
                                {boxSku && <span className="ml-1.5 font-mono text-[11px] text-slate-600">[{boxSku}]</span>}
                                {' '}× {bQty}
                              </span>
                            </div>
                            <span className="font-extrabold text-slate-900 tabular-nums">
                              {formatVND(Number(b.total_box_price) * bQty)}
                            </span>
                          </div>

                          <div className="space-y-1 pl-2">
                            <div className="text-[11px] font-bold text-slate-600">Món quà bên trong hộp:</div>
                            {(b.items || []).map((bi, biIdx) => {
                              const sku = resolveItemSku(bi, productsById);
                              return (
                                <div key={bi.id || biIdx} className="flex justify-between gap-2 text-slate-800">
                                  <span>
                                    • {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                    {bi.product_name}
                                  </span>
                                  <span className="font-semibold shrink-0 tabular-nums">
                                    ×{bi.quantity}
                                    {bQty > 1 ? ` (Tổng ${Number(bi.quantity) * bQty})` : ''}
                                  </span>
                                </div>
                              );
                            })}
                          </div>

                          <div className="grid sm:grid-cols-2 gap-1.5 pt-2 border-t border-rose-200/60 text-[11px]">
                            <div>
                              <strong>Thiệp:</strong>{' '}
                              {b.card_name ? (
                                <>
                                  {cardSku && <span className="font-mono text-slate-600">[{cardSku}] </span>}
                                  {b.card_name} ({formatVND(b.card_fee)})
                                </>
                              ) : (
                                <span className="text-slate-500">Không chọn thiệp</span>
                              )}
                            </div>
                            <div>
                              <strong>Kiểu gói:</strong>{' '}
                              {b.wrap_name ? (
                                <>
                                  {wrapSku && <span className="font-mono text-slate-600">[{wrapSku}] </span>}
                                  {b.wrap_name} ({formatVND(b.wrap_fee)})
                                </>
                              ) : (
                                <span className="text-slate-500">Gói tiêu chuẩn</span>
                              )}
                            </div>
                          </div>

                          {b.card_message && String(b.card_message).trim() && (
                            <div className="p-2.5 rounded-lg bg-white border-2 border-dashed border-brand-400">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-brand-700">
                                Lời chúc ghi trên thiệp (Nguyên văn):
                              </div>
                              <div className="mt-1 text-sm font-semibold text-slate-900 whitespace-pre-wrap">
                                “{b.card_message}”
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Combos */}
                    {(orderDetail.combos || []).map((c, idx) => {
                      const cQty = Number(c.quantity || 1);
                      return (
                        <div key={c.id || idx} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2">
                          <div className="flex flex-wrap justify-between items-center gap-2 border-b border-amber-200/70 pb-2">
                            <span className="font-bold text-amber-900">
                              {/^combo\b/i.test(String(c.combo_name || '').trim()) ? c.combo_name : `Combo ${c.combo_name}`} × {cQty}
                            </span>
                            <span className="font-extrabold text-slate-900 tabular-nums">{formatVND(c.line_total)}</span>
                          </div>
                          <div className="space-y-1 pl-2">
                            <div className="text-[11px] font-bold text-slate-600">Thành phần Combo:</div>
                            {(c.items || []).map((ci, ciIdx) => {
                              const sku = resolveItemSku(ci, productsById);
                              return (
                                <div key={ci.id || ciIdx} className="flex justify-between gap-2 text-slate-800">
                                  <span>
                                    • {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                    {ci.product_name}
                                  </span>
                                  <span className="font-semibold shrink-0 tabular-nums">
                                    ×{ci.quantity}
                                    {cQty > 1 ? ` (Tổng ${Number(ci.quantity) * cQty})` : ''}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                          {c.card_message && String(c.card_message).trim() && (
                            <div className="p-2.5 rounded-lg bg-white border-2 border-dashed border-amber-500">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                                Lời chúc kèm Combo (Nguyên văn):
                              </div>
                              <div className="mt-1 text-sm font-semibold text-slate-900 whitespace-pre-wrap">
                                “{c.card_message}”
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Single Items */}
                    {(orderDetail.items || []).length > 0 && (
                      <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                        <div className="font-bold text-slate-800 pb-1 border-b border-slate-100">Sản phẩm lẻ</div>
                        {orderDetail.items.map((i) => {
                          const sku = resolveItemSku(i, productsById);
                          return (
                            <div key={i.id} className="flex justify-between gap-2">
                              <span>
                                {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                {i.product_name} × {i.quantity}
                              </span>
                              <span className="font-semibold tabular-nums">{formatVND(i.line_total)}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Financial Summary */}
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 tabular-nums">
                      <div className="flex justify-between text-slate-600">
                        <span>Tạm tính hàng hóa:</span>
                        <span>{formatVND(orderDetail.subtotal)}</span>
                      </div>
                      {Number(orderDetail.discount_amount) > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Giảm giá{orderDetail.voucher_code ? ` (${orderDetail.voucher_code})` : ''}:</span>
                          <span>-{formatVND(orderDetail.discount_amount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-600">
                        <span>Phí vận chuyển thu khách:</span>
                        <span>{formatVND(orderDetail.shipping_fee)}</span>
                      </div>
                      {isAdmin && Number(orderDetail.shipping_subsidy) > 0 && (
                        <div className="flex justify-between text-amber-700">
                          <span>Trợ giá Freeship (chi phí shop):</span>
                          <span>{formatVND(orderDetail.shipping_subsidy)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-sm text-brand-700 pt-1.5 border-t border-slate-200">
                        <span>Tổng cộng đơn hàng:</span>
                        <span>{formatVND(orderDetail.total_amount)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Return requests linked to this order */}
                  {(orderDetail.return_requests || []).length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-200 pt-3">
                      <div className="font-bold text-slate-900">Yêu cầu đổi trả / Khiếu nại liên quan:</div>
                      {orderDetail.return_requests.map((rr) => {
                        const rmeta = getReturnStatusMeta(rr.status);
                        return (
                          <div key={rr.id} className="p-2.5 rounded-xl bg-orange-50/70 border border-orange-200 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900">#{rr.id} ({rr.request_type})</span>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${rmeta.badge}`}>
                                {rmeta.label}
                              </span>
                              <span className="text-slate-600 tabular-nums">Hoàn: {formatVND(rr.refund_amount)}</span>
                            </div>
                            <div className="text-slate-700">Lý do: {rr.reason}</div>
                            {rr.admin_note && <div className="text-slate-500">Ghi chú xử lý: {rr.admin_note}</div>}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Timeline */}
                  <div className="space-y-1 border-t border-slate-200 pt-3">
                    <div className="font-bold text-slate-900">Lịch sử trạng thái:</div>
                    {(orderDetail.timeline || []).map((t) => (
                      <div key={t.id} className="text-slate-600">
                        • <strong>{getOrderStatusMeta(t.status).label}</strong>: {t.location_note} ({formatDateTimeVN(t.created_at)})
                      </div>
                    ))}
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}

      {/* ========================== MODAL: PER-ORDER SHIPPING (FIX-09) ========================== */}
      {shippingModalOrder && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Bàn giao đơn vị vận chuyển"
        >
          <form onSubmit={submitShippingModal} className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                  Bàn giao ĐVVC — {shippingModalOrder.order_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Nhập thông tin vận đơn thực tế riêng cho đơn hàng này.
                </p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setShippingModalOrder(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div><strong>Người nhận:</strong> {shippingModalOrder.recipient_name} ({shippingModalOrder.recipient_phone})</div>
              <div><strong>Địa chỉ:</strong> {shippingModalOrder.shipping_address}</div>
              <div><strong>Khu vực:</strong> {formatHubLabel(shippingModalOrder.delivery_hub)} · {shippingModalOrder.shipping_method_name}</div>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="ship-carrier-select" className="block font-semibold text-slate-700 mb-1">
                  Đơn vị vận chuyển *
                </label>
                <select
                  id="ship-carrier-select"
                  value={shipCarrier}
                  onChange={(e) => {
                    setShipCarrier(e.target.value);
                    setShipFormError('');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  {CARRIER_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ship-tracking-input" className="block font-semibold text-slate-700 mb-1">
                  Mã vận đơn thực tế {shipCarrier === 'Nội bộ GiftCraft' ? '(không bắt buộc)' : '*'}
                </label>
                <input
                  id="ship-tracking-input"
                  required={shipCarrier !== 'Nội bộ GiftCraft'}
                  value={shipTrackingCode}
                  onChange={(e) => {
                    setShipTrackingCode(e.target.value);
                    setShipFormError('');
                  }}
                  placeholder={
                    shipCarrier === 'Nội bộ GiftCraft'
                      ? 'Không bắt buộc với shipper nội bộ GiftCraft'
                      : 'VD: GHN849201345 (nhập mã thật từ ĐVVC)'
                  }
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-mono text-sm"
                />
                {shipFormError && <p className="mt-1 text-red-600 font-semibold">{shipFormError}</p>}
              </div>

              <div>
                <label htmlFor="ship-note-input" className="block font-semibold text-slate-700 mb-1">
                  Ghi chú hành trình (tùy chọn)
                </label>
                <input
                  id="ship-note-input"
                  value={shipLocationNote}
                  onChange={(e) => setShipLocationNote(e.target.value)}
                  placeholder="VD: Đã bàn giao bưu cục Thủ Đức lúc 14:30..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShippingModalOrder(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
              >
                Xác nhận Giao ĐVVC
              </button>
            </div>
          </form>
        </div>
      )}

      {statusConfirmModal && (
        <ReasonDialog
          title={`${statusConfirmModal.nextStatus === 'DELIVERY_FAILED' ? 'Báo giao thất bại' : 'Hủy'} đơn ${statusConfirmModal.order.order_code}?`}
          description={[
            statusConfirmModal.nextStatus === 'DELIVERY_FAILED'
              ? 'Tồn kho chỉ được cộng lại sau khi kho nhận và kiểm hàng hoàn.'
              : 'Các món trong đơn được cộng lại vào tồn kho ngay.',
            statusConfirmModal.order.payment_status === 'PAID' ? 'Đơn đã thanh toán nên sẽ vào danh sách chờ hoàn tiền.' : '',
          ].join(' ')}
          reasons={STATUS_REASONS[statusConfirmModal.nextStatus]}
          confirmLabel={statusConfirmModal.nextStatus === 'DELIVERY_FAILED' ? 'Báo giao thất bại' : 'Hủy đơn'}
          onClose={() => setStatusConfirmModal(null)}
          onConfirm={submitStatusConfirm}
        />
      )}

      {/* ========================== MODAL: CONFIRM RETURN RECEIPT (FIX-05) ========================== */}
      {returnReceiptModal && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận nhận hàng hoàn và kiểm kho"
        >
          <form onSubmit={submitReturnReceipt} className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Nhận hàng hoàn &amp; Kiểm kho — {returnReceiptModal.order.order_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tích chọn những món còn nguyên vẹn để nhập lại kho; bỏ tích món hỏng/móp/hoa héo.
                </p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setReturnReceiptModal(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setReturnReceiptModal((prev) => ({
                    ...prev,
                    items: prev.items.map((x) => ({ ...x, selected: true, quantity: x.maxQty })),
                  }))
                }
                className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100"
              >
                Chọn tất cả nguyên vẹn
              </button>
              <button
                type="button"
                onClick={() =>
                  setReturnReceiptModal((prev) => ({
                    ...prev,
                    items: prev.items.map((x) => ({ ...x, selected: false })),
                  }))
                }
                className="px-3 py-1.5 rounded-lg bg-red-50 text-red-700 font-semibold hover:bg-red-100"
              >
                Bỏ chọn tất cả (Hàng hỏng hết)
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {returnReceiptModal.items.map((item) => (
                <div
                  key={item.product_id}
                  className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                    item.selected ? 'bg-emerald-50/40 border-emerald-200' : 'bg-slate-50 border-slate-200 opacity-75'
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-[200px]">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) =>
                        setReturnReceiptModal((prev) => ({
                          ...prev,
                          items: prev.items.map((x) =>
                            x.product_id === item.product_id ? { ...x, selected: e.target.checked } : x
                          ),
                        }))
                      }
                      className="w-4 h-4 mt-0.5 accent-emerald-600"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">
                        {item.sku && <span className="font-mono text-slate-600 mr-1">[{item.sku}]</span>}
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.sources.join(', ')} · Tối đa nhập lại: <strong>{item.maxQty}</strong>
                      </div>
                    </div>
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-slate-500">SL nhập:</span>
                    <input
                      type="number"
                      min={1}
                      max={item.maxQty}
                      disabled={!item.selected}
                      value={item.quantity}
                      onChange={(e) => {
                        const val = Math.min(item.maxQty, Math.max(1, Math.trunc(Number(e.target.value) || 1)));
                        setReturnReceiptModal((prev) => ({
                          ...prev,
                          items: prev.items.map((x) =>
                            x.product_id === item.product_id ? { ...x, quantity: val } : x
                          ),
                        }));
                      }}
                      className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-center font-bold disabled:opacity-40"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ghi chú tình trạng kiện hoàn / món hư hỏng
              </label>
              <textarea
                rows={2}
                value={returnReceiptNote}
                onChange={(e) => setReturnReceiptNote(e.target.value)}
                placeholder="VD: Vỏ hộp móp nên không nhập lại, gấu bông & nến thơm còn nguyên tem..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnReceiptModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-orange-600 text-white font-semibold hover:bg-orange-700"
              >
                Xác nhận nhận hoàn &amp; Cập nhật kho
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================== MODAL: COMPLETE VNPAY REFUND (FIX-10) ========================== */}
      {refundModalOrder && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận đã hoàn tiền VNPay"
        >
          <form onSubmit={submitCompleteRefund} className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-red-600" aria-hidden="true" />
                  Xác nhận đã hoàn tiền — {refundModalOrder.order_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ghi nhận số tiền thực hoàn và mã giao dịch chuyển khoản / hoàn VNPay.
                </p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setRefundModalOrder(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-900 space-y-1">
              <div><strong>Khách hàng:</strong> {refundModalOrder.customer_name || refundModalOrder.recipient_name} ({refundModalOrder.recipient_phone})</div>
              <div><strong>Giá trị đơn đã thu:</strong> <strong className="tabular-nums">{formatVND(refundModalOrder.total_amount)}</strong></div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số tiền thực hoàn (VNĐ) *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={Number(refundModalOrder.total_amount) || undefined}
                  value={refundAmountActual}
                  onChange={(e) => setRefundAmountActual(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-bold text-sm text-brand-700"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mã giao dịch chuyển khoản / VNPay *</label>
                <input
                  required
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  placeholder="VD: FT270101992837 hoặc VNP_REFUND_..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ghi chú hoàn tiền (tùy chọn)</label>
                <textarea
                  rows={2}
                  value={refundNote}
                  onChange={(e) => setRefundNote(e.target.value)}
                  placeholder="VD: Đã chuyển khoản Vietcombank hoàn đủ cho khách..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRefundModalOrder(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
              >
                Xác nhận đã hoàn tiền
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================== MODAL: RETURNS STEP 2 ITEM-LEVEL RESTOCK (FIX-05) ========================== */}
      {returnProcessModal && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Hoàn tiền và kiểm kho hàng đổi trả"
        >
          <form onSubmit={submitReturnRefundModal} className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Hoàn tiền &amp; Nhập kho từng món — Đơn {returnProcessModal.ret.order_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chọn các món còn nguyên vẹn để nhập lại tồn kho và nhập số tiền thực hoàn.
                </p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setReturnProcessModal(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div><strong>Khách hàng:</strong> {returnProcessModal.ret.full_name} · Lý do: {returnProcessModal.ret.reason}</div>
              <div><strong>Tổng đơn gốc:</strong> <strong className="tabular-nums">{formatVND(returnProcessModal.ret.total_amount)}</strong></div>
              {(returnProcessModal.ret.bank_name || returnProcessModal.ret.bank_account) && (
                <div className="text-brand-700 font-semibold">
                  TK nhận tiền hoàn: {returnProcessModal.ret.bank_name} · {returnProcessModal.ret.bank_account} ({returnProcessModal.ret.bank_holder})
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">Danh sách món trong đơn (tích món nhập kho):</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setReturnProcessModal((prev) => ({
                        ...prev,
                        items: prev.items.map((x) => ({ ...x, selected: true, quantity: x.maxQty })),
                      }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold"
                  >
                    Chọn tất cả
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setReturnProcessModal((prev) => ({
                        ...prev,
                        items: prev.items.map((x) => ({ ...x, selected: false })),
                      }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 font-semibold"
                  >
                    Không nhập món nào (Hàng hỏng)
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {returnProcessModal.items.map((item) => (
                  <div
                    key={item.product_id}
                    className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                      item.selected ? 'bg-emerald-50/40 border-emerald-200' : 'bg-slate-50 border-slate-200 opacity-75'
                    }`}
                  >
                    <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-[200px]">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) =>
                          setReturnProcessModal((prev) => ({
                            ...prev,
                            items: prev.items.map((x) =>
                              x.product_id === item.product_id ? { ...x, selected: e.target.checked } : x
                            ),
                          }))
                        }
                        className="w-4 h-4 mt-0.5 accent-emerald-600"
                      />
                      <div>
                        <div className="font-bold text-slate-900">
                          {item.sku && <span className="font-mono text-slate-600 mr-1">[{item.sku}]</span>}
                          {item.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {item.sources.join(', ')} · Tối đa: {item.maxQty}
                          {item.faulty && <strong className="text-red-700"> · Khách báo lỗi</strong>}
                        </div>
                      </div>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500">SL nhập:</span>
                      <input
                        type="number"
                        min={1}
                        max={item.maxQty}
                        disabled={!item.selected}
                        value={item.quantity}
                        onChange={(e) => {
                          const val = Math.min(item.maxQty, Math.max(1, Math.trunc(Number(e.target.value) || 1)));
                          setReturnProcessModal((prev) => ({
                            ...prev,
                            items: prev.items.map((x) =>
                              x.product_id === item.product_id ? { ...x, quantity: val } : x
                            ),
                          }));
                        }}
                        className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-center font-bold disabled:opacity-40"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số tiền hoàn thực tế (VNĐ) *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={Number(returnProcessModal.ret.total_amount) || undefined}
                  value={returnRefundAmount}
                  onChange={(e) => setReturnRefundAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-brand-700"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mã giao dịch hoàn tiền (tùy chọn)</label>
                <input
                  value={returnRefundRef}
                  onChange={(e) => setReturnRefundRef(e.target.value)}
                  placeholder="VD: FT270101..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Ghi chú xử lý *</label>
                <input
                  required
                  value={returnAdminNote}
                  onChange={(e) => setReturnAdminNote(e.target.value)}
                  placeholder="Ghi rõ tình trạng hàng hoàn & hoàn tiền..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnProcessModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
              >
                Xác nhận Hoàn tiền &amp; Cập nhật kho
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================== MODAL: STOCK ADJUSTMENT ========================== */}
      {stockModalProd && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Điều chỉnh tồn kho"
        >
          <form onSubmit={submitStockAdjustment} className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Điều chỉnh tồn kho</h3>
                <p className="text-xs text-slate-500 mt-0.5">Mọi thao tác nhập/xuất đều lưu vào lịch sử kho.</p>
              </div>
              <button type="button" aria-label="Đóng" onClick={() => setStockModalProd(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <ProductImage src={stockModalProd.image_url} alt={stockModalProd.name} className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0" />
              <div className="min-w-0">
                <div className="font-bold text-sm text-slate-900 truncate">{stockModalProd.name}</div>
                <div className="text-xs text-slate-500 font-mono">
                  {stockModalProd.sku} · Tồn hiện tại: <strong className="text-slate-900">{stockModalProd.stock}</strong>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setStockDirection('in');
                  setStockReason(STOCK_REASON_PRESETS[0]);
                }}
                className={`py-2.5 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition ${
                  stockDirection === 'in'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <ArrowUpCircle className="w-4 h-4" aria-hidden="true" /> Nhập kho (+)
              </button>
              <button
                type="button"
                onClick={() => {
                  setStockDirection('out');
                  setStockReason(STOCK_REASON_PRESETS[1]);
                }}
                className={`py-2.5 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition ${
                  stockDirection === 'out'
                    ? 'border-red-600 bg-red-50 text-red-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <ArrowDownCircle className="w-4 h-4" aria-hidden="true" /> Xuất / Giảm (-)
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số lượng {stockDirection === 'in' ? 'nhập thêm' : 'giảm bớt'}
                </label>
                <input
                  required
                  type="number"
                  min={1}
                  max={stockDirection === 'out' ? Math.max(1, Number(stockModalProd.stock)) : 10000}
                  value={stockQty}
                  onChange={(e) => setStockQty(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-base sm:text-sm font-bold focus:outline-none focus:border-brand-500"
                />
                <div className="mt-2 p-2.5 rounded-lg bg-slate-50 flex items-center justify-between">
                  <span className="text-slate-600">Tồn kho sau cập nhật:</span>
                  <span className={`font-extrabold text-sm tabular-nums ${previewNextStock < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                    {stockModalProd.stock} → {previewNextStock}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Lý do điều chỉnh</label>
                <input
                  required
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value)}
                  placeholder="Nhập lý do nhập/xuất kho..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs focus:outline-none focus:border-brand-500"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {STOCK_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStockReason(preset)}
                      className="text-[11px] px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStockModalProd(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={previewNextStock < 0}
                className="flex-1 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50"
              >
                Xác nhận cập nhật
              </button>
            </div>
          </form>
        </div>
      )}

      {editingProd && (
        <ProductDialog
          product={editingProd}
          categories={categories}
          onClose={() => setEditingProd(null)}
          onSaved={async (name) => {
            setEditingProd(null);
            await runAction(async () => {}, `Đã lưu sản phẩm ${name}.`);
          }}
        />
      )}

      {/* ========================== MODAL: GMAIL SMTP TEST ========================== */}
      {smtpModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Kiểm tra Gmail SMTP"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-brand-600" aria-hidden="true" /> Kiểm tra Gmail SMTP
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Xác minh kết nối SMTP và thử gửi email kiểm tra trực tiếp tới Gmail.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setSmtpModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 space-y-1">
              <div>
                Trạng thái cấu hình:{' '}
                <strong className={smtpConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                  {smtpConfigured ? 'Đã cấu hình SMTP trong backend/.env' : 'Chưa cấu hình SMTP_USER / SMTP_PASS'}
                </strong>
              </div>
              <div className="text-[11px] text-slate-500">
                Lưu ý: Hiện hệ thống tự động gửi mã OTP 6 chữ số qua Gmail ở bước <strong>Đăng ký / Quên mật khẩu</strong>.
              </div>
            </div>

            <form onSubmit={(e) => runSmtpTest(e, true)} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Địa chỉ Gmail nhận thư thử nghiệm (tùy chọn)
                </label>
                <input
                  type="email"
                  value={smtpTestEmail}
                  onChange={(e) => setSmtpTestEmail(e.target.value)}
                  placeholder="nhap_email_nhan@gmail.com"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-brand-500"
                />
              </div>

              {smtpResult && (
                <div
                  className={`p-3 rounded-xl border text-xs leading-relaxed ${
                    smtpResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  <div className="font-semibold">{smtpResult.message}</div>
                  {smtpResult.data?.port_used && (
                    <div className="text-[11px] mt-1 opacity-80">
                      Cổng SMTP sử dụng: {smtpResult.data.host}:{smtpResult.data.port_used}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  disabled={smtpTesting}
                  onClick={() => runSmtpTest(null, false)}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  Kiểm tra kết nối
                </button>
                <button
                  type="submit"
                  disabled={smtpTesting || !smtpTestEmail.trim()}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" aria-hidden="true" />}
                  Gửi email thử
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================== PRINT SLIPS PORTAL (FIX-09) ========================== */}
      {printSlipOrders.length > 0 && (
        <PrintOrderSlips
          orders={printSlipOrders}
          initialMode={printSlipMode}
          productsById={productsById}
          onClose={() => setPrintSlipOrders([])}
        />
      )}
    </div>
  );
}
