import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend } from 'chart.js';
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
} from 'lucide-react';
import api, { formatVND } from '../api/client';
import ProductImage from '../components/ProductImage';
import { ADMIN_NAV_ITEMS, normalizeAdminTab } from '../utils/adminNav';
import {
  ORDER_STATUS_META,
  ZONE_LABEL,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  getItemTypeMeta,
  getVoucherStatusMeta,
  getReturnStatusMeta,
  formatHubLabel,
  formatDateTimeVN,
} from '../utils/labels';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

const STOCK_REASON_PRESETS = [
  'Nhập lô hàng mới từ nhà cung cấp',
  'Kiểm kê điều chỉnh tồn kho thực tế',
  'Chuyển kho nội bộ',
  'Xuất hủy hàng lỗi / hư hỏng',
];

export default function AdminDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = normalizeAdminTab(searchParams.get('tab'));
  const setTab = (nextTab) => setSearchParams({ tab: normalizeAdminTab(nextTab) });
  const [dash, setDash] = useState(null);
  const [orders, setOrders] = useState([]);
  const [orderPagination, setOrderPagination] = useState({ total: 0, page: 1, total_pages: 1 });
  const [orderPage, setOrderPage] = useState(1);
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderDetail, setOrderDetail] = useState(null);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [combos, setCombos] = useState([]);
  const [invLogs, setInvLogs] = useState([]);
  const [vouchers, setVouchers] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [returns, setReturns] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [reviewDrafts, setReviewDrafts] = useState({});
  const [shipMethods, setShipMethods] = useState([]);
  const [shipDrafts, setShipDrafts] = useState({});
  const [rules, setRules] = useState([]);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [carrierName, setCarrierName] = useState('GHN');
  const [trackingCode, setTrackingCode] = useState('');
  const [trackingNote, setTrackingNote] = useState('');
  const [prodQuery, setProdQuery] = useState('');
  const [prodTypeFilter, setProdTypeFilter] = useState('');
  const [prodStatusFilter, setProdStatusFilter] = useState('active');
  const [crmQuery, setCrmQuery] = useState('');
  const [revQuery, setRevQuery] = useState('');

  // Modals
  const [editingProd, setEditingProd] = useState(null);
  const [stockModalProd, setStockModalProd] = useState(null);
  const [stockDirection, setStockDirection] = useState('in'); // 'in' | 'out'
  const [stockQty, setStockQty] = useState('10');
  const [stockReason, setStockReason] = useState(STOCK_REASON_PRESETS[0]);
  const [smtpModalOpen, setSmtpModalOpen] = useState(false);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState(null);
  const [smtpConfigured, setSmtpConfigured] = useState(null);

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Create form states
  const [newCat, setNewCat] = useState({ name: '', slug: '', description: '' });
  const [newProd, setNewProd] = useState({
    sku: '',
    name: '',
    category_id: 1,
    item_type: 'gift',
    cost_price: 50000,
    price: 99000,
    stock: 10,
    capacity_units: 2,
    max_capacity: 0,
    image_url: '',
  });
  const [newCombo, setNewCombo] = useState({
    code: '',
    name: '',
    description: '',
    price: 299000,
    occasions: 'Sinh nhật,Valentine',
    product_ids: '1,11,21,61',
  });
  const [newVoucher, setNewVoucher] = useState({
    code: '',
    description: '',
    distribution_type: 'CLAIMABLE',
    discount_type: 'percent',
    discount_value: 10,
    max_discount: 50000,
    min_order_value: 200000,
    usage_limit: 50,
    per_user_limit: 1,
    start_at: '2026-12-10T00:00',
    end_at: '2027-12-31T23:59',
  });
  const [newRule, setNewRule] = useState({
    name: '',
    occasion_tag: 'Valentine',
    recipient_tag: 'Người yêu',
    hobby_tag: '',
    boost_score: 25,
  });

  const runAction = async (fn, successMsg) => {
    setErr('');
    setMsg('');
    try {
      await fn();
      if (successMsg) setMsg(successMsg);
      await loadAll();
    } catch (e) {
      setErr(e.response?.data?.message || e.message || 'Thao tác thất bại.');
    }
  };

  const loadAll = async (fromVal = dateFrom, toVal = dateTo, ordPg = orderPage, ordSt = orderStatusFilter) => {
    try {
      const dashParams = {};
      if (fromVal) dashParams.from = fromVal;
      if (toVal) dashParams.to = toVal;
      const ordParams = { page: ordPg, limit: 30 };
      if (ordSt) ordParams.status = ordSt;

      const [d, o, p, cats, cbs, logs, v, c, r, rev, sm, rl, mailCfg] = await Promise.all([
        api.get('/admin/analytics/dashboard', { params: dashParams }),
        api.get('/orders/admin/all', { params: ordParams }),
        api.get('/admin/products?limit=200'),
        api.get('/categories'),
        api.get('/giftbox/admin/combos'),
        api.get('/admin/inventory-logs?limit=40'),
        api.get('/vouchers/admin'),
        api.get('/admin/crm/customers'),
        api.get('/returns/admin'),
        api.get('/reviews/admin'),
        api.get('/shipping/admin/methods'),
        api.get('/recommendations/admin/rules'),
        api.get('/auth/email-config-status').catch(() => ({ data: { data: null } })),
      ]);
      setDash(d.data.data);
      setOrders(o.data.data || []);
      if (o.data.pagination) setOrderPagination(o.data.pagination);
      setProducts(p.data.data || []);
      setCategories(cats.data.data || []);
      setCombos(cbs.data.data || []);
      setInvLogs(logs.data.data || []);
      setVouchers(v.data.data || []);
      setCustomers(c.data.data || []);
      setReturns(r.data.data || []);
      setReviews(rev.data.data || []);
      const methods = sm.data.data || [];
      setShipMethods(methods);
      const drafts = {};
      methods.forEach((m) => {
        drafts[m.id] = {
          fee: m.fee,
          free_shipping_threshold: m.free_shipping_threshold,
          estimated_days: m.estimated_days,
          is_active: m.is_active,
        };
      });
      setShipDrafts(drafts);
      setRules(rl.data.data || []);
      if (mailCfg?.data?.data) {
        setSmtpConfigured(Boolean(mailCfg.data.data.smtp_configured));
      }
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải dữ liệu quản trị.');
    }
  };

  const orderIdParam = searchParams.get('orderId');

  useEffect(() => {
    loadAll();
  }, [orderPage, orderStatusFilter]);

  useEffect(() => {
    if (orderIdParam && Number(orderIdParam) > 0) {
      openOrderDetail(Number(orderIdParam));
      loadAll();
    }
  }, [orderIdParam]);

  const closeOrderDetail = () => {
    setOrderDetail(null);
    if (searchParams.get('orderId')) {
      setSearchParams({ tab });
    }
  };

  const openOrderDetail = async (id) => {
    setErr('');
    try {
      const res = await api.get(`/orders/${id}`);
      setOrderDetail(res.data.data);
    } catch (e) {
      setErr(e.response?.data?.message || 'Không thể tải chi tiết đơn hàng.');
    }
  };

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

  const updateOrderStatus = (id, status) =>
    runAction(
      () =>
        api.patch(`/orders/admin/${id}/status`, {
          status,
          carrier_name: carrierName.trim() || 'GHN',
          tracking_code: trackingCode.trim() || `${carrierName.trim() || 'GHN'}-${id}`,
          location_note: trackingNote.trim() || `Cập nhật trạng thái: ${getOrderStatusMeta(status).label}`,
        }),
      `Đã cập nhật đơn #${id} sang "${getOrderStatusMeta(status).label}".`
    ).then(() => {
      setTrackingNote('');
      setTrackingCode('');
    });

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

  const saveEditProduct = (e) => {
    e.preventDefault();
    if (!editingProd) return;
    runAction(async () => {
      await api.put(`/admin/products/${editingProd.id}`, {
        name: editingProd.name,
        price: Number(editingProd.price),
        cost_price: Number(editingProd.cost_price),
        capacity_units: Number(editingProd.capacity_units),
        max_capacity: Number(editingProd.max_capacity),
        image_url: editingProd.image_url,
      });
      setEditingProd(null);
    }, `Đã lưu thông tin sản phẩm ${editingProd.sku}.`);
  };

  const createCategory = (e) => {
    e.preventDefault();
    runAction(async () => {
      await api.post('/admin/categories', newCat);
      setNewCat({ name: '', slug: '', description: '' });
    }, 'Đã thêm danh mục sản phẩm mới.');
  };

  const createProduct = (e) => {
    e.preventDefault();
    runAction(async () => {
      await api.post('/admin/products', newProd);
      setNewProd({
        sku: '',
        name: '',
        category_id: categories[0]?.id || 1,
        item_type: 'gift',
        cost_price: 50000,
        price: 99000,
        stock: 10,
        capacity_units: 2,
        max_capacity: 0,
        image_url: '',
      });
    }, 'Đã thêm sản phẩm mới thành công.');
  };

  const createCombo = (e) => {
    e.preventDefault();
    const ids = String(newCombo.product_ids || '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => n > 0);
    runAction(async () => {
      await api.post('/giftbox/admin/combos', {
        code: newCombo.code,
        name: newCombo.name,
        description: newCombo.description,
        price: Number(newCombo.price),
        occasions: newCombo.occasions,
        items: ids.map((pid) => ({ product_id: pid, quantity: 1 })),
      });
      setNewCombo({ code: '', name: '', description: '', price: 299000, occasions: 'Sinh nhật,Valentine', product_ids: '1,11,21,61' });
    }, 'Đã tạo Combo quà tặng mới.');
  };

  const toggleComboActive = (cb) =>
    runAction(
      () => api.patch(`/giftbox/admin/combos/${cb.id}`, { is_active: cb.is_active ? 0 : 1 }),
      `Đã ${cb.is_active ? 'ẩn' : 'mở bán'} combo ${cb.code}.`
    );

  const toggleLockCustomer = (c) =>
    runAction(
      () => api.patch(`/admin/crm/customers/${c.id}/lock`, { is_locked: !c.is_locked }),
      `Đã ${c.is_locked ? 'mở khóa' : 'khóa'} tài khoản ${c.email}.`
    );

  const createVoucher = (e) => {
    e.preventDefault();
    runAction(async () => {
      await api.post('/vouchers/admin', {
        ...newVoucher,
        start_at: `${newVoucher.start_at.replace('T', ' ')}:00`.slice(0, 19),
        end_at: `${newVoucher.end_at.replace('T', ' ')}:00`.slice(0, 19),
      });
      setNewVoucher({ ...newVoucher, code: '', description: '' });
    }, 'Đã phát hành mã khuyến mãi mới.');
  };

  const toggleVoucherLock = (v) =>
    runAction(
      () => api.patch(`/vouchers/admin/${v.id}`, { is_active: v.is_active ? 0 : 1 }),
      `Đã ${v.is_active ? 'khóa' : 'mở khóa'} mã ${v.code}.`
    );

  const saveShipping = (m) => {
    const d = shipDrafts[m.id] || m;
    return runAction(
      () =>
        api.put(`/shipping/admin/methods/${m.id}`, {
          fee: Number(d.fee),
          free_shipping_threshold: Number(d.free_shipping_threshold),
          estimated_days: d.estimated_days,
          is_active: Number(d.is_active),
        }),
      `Đã lưu biểu phí "${m.name}".`
    );
  };

  const createRule = (e) => {
    e.preventDefault();
    runAction(async () => {
      await api.post('/recommendations/admin/rules', newRule);
      setNewRule({ name: '', occasion_tag: 'Sinh nhật', recipient_tag: '', hobby_tag: '', boost_score: 20 });
    }, 'Đã thêm quy tắc gợi ý mùa lễ.');
  };

  const toggleRule = (r) =>
    runAction(
      () => api.patch(`/recommendations/admin/rules/${r.id}`, { is_active: r.is_active ? 0 : 1 }),
      `Đã ${r.is_active ? 'tắt' : 'bật'} quy tắc "${r.name}".`
    );

  const moderateReview = (id, status, reply) =>
    runAction(() => api.patch(`/reviews/admin/${id}`, { status, admin_reply: reply }), `Đã cập nhật đánh giá #${id}.`);

  const deleteReview = (id) =>
    runAction(() => api.delete(`/reviews/admin/${id}`), `Đã xóa đánh giá #${id}.`);

  const processReturn = (id, status, restockItems = false, note = '') =>
    runAction(
      () =>
        api.patch(`/returns/admin/${id}`, {
          status,
          admin_note: note || `Cập nhật trạng thái: ${getReturnStatusMeta(status).label}`,
          restock_items: restockItems,
        }),
      `Đã cập nhật yêu cầu #${id} sang "${getReturnStatusMeta(status).label}".`
    );

  const exportCsv = async () => {
    setErr('');
    try {
      const params = {};
      if (dateFrom) params.from = dateFrom;
      if (dateTo) params.to = dateTo;
      const res = await api.get('/admin/analytics/export-csv', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'giftcraft-revenue-report.csv';
      a.click();
    } catch (e) {
      setErr('Xuất báo cáo CSV thất bại.');
    }
  };

  const filteredProducts = products.filter((p) => {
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

  const filteredCustomers = customers.filter((c) => {
    if (!crmQuery) return true;
    const kw = crmQuery.toLowerCase();
    return (
      String(c.full_name).toLowerCase().includes(kw) ||
      String(c.email).toLowerCase().includes(kw) ||
      String(c.tier).toLowerCase().includes(kw)
    );
  });

  const filteredReviews = reviews.filter((r) => {
    if (!revQuery) return true;
    const kw = revQuery.toLowerCase();
    return (
      String(r.product_name).toLowerCase().includes(kw) ||
      String(r.full_name).toLowerCase().includes(kw) ||
      String(r.comment).toLowerCase().includes(kw)
    );
  });

  const boxAndAccessories = products.filter((p) => ['box', 'card', 'wrap'].includes(p.item_type));

  const chartData = dash
    ? {
        labels: dash.orders_by_status.map((x) => getOrderStatusMeta(x.status).label),
        datasets: [
          {
            label: 'Số lượng đơn hàng',
            data: dash.orders_by_status.map((x) => Number(x.count)),
            backgroundColor: '#e11d48',
            borderRadius: 6,
          },
        ],
      }
    : null;

  const previewNextStock = stockModalProd
    ? Number(stockModalProd.stock) + (stockDirection === 'in' ? Math.max(0, Math.trunc(Number(stockQty) || 0)) : -Math.max(0, Math.trunc(Number(stockQty) || 0)))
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

  const tabCounts = {
    orders: orderPagination.total || orders.length,
    products: activeProductsCount,
    combos: combos.length,
    vouchers: vouchers.length,
    crm: customers.length,
    shipping: shipMethods.length,
    rules: rules.length,
    reviews: reviews.length,
    returns: returns.length,
  };

  const currentNavMeta = ADMIN_NAV_ITEMS.find((x) => x.key === tab) || ADMIN_NAV_ITEMS[0];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{currentNavMeta.label}</h1>
            {tabCounts[tab] !== undefined && (
              <span className="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                {tabCounts[tab]}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Trung tâm Quản trị GiftCraft · Điều hướng nhanh các phân hệ ngay trên thanh trên cùng.
          </p>
        </div>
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
            <Mail className="w-4 h-4" />
            <span>{smtpConfigured ? 'Gmail SMTP: Sẵn sàng' : 'Kiểm tra Gmail SMTP'}</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 shadow-sm transition"
          >
            <Download className="w-4 h-4" /> Xuất báo cáo CSV
          </button>
        </div>
      </div>

      {msg && (
        <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> {msg}
          </span>
          <button type="button" onClick={() => setMsg('')} className="text-emerald-600 hover:text-emerald-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {err && (
        <div className="mb-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" /> {err}
          </span>
          <button type="button" onClick={() => setErr('')} className="text-red-500 hover:text-red-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mobile & Tablet Horizontal Quick Pill Strip with right-edge scroll cue (Desktop xl already uses top Admin Navbar) */}
      <div className="relative xl:hidden mb-5">
        <div className="flex overflow-x-auto no-scrollbar gap-2 text-xs font-semibold pb-1 pr-8">
          {ADMIN_NAV_ITEMS.map((item) => (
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
              {tabCounts[item.key] !== undefined ? ` (${tabCounts[item.key]})` : ''}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 bottom-1 w-9 bg-gradient-to-l from-rose-50/95 via-rose-50/60 to-transparent"
        />
      </div>

      {/* DASHBOARD */}
      {tab === 'dashboard' && dash && (
        <div className="space-y-6">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Từ ngày</label>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Đến ngày</label>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <button onClick={() => loadAll(dateFrom, dateTo)} className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800">Lọc báo cáo</button>
            <button onClick={() => { setDateFrom(''); setDateTo(''); loadAll('', ''); }} className="px-3 py-2 rounded-lg border border-slate-300 font-semibold hover:bg-slate-50">Đặt lại</button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs text-slate-500">Doanh thu thực nhận</div>
              <div className="text-lg sm:text-xl font-extrabold text-brand-700 mt-1">{formatVND(dash.summary.realized_revenue)}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Đơn đã hoàn thành</div>
            </div>
            <div className={`bg-white p-4 sm:p-5 rounded-2xl border ${Number(dash.summary.gross_profit) < 0 ? 'border-red-300' : 'border-emerald-200'}`}>
              <div className={`text-xs font-semibold ${Number(dash.summary.gross_profit) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                Lợi nhuận gộp thực tế
              </div>
              <div className={`text-lg sm:text-xl font-extrabold mt-1 ${Number(dash.summary.gross_profit) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {formatVND(dash.summary.gross_profit)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Giá vốn: {formatVND(dash.summary.estimated_cogs)}</div>
            </div>
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs text-slate-500">Tổng số đơn hàng</div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1">{dash.summary.total_orders}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Tất cả trạng thái</div>
            </div>
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
              <div className="text-xs text-slate-500">Tổng tiền hoàn trả</div>
              <div className="text-lg sm:text-xl font-extrabold text-amber-600 mt-1">{formatVND(dash.summary.refunded_amount)}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Các đơn đã hoàn tiền</div>
            </div>
            <div className="col-span-2 lg:col-span-1 bg-white p-4 sm:p-5 rounded-2xl border border-red-200">
              <div className="text-xs text-red-600 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Tồn kho thấp (&lt; 5)
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-red-700 mt-1">{dash.low_stock_count} sản phẩm</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Cần kiểm tra nhập hàng</div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white p-5 rounded-2xl border border-slate-200">
              <h2 className="font-bold text-slate-900 mb-4">Thống kê đơn hàng theo trạng thái</h2>
              {chartData && <Bar data={chartData} />}
            </div>
            <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-5">
              <div>
                <h2 className="font-bold text-slate-900 mb-3">Top sản phẩm bán chạy</h2>
                <div className="space-y-1.5 text-xs">
                  {(dash.top_products || []).slice(0, 5).map((tp) => (
                    <div key={tp.product_id} className="flex justify-between gap-2 p-2.5 rounded-xl bg-slate-50">
                      <span className="font-medium text-slate-800 truncate">{tp.product_name}</span>
                      <span className="font-bold text-brand-700 shrink-0">Đã bán {tp.total_sold} · {formatVND(tp.revenue)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h2 className="font-bold text-slate-900 mb-3">Sản phẩm sắp hết hàng (Tồn &lt; 5)</h2>
                <div className="space-y-2 text-sm max-h-64 overflow-y-auto pr-1">
                  {dash.low_stock_products.length === 0 ? (
                    <p className="text-xs text-slate-500">Tất cả sản phẩm đều đang đủ tồn kho an toàn.</p>
                  ) : (
                    dash.low_stock_products.map((p) => (
                      <div key={p.id} className="flex justify-between items-center gap-2 p-2.5 rounded-xl bg-red-50/70 border border-red-100">
                        <div className="min-w-0">
                          <span className="font-semibold text-xs sm:text-sm text-slate-900 truncate block">{p.sku} – {p.name}</span>
                          <span className="text-xs text-red-700 font-bold">Tồn hiện tại: {p.stock}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openStockModal(p)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
                        >
                          <PackagePlus className="w-3.5 h-3.5" /> Nhập kho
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

      {/* ORDERS */}
      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 grid sm:grid-cols-4 gap-2.5 text-xs items-center">
            <select
              value={orderStatusFilter}
              onChange={(e) => {
                setOrderStatusFilter(e.target.value);
                setOrderPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(ORDER_STATUS_META).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <input value={carrierName} onChange={(e) => setCarrierName(e.target.value)} placeholder="Đơn vị vận chuyển (GHN, GHTK...)" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={trackingCode} onChange={(e) => setTrackingCode(e.target.value)} placeholder="Mã vận đơn (tùy chọn)" className="px-3 py-2 rounded-xl border border-slate-300" />
            <button onClick={expireUnpaidSweep} className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 text-white font-semibold hover:bg-amber-700">
              <RefreshCw className="w-3.5 h-3.5" /> Quét đơn quá hạn 15p
            </button>
            <input value={trackingNote} onChange={(e) => setTrackingNote(e.target.value)} placeholder="Ghi chú hành trình vận chuyển (VD: Đã bàn giao bưu cục Thủ Đức...)" className="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-300" />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="md:hidden px-3 py-2 bg-slate-50/90 border-b border-slate-100 text-[11px] font-medium text-slate-500 flex items-center justify-between">
              <span>Bảng danh sách đơn hàng</span>
              <span>Vuốt ngang để xem cột Xử lý →</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="p-3">Mã đơn</th>
                  <th className="p-3">Khách hàng</th>
                  <th className="p-3">Khu vực & Thanh toán</th>
                  <th className="p-3">Tổng tiền</th>
                  <th className="p-3">Trạng thái</th>
                  <th className="p-3">Xử lý</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => {
                  const st = getOrderStatusMeta(o.status);
                  const pay = getPaymentStatusMeta(o.payment_status);
                  return (
                    <tr key={o.id} className="hover:bg-slate-50/60">
                      <td className="p-3 font-semibold">
                        <button onClick={() => openOrderDetail(o.id)} className="inline-flex items-center gap-1.5 text-brand-700 hover:underline">
                          <Eye className="w-3.5 h-3.5" /> {o.order_code}
                        </button>
                      </td>
                      <td className="p-3 font-medium text-slate-800">{o.customer_name}</td>
                      <td className="p-3 text-xs whitespace-nowrap">
                        <div>{formatHubLabel(o.delivery_hub)} · {o.payment_method}</div>
                        <div className={`font-semibold ${pay.className}`}>{pay.label}</div>
                      </td>
                      <td className="p-3 font-bold text-brand-700">{formatVND(o.total_amount)}</td>
                      <td className="p-3">
                        <span className={`px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${st.badge}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="p-3 flex gap-1.5 flex-wrap">
                        {o.status === 'PENDING_CONFIRMATION' && (
                          <button onClick={() => updateOrderStatus(o.id, 'CONFIRMED')} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">Xác nhận</button>
                        )}
                        {o.status === 'CONFIRMED' && (
                          <button onClick={() => updateOrderStatus(o.id, 'PACKING')} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700">Đóng gói</button>
                        )}
                        {o.status === 'PACKING' && (
                          <button onClick={() => updateOrderStatus(o.id, 'SHIPPING')} className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">Giao ĐVVC</button>
                        )}
                        {o.status === 'SHIPPING' && (
                          <>
                            <button onClick={() => updateOrderStatus(o.id, 'COMPLETED')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">Hoàn thành</button>
                            <button onClick={() => updateOrderStatus(o.id, 'DELIVERY_FAILED')} className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700">Giao thất bại</button>
                          </>
                        )}
                        {['PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PACKING'].includes(o.status) && (
                          <button onClick={() => updateOrderStatus(o.id, 'CANCELLED')} className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 text-xs font-semibold hover:bg-red-100">Hủy & Hoàn kho</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </div>

          {orderPagination.total_pages > 1 && (
            <div className="flex justify-center items-center gap-2 text-xs">
              <button disabled={orderPage <= 1} onClick={() => setOrderPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border bg-white disabled:opacity-40">Trang trước</button>
              <span className="px-3 py-1.5 font-semibold">Trang {orderPage} / {orderPagination.total_pages}</span>
              <button disabled={orderPage >= orderPagination.total_pages} onClick={() => setOrderPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border bg-white disabled:opacity-40">Trang sau</button>
            </div>
          )}

          {orderDetail && (
            <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4 text-xs shadow-xl">
                <div className="flex justify-between items-center border-b pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">Chi tiết đơn {orderDetail.order_code}</h3>
                    <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${getOrderStatusMeta(orderDetail.status).badge}`}>
                      {getOrderStatusMeta(orderDetail.status).label}
                    </span>
                  </div>
                  <button onClick={closeOrderDetail} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
                </div>
                <div className="grid sm:grid-cols-2 gap-2 bg-slate-50 p-3.5 rounded-xl">
                  <div><strong>Người nhận:</strong> {orderDetail.recipient_name} ({orderDetail.recipient_phone})</div>
                  <div><strong>Địa chỉ:</strong> {orderDetail.shipping_address}</div>
                  <div><strong>Thanh toán:</strong> {orderDetail.payment_method} ({getPaymentStatusMeta(orderDetail.payment_status).label})</div>
                  <div><strong>Vận đơn:</strong> {orderDetail.carrier_name || 'Chưa gán'} / {orderDetail.tracking_code || 'Chưa có'}</div>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-900">Sản phẩm / Hộp quà / Combo:</div>
                  {(orderDetail.items || []).map((i) => <div key={i.id} className="flex justify-between"><span>{i.product_name} × {i.quantity}</span><span className="font-semibold">{formatVND(i.line_total)}</span></div>)}
                  {(orderDetail.combos || []).map((c) => (
                    <div key={c.id} className="flex justify-between text-amber-800">
                      <span>{/^combo\b/i.test(String(c.combo_name || '').trim()) ? c.combo_name : `Combo ${c.combo_name}`} × {c.quantity}</span>
                      <span className="font-semibold">{formatVND(c.line_total)}</span>
                    </div>
                  ))}
                  {(orderDetail.gift_boxes || []).map((b) => (
                    <div key={b.id} className="flex justify-between text-brand-700">
                      <span>{/^hộp\b/i.test(String(b.box_name || '').trim()) ? b.box_name : `Hộp ${b.box_name}`} × {b.quantity}</span>
                      <span className="font-semibold">{formatVND(b.total_box_price * b.quantity)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1 border-t pt-3">
                  <div className="font-bold text-slate-900">Lịch sử trạng thái:</div>
                  {(orderDetail.timeline || []).map((t) => (
                    <div key={t.id} className="text-slate-600">
                      • <strong>{getOrderStatusMeta(t.status).label}</strong>: {t.location_note} ({formatDateTimeVN(t.created_at)})
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PRODUCTS & INVENTORY */}
      {tab === 'products' && (
        <div className="space-y-6">
          <div className="grid lg:grid-cols-3 gap-4">
            <form onSubmit={createProduct} className="lg:col-span-2 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 grid sm:grid-cols-4 gap-3 text-xs items-end">
              <div className="sm:col-span-4 font-bold text-sm text-slate-900">Thêm sản phẩm mới</div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Mã SKU</label>
                <input required placeholder="VD: SP081" value={newProd.sku} onChange={(e) => setNewProd({ ...newProd, sku: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">Tên sản phẩm</label>
                <input required placeholder="Nhập tên sản phẩm..." value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Danh mục</label>
                <select value={newProd.category_id} onChange={(e) => setNewProd({ ...newProd, category_id: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white">
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Phân loại</label>
                <select value={newProd.item_type} onChange={(e) => setNewProd({ ...newProd, item_type: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white">
                  <option value="gift">Quà tặng</option>
                  <option value="box">Hộp quà</option>
                  <option value="card">Thiệp</option>
                  <option value="wrap">Kiểu gói</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Giá vốn (VNĐ)</label>
                <input required type="number" min={0} value={newProd.cost_price} onChange={(e) => setNewProd({ ...newProd, cost_price: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Giá bán (VNĐ)</label>
                <input required type="number" min={0} value={newProd.price} onChange={(e) => setNewProd({ ...newProd, price: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tồn kho ban đầu</label>
                <input required type="number" min={0} value={newProd.stock} onChange={(e) => setNewProd({ ...newProd, stock: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-slate-600 mb-1">Đường dẫn hình ảnh (URL hoặc /images/...)</label>
                <input placeholder="/images/products/SP081.jpg" value={newProd.image_url} onChange={(e) => setNewProd({ ...newProd, image_url: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <button type="submit" className="py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold flex items-center justify-center gap-1 hover:bg-brand-700 transition">
                <Plus className="w-4 h-4" /> Thêm sản phẩm
              </button>
            </form>

            <form onSubmit={createCategory} className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
              <div className="font-bold text-sm text-slate-900">Thêm danh mục mới</div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tên danh mục</label>
                <input required placeholder="VD: Socola thủ công" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Đường dẫn (Slug)</label>
                <input required placeholder="VD: socola-thu-cong" value={newCat.slug} onChange={(e) => setNewCat({ ...newCat, slug: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Mô tả ngắn</label>
                <input placeholder="Mô tả danh mục..." value={newCat.description} onChange={(e) => setNewCat({ ...newCat, description: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 transition">
                Tạo danh mục
              </button>
            </form>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <input
              value={prodQuery}
              onChange={(e) => setProdQuery(e.target.value)}
              placeholder="Tìm theo tên sản phẩm hoặc mã SKU..."
              className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white"
            />
            <select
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
              value={prodStatusFilter}
              onChange={(e) => setProdStatusFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
            >
              <option value="active">Đang kinh doanh ({activeProductsCount})</option>
              <option value="inactive">Đã ẩn / Ngừng bán ({products.length - activeProductsCount})</option>
              <option value="all">Tất cả ({products.length})</option>
            </select>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto max-h-[560px] overflow-y-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-3">Sản phẩm</th>
                  <th className="p-3">Phân loại</th>
                  <th className="p-3">Giá vốn / Giá bán</th>
                  <th className="p-3">Tồn kho</th>
                  <th className="p-3">Trạng thái</th>
                  <th className="p-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProducts.map((p) => {
                  const typeMeta = getItemTypeMeta(p.item_type);
                  return (
                    <tr key={p.id} className={!p.is_active ? 'opacity-60 bg-slate-50/60' : 'hover:bg-slate-50/50'}>
                      <td className="p-3">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          <ProductImage src={p.image_url} alt={p.name} className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 line-clamp-1">{p.name}</div>
                            <div className="text-[11px] text-slate-400 font-mono">{p.sku}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-semibold whitespace-nowrap ${typeMeta.badge}`}>
                          {typeMeta.label}
                          {p.item_type === 'box' ? ` · ${p.max_capacity} đv` : ''}
                        </span>
                      </td>
                      <td className="p-3 text-xs whitespace-nowrap">
                        <div className="text-slate-400">Vốn: {formatVND(p.cost_price)}</div>
                        <div className="font-bold text-brand-700 text-sm">{formatVND(p.price)}</div>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className={`font-extrabold text-sm ${p.stock < 5 ? 'text-red-600' : 'text-slate-800'}`}>
                          {p.stock}
                        </span>
                        {p.stock < 5 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-50 text-red-600 text-[10px] font-bold">Thấp</span>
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
                      <td className="p-3">
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditingProd({ ...p })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 text-xs font-semibold transition"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => openStockModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold transition"
                          >
                            <PackagePlus className="w-3.5 h-3.5" /> Điều chỉnh kho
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
                            {p.is_active ? <><EyeOff className="w-3.5 h-3.5" /> Ẩn</> : <><Eye className="w-3.5 h-3.5" /> Mở bán</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Inventory Audit Trail */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-2.5 text-xs">
            <h3 className="font-bold text-sm text-slate-900">Lịch sử nhập / xuất tồn kho gần nhất ({invLogs.length})</h3>
            {invLogs.length === 0 ? (
              <p className="text-slate-500">Chưa có biến động kho nào được ghi nhận.</p>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                {invLogs.map((l) => (
                  <div key={l.id} className="py-2 flex justify-between gap-2">
                    <span className="text-slate-700">
                      <strong className="font-mono text-slate-900">{l.sku}</strong> ({l.product_name}) — {l.reason}
                    </span>
                    <span className={`font-bold shrink-0 ${l.change_qty >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                      {l.change_qty > 0 ? `+${l.change_qty}` : l.change_qty} · {formatDateTimeVN(l.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* COMBOS & PACKAGING CONFIG */}
      {tab === 'combos' && (
        <div className="space-y-6">
          <form onSubmit={createCombo} className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 grid sm:grid-cols-3 gap-3 text-xs items-end">
            <div className="sm:col-span-3 font-bold text-sm text-slate-900">Tạo Combo Quà Tặng mới</div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mã combo</label>
              <input required placeholder="VD: CB16" value={newCombo.code} onChange={(e) => setNewCombo({ ...newCombo, code: e.target.value.toUpperCase() })} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Tên combo</label>
              <input required placeholder="Nhập tên combo..." value={newCombo.name} onChange={(e) => setNewCombo({ ...newCombo, name: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Giá bán combo (VNĐ)</label>
              <input required type="number" min={0} value={newCombo.price} onChange={(e) => setNewCombo({ ...newCombo, price: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Dịp tặng phù hợp</label>
              <input placeholder="VD: Valentine,8/3" value={newCombo.occasions} onChange={(e) => setNewCombo({ ...newCombo, occasions: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Danh sách ID sản phẩm thành phần</label>
              <input required placeholder="VD: 1,11,21,61" value={newCombo.product_ids} onChange={(e) => setNewCombo({ ...newCombo, product_ids: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </div>
            <button type="submit" className="py-2.5 px-4 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700">+ Tạo Combo</button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 uppercase text-slate-600">
                <tr>
                  <th className="p-3">Mã</th>
                  <th className="p-3">Tên Combo & Thành phần</th>
                  <th className="p-3">Giá bán</th>
                  <th className="p-3">Trạng thái</th>
                  <th className="p-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {combos.map((cb) => (
                  <tr key={cb.id}>
                    <td className="p-3 font-mono font-bold">{cb.code}</td>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{cb.name}</div>
                      <div className="text-slate-500">{(cb.items || []).map((x) => `${x.name} (×${x.quantity})`).join(', ')}</div>
                    </td>
                    <td className="p-3 font-bold text-brand-700 whitespace-nowrap">{formatVND(cb.price)}</td>
                    <td className="p-3 whitespace-nowrap">
                      {cb.is_active ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold whitespace-nowrap">Đang bán</span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-semibold whitespace-nowrap">Đã ẩn</span>
                      )}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <button onClick={() => toggleComboActive(cb)} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap">
                        {cb.is_active ? 'Ẩn combo' : 'Mở bán'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm text-slate-900">Cấu hình Mẫu hộp quà, Phí thiệp & Kiểu gói ({boxAndAccessories.length} mục)</h3>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {boxAndAccessories.map((p) => {
                const tm = getItemTypeMeta(p.item_type);
                return (
                  <div key={p.id} className="p-3 rounded-xl border border-slate-200 flex justify-between items-center gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductImage src={p.image_url} alt={p.name} className="w-10 h-10 rounded-lg object-cover border border-slate-100 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{p.name}</div>
                        <div className="text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${tm.badge}`}>{tm.label}</span>
                          <span>Giá: <strong className="text-brand-700">{formatVND(p.price)}</strong></span>
                          {p.item_type === 'box' && <span>· Sức chứa: {p.max_capacity} đv</span>}
                        </div>
                      </div>
                    </div>
                    <button onClick={() => setEditingProd({ ...p })} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 font-semibold shrink-0">
                      Cấu hình
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VOUCHERS */}
      {tab === 'vouchers' && (
        <div className="space-y-6">
          <form onSubmit={createVoucher} className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mã khuyến mãi</label>
              <input required placeholder="VD: FLASH50" value={newVoucher.code} onChange={(e) => setNewVoucher({ ...newVoucher, code: e.target.value.toUpperCase() })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 uppercase" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mô tả chương trình</label>
              <input required placeholder="Giảm 50k đơn từ 300k" value={newVoucher.description} onChange={(e) => setNewVoucher({ ...newVoucher, description: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Hình thức phát hành</label>
              <select value={newVoucher.distribution_type} onChange={(e) => setNewVoucher({ ...newVoucher, distribution_type: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white">
                <option value="CLAIMABLE">Công khai (Lưu ví)</option>
                <option value="MANUAL_CODE">Mã bí mật (Nhập tay)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Kiểu giảm</label>
                <select value={newVoucher.discount_type} onChange={(e) => setNewVoucher({ ...newVoucher, discount_type: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white">
                  <option value="percent">%</option>
                  <option value="fixed">VNĐ</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Giá trị</label>
                <input required type="number" min={1} value={newVoucher.discount_value} onChange={(e) => setNewVoucher({ ...newVoucher, discount_value: Number(e.target.value) })} className="w-full px-2 py-2 rounded-lg border border-slate-300" />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Đơn tối thiểu (VNĐ)</label>
              <input required type="number" min={0} value={newVoucher.min_order_value} onChange={(e) => setNewVoucher({ ...newVoucher, min_order_value: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tổng số lượt</label>
                <input required type="number" min={1} value={newVoucher.usage_limit} onChange={(e) => setNewVoucher({ ...newVoucher, usage_limit: Number(e.target.value) })} className="w-full px-2 py-2 rounded-lg border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Lượt / khách</label>
                <input required type="number" min={1} value={newVoucher.per_user_limit} onChange={(e) => setNewVoucher({ ...newVoucher, per_user_limit: Number(e.target.value) })} className="w-full px-2 py-2 rounded-lg border border-slate-300" />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Thời gian bắt đầu</label>
              <input required type="datetime-local" value={newVoucher.start_at} onChange={(e) => setNewVoucher({ ...newVoucher, start_at: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Thời gian hết hạn</label>
              <input required type="datetime-local" value={newVoucher.end_at} onChange={(e) => setNewVoucher({ ...newVoucher, end_at: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-slate-300" />
            </div>
            <button type="submit" className="lg:col-span-4 py-2.5 px-4 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700">+ Phát hành mã khuyến mãi</button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="md:hidden px-3 py-2 bg-slate-50/90 border-b border-slate-100 text-[11px] font-medium text-slate-500 flex items-center justify-between">
              <span>Danh sách mã khuyến mãi</span>
              <span>Vuốt ngang để xem đầy đủ →</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="p-3">Mã khuyến mãi</th>
                  <th className="p-3">Phân phối</th>
                  <th className="p-3">Lượt lưu / Sử dụng</th>
                  <th className="p-3">Thời gian áp dụng</th>
                  <th className="p-3">Trạng thái</th>
                  <th className="p-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vouchers.map((v) => {
                  const vst = getVoucherStatusMeta(v.computed_status);
                  return (
                    <tr key={v.id}>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{v.code}</div>
                        <div className="text-xs text-slate-500">{v.description}</div>
                      </td>
                      <td className="p-3 text-xs font-semibold whitespace-nowrap">
                        {v.distribution_type === 'MANUAL_CODE' ? 'Mã bí mật' : 'Lưu ví công khai'}
                      </td>
                      <td className="p-3 text-xs">
                        Lưu: <strong>{v.claimed_count}</strong> · Dùng: <strong>{v.used_count}</strong> / {v.usage_limit} (Tối đa {v.per_user_limit}/khách)
                      </td>
                      <td className="p-3 text-xs text-slate-600 whitespace-nowrap">
                        <div>Từ: {formatDateTimeVN(v.start_at)}</div>
                        <div>Đến: {formatDateTimeVN(v.end_at)}</div>
                      </td>
                      <td className="p-3">
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold whitespace-nowrap ${vst.badge}`}>
                          {vst.label}
                        </span>
                      </td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <button onClick={() => toggleVoucherLock(v)} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800">
                          {v.is_active ? 'Tạm khóa' : 'Mở khóa'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CRM / CUSTOMERS */}
      {tab === 'crm' && (
        <div className="space-y-3">
          <input
            value={crmQuery}
            onChange={(e) => setCrmQuery(e.target.value)}
            placeholder={`Tìm kiếm khách hàng theo tên, email, hạng thành viên (${filteredCustomers.length}/${customers.length})...`}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
          />
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600 sticky top-0">
                <tr>
                  <th className="p-3">Khách hàng</th>
                  <th className="p-3">Email</th>
                  <th className="p-3">Đơn hoàn thành</th>
                  <th className="p-3">Tổng chi tiêu</th>
                  <th className="p-3">Hạng thành viên</th>
                  <th className="p-3 text-right">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((c) => (
                  <tr key={c.id}>
                    <td className="p-3 font-medium">{c.full_name}</td>
                    <td className="p-3 text-xs">{c.email}</td>
                    <td className="p-3">{c.completed_orders}</td>
                    <td className="p-3 font-bold">{formatVND(c.total_spent)}</td>
                    <td className="p-3"><span className="px-2.5 py-0.5 rounded-full bg-rose-50 text-brand-700 text-xs font-bold">{c.tier}</span></td>
                    <td className="p-3 text-right">
                      <button
                        onClick={() => toggleLockCustomer(c)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${c.is_locked ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-red-50 text-red-700 hover:bg-red-100'}`}
                      >
                        {c.is_locked ? 'Mở khóa TK' : 'Khóa tài khoản'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SHIPPING */}
      {tab === 'shipping' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h2 className="font-bold text-slate-900">Biểu phí & Phương thức vận chuyển</h2>
          {shipMethods.map((m) => {
            const d = shipDrafts[m.id] || m;
            return (
              <div key={m.id} className="p-4 rounded-xl border border-slate-200 grid sm:grid-cols-6 gap-2.5 items-end text-xs">
                <div className="sm:col-span-2">
                  <div className="font-bold text-sm text-slate-900">{m.name}</div>
                  <div className="text-slate-500 mt-0.5">Mã: {m.code} · Khu vực: {ZONE_LABEL[m.zone] || m.zone}</div>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Phí giao hàng (đ)</label>
                  <input type="number" min={0} value={d.fee} onChange={(e) => setShipDrafts({ ...shipDrafts, [m.id]: { ...d, fee: e.target.value } })} className="w-full px-2.5 py-1.5 rounded-lg border" />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Miễn phí từ (đ)</label>
                  <input type="number" min={0} value={d.free_shipping_threshold} onChange={(e) => setShipDrafts({ ...shipDrafts, [m.id]: { ...d, free_shipping_threshold: e.target.value } })} className="w-full px-2.5 py-1.5 rounded-lg border" />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Thời gian dự kiến</label>
                  <input value={d.estimated_days} onChange={(e) => setShipDrafts({ ...shipDrafts, [m.id]: { ...d, estimated_days: e.target.value } })} className="w-full px-2.5 py-1.5 rounded-lg border" />
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => saveShipping(m)} className="flex-1 py-2 px-2.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800">Lưu</button>
                  <button
                    onClick={() => runAction(() => api.put(`/shipping/admin/methods/${m.id}`, { is_active: m.is_active ? 0 : 1 }), `Đã ${m.is_active ? 'tắt' : 'bật'} phương thức ${m.name}.`)}
                    className={`px-3 py-2 rounded-lg font-semibold ${m.is_active ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}
                  >
                    {m.is_active ? 'Tắt' : 'Bật'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* RECOMMENDATION RULES */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <form onSubmit={createRule} className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 grid sm:grid-cols-5 gap-3 text-xs items-end">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-600 mb-1">Tên quy tắc ưu tiên</label>
              <input required placeholder="VD: Ưu tiên quà 8/3" value={newRule.name} onChange={(e) => setNewRule({ ...newRule, name: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Dịp lễ áp dụng</label>
              <input placeholder="VD: Valentine" value={newRule.occasion_tag} onChange={(e) => setNewRule({ ...newRule, occasion_tag: e.target.value })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Trọng số ưu tiên</label>
              <input type="number" value={newRule.boost_score} onChange={(e) => setNewRule({ ...newRule, boost_score: Number(e.target.value) })} className="w-full px-2.5 py-2 rounded-lg border border-slate-300" />
            </div>
            <button type="submit" className="py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700">+ Thêm quy tắc</button>
          </form>
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2 text-sm">
            {rules.map((r) => (
              <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <span className="font-bold text-slate-900">{r.name}</span>
                  <span className="ml-2 text-xs text-slate-500">
                    Dịp: {r.occasion_tag || 'Mọi dịp'} · Đối tượng: {r.recipient_tag || 'Tất cả'} · Trọng số +{r.boost_score}
                  </span>
                </div>
                <button
                  onClick={() => toggleRule(r)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${r.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}
                >
                  {r.is_active ? 'Đang bật' : 'Đang tắt'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* REVIEWS */}
      {tab === 'reviews' && (
        <div className="space-y-3">
          <input
            value={revQuery}
            onChange={(e) => setRevQuery(e.target.value)}
            placeholder={`Tìm đánh giá theo tên sản phẩm, khách hàng (${filteredReviews.length}/${reviews.length})...`}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
          />
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 max-h-[560px] overflow-y-auto">
            {filteredReviews.map((r) => {
              const draft = reviewDrafts[r.id] ?? r.admin_reply ?? '';
              return (
                <div key={r.id} className="p-3.5 rounded-xl border border-slate-200 space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div>
                      <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{r.full_name} · {r.product_name} ({r.rating}★)</span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${r.status === 'VISIBLE' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                          {r.status === 'VISIBLE' ? 'Đang hiển thị' : 'Đã ẩn'}
                        </span>
                      </div>
                      <div className="text-slate-600 mt-1">{r.comment}</div>
                      {r.admin_reply && <div className="text-brand-700 mt-1 font-medium">Phản hồi hiện tại: {r.admin_reply}</div>}
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        onClick={() => moderateReview(r.id, r.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE', r.admin_reply)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-800 font-semibold hover:bg-slate-200"
                      >
                        {r.status === 'VISIBLE' ? 'Ẩn' : 'Hiện'}
                      </button>
                      <button onClick={() => deleteReview(r.id)} className="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 font-semibold hover:bg-red-100">Xóa</button>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={draft}
                      onChange={(e) => setReviewDrafts({ ...reviewDrafts, [r.id]: e.target.value })}
                      placeholder="Nhập phản hồi của cửa hàng..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300"
                    />
                    <button
                      type="button"
                      onClick={() => moderateReview(r.id, 'VISIBLE', draft.trim() || 'Cảm ơn bạn đã tin tưởng và ủng hộ GiftCraft!')}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 shrink-0"
                    >
                      Gửi phản hồi
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* RETURNS & REFUNDS */}
      {tab === 'returns' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
          {returns.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có yêu cầu đổi trả hoặc khiếu nại nào.</p>
          ) : (
            returns.map((r) => {
              const rst = getReturnStatusMeta(r.status);
              return (
                <div key={r.id} className="p-4 rounded-xl border border-slate-200 flex flex-wrap justify-between items-center gap-4 text-sm">
                  <div>
                    <div className="font-bold flex flex-wrap items-center gap-2">
                      <span>Đơn {r.order_code} – {r.full_name}</span>
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${rst.badge}`}>{rst.label}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      Lý do: {r.reason} · Mức hoàn tối đa: <strong>{formatVND(r.refund_amount)}</strong>
                    </div>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {r.status === 'PENDING' && (
                      <>
                        <button onClick={() => processReturn(r.id, 'APPROVED', false, 'Đã duyệt – chờ nhận hàng hoàn kiểm tra')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">
                          Duyệt nhận hàng hoàn
                        </button>
                        <button onClick={() => processReturn(r.id, 'REJECTED', false, 'Không đủ điều kiện đổi trả')} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
                          Từ chối
                        </button>
                      </>
                    )}
                    {r.status === 'APPROVED' && (
                      <>
                        <button onClick={() => processReturn(r.id, 'REFUNDED', true, 'Hàng nguyên vẹn – hoàn tiền & nhập lại kho')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                          Hoàn tiền & Nhập kho
                        </button>
                        <button onClick={() => processReturn(r.id, 'REFUNDED', false, 'Hàng hỏng/vỡ – hoàn tiền không nhập kho')} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold">
                          Hoàn tiền (Hàng hỏng)
                        </button>
                        <button onClick={() => processReturn(r.id, 'REJECTED', false, 'Hàng hoàn không đúng mô tả')} className="px-3 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
                          Từ chối
                        </button>
                      </>
                    )}
                    {['REFUNDED', 'REJECTED'].includes(r.status) && (
                      <span className="text-xs text-slate-500 italic">Đã đóng · {r.admin_note}</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* MODAL: Professional Stock Adjustment (Replaces hardcoded +20 button) */}
      {stockModalProd && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form onSubmit={submitStockAdjustment} className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Điều chỉnh tồn kho</h3>
                <p className="text-xs text-slate-500 mt-0.5">Mọi thao tác nhập/xuất đều lưu vào lịch sử kho.</p>
              </div>
              <button type="button" onClick={() => setStockModalProd(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <ProductImage src={stockModalProd.image_url} alt={stockModalProd.name} className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0" />
              <div className="min-w-0">
                <div className="font-bold text-sm text-slate-900 truncate">{stockModalProd.name}</div>
                <div className="text-xs text-slate-500 font-mono">{stockModalProd.sku} · Tồn hiện tại: <strong className="text-slate-900">{stockModalProd.stock}</strong></div>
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
                <ArrowUpCircle className="w-4 h-4" /> Nhập kho (+)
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
                <ArrowDownCircle className="w-4 h-4" /> Xuất / Giảm (-)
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
                  <span className={`font-extrabold text-sm ${previewNextStock < 0 ? 'text-red-600' : 'text-slate-900'}`}>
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

      {/* MODAL: Professional Product Edit */}
      {editingProd && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form onSubmit={saveEditProduct} className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Chỉnh sửa sản phẩm ({editingProd.sku})</h3>
                <p className="text-xs text-slate-500 mt-0.5">Cập nhật giá bán, giá vốn, sức chứa hoặc hình ảnh.</p>
              </div>
              <button type="button" onClick={() => setEditingProd(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <ProductImage src={editingProd.image_url} alt={editingProd.name} className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0" />
              <div className="flex-1 min-w-0">
                <label className="block font-semibold text-slate-700 mb-1">Tên sản phẩm</label>
                <input
                  required
                  value={editingProd.name}
                  onChange={(e) => setEditingProd({ ...editingProd, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Giá vốn (VNĐ)</label>
                <input type="number" min={0} value={editingProd.cost_price} onChange={(e) => setEditingProd({ ...editingProd, cost_price: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Giá bán (VNĐ)</label>
                <input type="number" min={0} value={editingProd.price} onChange={(e) => setEditingProd({ ...editingProd, price: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-brand-700" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {editingProd.item_type === 'box' ? 'Sức chứa tối đa (đv)' : 'Đơn vị sức chứa (đv)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={editingProd.item_type === 'box' ? editingProd.max_capacity : editingProd.capacity_units}
                  onChange={(e) =>
                    setEditingProd(
                      editingProd.item_type === 'box'
                        ? { ...editingProd, max_capacity: e.target.value }
                        : { ...editingProd, capacity_units: e.target.value }
                    )
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Đường dẫn hình ảnh</label>
              <input
                value={editingProd.image_url || ''}
                onChange={(e) => setEditingProd({ ...editingProd, image_url: e.target.value })}
                placeholder="/images/products/SP001.jpg"
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditingProd(null)} className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50">
                Hủy
              </button>
              <button type="submit" className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700">
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Gmail SMTP Connectivity & Delivery Test */}
      {smtpModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl border border-slate-200 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-brand-600" /> Kiểm tra Gmail SMTP
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Xác minh kết nối SMTP và thử gửi email kiểm tra trực tiếp tới Gmail.
                </p>
              </div>
              <button
                type="button"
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
                Lưu ý: Hiện hệ thống tự động gửi mã OTP 6 chữ số qua Gmail ở bước <strong>Đăng ký tài khoản mới</strong>.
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
                  {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Kiểm tra kết nối
                </button>
                <button
                  type="submit"
                  disabled={smtpTesting || !smtpTestEmail.trim()}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  {smtpTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Gửi email thử
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
