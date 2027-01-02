import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, Mail, X } from 'lucide-react';
import api from '../api/client';
import AuditLogTab from '../components/admin/AuditLogTab';
import CombosTab from '../components/admin/CombosTab';
import CrmTab from '../components/admin/CrmTab';
import DashboardTab, { SmtpCheckModal } from '../components/admin/DashboardTab';
import OrdersTab, { useOrderOperations } from '../components/admin/OrdersTab';
import ProductDialog from '../components/admin/ProductDialog';
import ProductsTab, { StockAdjustmentModal } from '../components/admin/ProductsTab';
import ReturnsTab from '../components/admin/ReturnsTab';
import ReviewsTab from '../components/admin/ReviewsTab';
import RulesTab from '../components/admin/RulesTab';
import ShippingTab from '../components/admin/ShippingTab';
import VoucherTab from '../components/admin/VoucherTab';
import { useAuth } from '../context/AuthContext';
import { ADMIN_NAV_ITEMS, getAdminNavItems, resolveAdminTab, tabBadgeCounts } from '../utils/adminNav';

export default function AdminDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const tab = resolveAdminTab(searchParams.get('tab'), user?.role);
  const setTab = (nextTab, extra = {}) => setSearchParams({ tab: nextTab, ...extra });
  const lowStockOnly = tab === 'products' && searchParams.get('view') === 'low-stock';

  const [actionCounts, setActionCounts] = useState({});
  const [reloadKey, setReloadKey] = useState(0);

  // Shared real-data toggle & dashboard date filters
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [dateBasis, setDateBasis] = useState('completed');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Core shared data
  const [dash, setDash] = useState(null);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [queueRequest, setQueueRequest] = useState(null);

  // Cross-tab modals
  const [editingProd, setEditingProd] = useState(null);
  const [stockModalProd, setStockModalProd] = useState(null);
  const [smtpModalOpen, setSmtpModalOpen] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(null);
  const [mailLikelyBlocked, setMailLikelyBlocked] = useState(false);

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const productsById = useMemo(() => {
    const map = {};
    for (const p of products) map[p.id] = p;
    return map;
  }, [products]);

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
    if (['orders', 'products', 'combos', 'returns'].includes(tab)) {
      requests.push(load('/admin/products', (d) => setProducts(d.data || []), { limit: 200 }));
    }
    if (['products', 'combos'].includes(tab)) {
      requests.push(load('/categories', (d) => setCategories(d.data || [])));
    }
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

  const {
    openOrderDetail,
    handleOrderAction,
    openPrintForOrders,
    openReturnProcessModal,
    returnModalLoading,
    printLoading,
    orderModals,
  } = useOrderOperations({
    productsById,
    isAdmin,
    runAction,
    onError: setErr,
    onCloseOrderDetail: () => {
      if (searchParams.get('orderId')) setSearchParams({ tab });
    },
  });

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
      .then((res) => {
        setSmtpConfigured(Boolean(res.data.data.smtp_configured));
        setMailLikelyBlocked(Boolean(res.data.data.likely_blocked));
      })
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [tab, includeSimulated, dateBasis]);

  useEffect(() => {
    if (orderIdParam && Number(orderIdParam) > 0) {
      openOrderDetail(Number(orderIdParam));
    }
  }, [orderIdParam]);

  const openOrderQueue = (chip) => {
    setQueueRequest({ chip, nonce: Date.now() });
    setTab('orders');
  };

  const openAlert = (key) => {
    if (['pending_refund', 'overdue', 'stale_confirmation'].includes(key)) openOrderQueue(key);
    else if (key === 'returns') {
      if (!Number(actionCounts.returns) && Number(actionCounts.return_stock_pending)) openOrderQueue('return_pending');
      else setTab('returns');
    } else if (key === 'low_ratings') setTab('reviews', { rating: 'low' });
    else setTab('products', { view: 'low-stock' });
  };

  const exportCsv = async () => {
    setErr('');
    try {
      const params = { include_simulated: includeSimulated ? 1 : 0, date_basis: dateBasis };
      if (dateFrom) params.from = dateFrom;
      if (dateTo) params.to = dateTo;
      const res = await api.get('/admin/analytics/export-csv', { params, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `giftcraft-revenue-report${includeSimulated ? '-all' : '-real'}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setErr('Xuất báo cáo CSV thất bại.');
    }
  };

  const tabBadges = tabBadgeCounts(actionCounts);
  const currentNavMeta = ADMIN_NAV_ITEMS.find((x) => x.key === tab) || ADMIN_NAV_ITEMS[0];

  const simToggleControl = (
    <label className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer select-none text-xs font-semibold text-slate-700 hover:bg-slate-100 transition">
      <input
        type="checkbox"
        checked={includeSimulated}
        onChange={(e) => setIncludeSimulated(e.target.checked)}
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
              onClick={() => setSmtpModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition ${
                smtpConfigured && !mailLikelyBlocked
                  ? 'bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                  : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <Mail className="w-4 h-4" aria-hidden="true" />
              <span>{smtpConfigured && !mailLikelyBlocked ? 'Gửi thư: Sẵn sàng' : 'Kiểm tra gửi thư'}</span>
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

      {/* Floating Status / Error Toast */}
      {(err || msg) && (
        <div
          role={err ? 'alert' : 'status'}
          className={`fixed z-[80] left-3 right-3 top-3 md:top-auto md:left-auto md:right-5 md:bottom-5 md:max-w-md p-3.5 rounded-xl border shadow-lg text-sm font-medium flex items-start gap-2 ${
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

      {/* Active Tab Content */}
      {tab === 'dashboard' && (
        <DashboardTab
          dash={dash}
          actionCounts={actionCounts}
          simToggle={simToggleControl}
          dateBasis={dateBasis}
          onDateBasisChange={setDateBasis}
          dateFrom={dateFrom}
          onDateFromChange={setDateFrom}
          dateTo={dateTo}
          onDateToChange={setDateTo}
          onFilter={loadAll}
          onOpenAlert={openAlert}
          onOpenOrderQueue={openOrderQueue}
          onOpenStockModal={(p) => { setStockModalProd(p); setErr(''); }}
        />
      )}

      {tab === 'orders' && (
        <OrdersTab
          isAdmin={isAdmin}
          includeSimulated={includeSimulated}
          simToggle={simToggleControl}
          actionCounts={actionCounts}
          reloadKey={reloadKey}
          queueRequest={queueRequest}
          runAction={runAction}
          onError={setErr}
          onMessage={setMsg}
          onOpenOrder={openOrderDetail}
          onOrderAction={handleOrderAction}
          onOpenPrint={openPrintForOrders}
          printLoading={printLoading}
        />
      )}

      {tab === 'products' && (
        <ProductsTab
          products={products}
          isAdmin={isAdmin}
          lowStockOnly={lowStockOnly}
          lowStockCount={actionCounts.low_stock}
          reloadKey={reloadKey}
          runAction={runAction}
          onError={setErr}
          onToggleLowStock={() => setTab('products', lowStockOnly ? {} : { view: 'low-stock' })}
          onEditProduct={setEditingProd}
          onOpenStockModal={(p) => { setStockModalProd(p); setErr(''); }}
          onOpenOrder={openOrderDetail}
        />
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
          products={products}
          reloadKey={reloadKey}
          runAction={runAction}
          onError={setErr}
          onOpenOrder={openOrderDetail}
          onRefund={openReturnProcessModal}
          refundLoading={returnModalLoading}
        />
      )}
      {tab === 'audit' && isAdmin && <AuditLogTab reloadKey={reloadKey} onError={setErr} />}

      {/* Cross-Tab Modals */}
      {orderModals}

      <StockAdjustmentModal
        product={stockModalProd}
        onClose={() => setStockModalProd(null)}
        runAction={runAction}
        onError={setErr}
      />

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

      <SmtpCheckModal
        open={smtpModalOpen}
        onClose={() => setSmtpModalOpen(false)}
        smtpConfigured={smtpConfigured}
        mailLikelyBlocked={mailLikelyBlocked}
        onStatusUpdate={({ configured, likelyBlocked }) => {
          setSmtpConfigured(configured);
          setMailLikelyBlocked(likelyBlocked);
        }}
      />
    </div>
  );
}
