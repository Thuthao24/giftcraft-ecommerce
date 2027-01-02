import React, { useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Download,
  Eye,
  EyeOff,
  PackagePlus,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { formatDateTimeVN, getItemTypeMeta } from '../../utils/labels';
import ProductImage from '../ProductImage';
import { Button, Empty, Field, Pager, useSubmitOnce } from './ui';

const STOCK_REASON_PRESETS = [
  'Nhập lô hàng mới từ nhà cung cấp',
  'Kiểm kê điều chỉnh tồn kho thực tế',
  'Chuyển kho nội bộ',
  'Xuất hủy hàng lỗi / hư hỏng',
];

function isLowStock(p) {
  return Number(p.stock) <= Number(p.low_stock_threshold ?? (['box', 'card', 'wrap'].includes(p.item_type) ? 15 : 5));
}

export function StockAdjustmentModal({ product, onClose, runAction, onError }) {
  const [submitting, runOnce] = useSubmitOnce(runAction);
  const [stockDirection, setStockDirection] = useState('in');
  const [stockQty, setStockQty] = useState('10');
  const [stockReason, setStockReason] = useState(STOCK_REASON_PRESETS[0]);

  useEffect(() => {
    if (product) {
      setStockDirection('in');
      setStockQty('10');
      setStockReason(STOCK_REASON_PRESETS[0]);
    }
  }, [product?.id]);

  if (!product) return null;

  const previewNextStock =
    Number(product.stock) +
    (stockDirection === 'in'
      ? Math.max(0, Math.trunc(Number(stockQty) || 0))
      : -Math.max(0, Math.trunc(Number(stockQty) || 0)));

  const submitStockAdjustment = (e) => {
    e.preventDefault();
    if (submitting) return;
    const rawQty = Math.trunc(Number(stockQty));
    if (!Number.isInteger(rawQty) || rawQty < 1) {
      onError('Vui lòng nhập số lượng nguyên lớn hơn 0.');
      return;
    }
    const delta = stockDirection === 'in' ? rawQty : -rawQty;
    const nextStock = Number(product.stock) + delta;
    if (nextStock < 0) {
      onError(`Không thể xuất vượt quá tồn kho hiện tại (${product.stock}).`);
      return;
    }
    runOnce(async () => {
      await api.post(`/admin/products/${product.id}/restock`, {
        quantity: delta,
        reason: stockReason.trim() || (delta > 0 ? 'Nhập kho quản trị' : 'Điều chỉnh giảm tồn kho'),
      });
      onClose();
    }, `Đã ${delta > 0 ? `nhập thêm ${rawQty}` : `xuất giảm ${rawQty}`} sản phẩm ${product.sku} (tồn mới: ${nextStock}).`);
  };

  return (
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
          <button type="button" aria-label="Đóng" disabled={submitting} onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-50">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
          <ProductImage src={product.image_url} alt={product.name} className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0" />
          <div className="min-w-0">
            <div className="font-bold text-sm text-slate-900 truncate">{product.name}</div>
            <div className="text-xs text-slate-500 font-mono">
              {product.sku} · Tồn hiện tại: <strong className="text-slate-900">{product.stock}</strong>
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
            <label htmlFor="stock-qty-input" className="block font-semibold text-slate-700 mb-1">
              Số lượng {stockDirection === 'in' ? 'nhập thêm' : 'giảm bớt'}
            </label>
            <input
              id="stock-qty-input"
              required
              type="number"
              min={1}
              max={stockDirection === 'out' ? Math.max(1, Number(product.stock)) : 10000}
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-base sm:text-sm font-bold focus:outline-none focus:border-brand-500"
            />
            <div className="mt-2 p-2.5 rounded-lg bg-slate-50 flex items-center justify-between">
              <span className="text-slate-600">Tồn kho sau cập nhật:</span>
              <span className={`font-extrabold text-sm tabular-nums ${previewNextStock < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                {product.stock} → {previewNextStock}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="stock-reason-input" className="block font-semibold text-slate-700 mb-1">Lý do điều chỉnh</label>
            <input
              id="stock-reason-input"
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
            disabled={submitting}
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={submitting || previewNextStock < 0}
            className="flex-1 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50"
          >
            {submitting ? 'Đang lưu...' : 'Xác nhận cập nhật'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function ProductsTab({
  products,
  isAdmin,
  lowStockOnly,
  lowStockCount,
  reloadKey,
  runAction,
  onError,
  onToggleLowStock,
  onEditProduct,
  onOpenStockModal,
  onOpenOrder,
}) {
  const [prodQuery, setProdQuery] = useState('');
  const [prodTypeFilter, setProdTypeFilter] = useState('');
  const [prodStatusFilter, setProdStatusFilter] = useState('active');
  const [newCat, setNewCat] = useState({ name: '', slug: '', description: '' });
  const [newCatOpen, setNewCatOpen] = useState(false);

  const [invLogs, setInvLogs] = useState([]);
  const [invLogPagination, setInvLogPagination] = useState({ total: 0, page: 1, limit: 25, total_pages: 1 });
  const [invFilterProductId, setInvFilterProductId] = useState('');
  const [invFilterDirection, setInvFilterDirection] = useState('');
  const [invFilterFrom, setInvFilterFrom] = useState('');
  const [invFilterTo, setInvFilterTo] = useState('');
  const [invLogPage, setInvLogPage] = useState(1);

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
      onError(e.response?.data?.message || 'Không thể tải nhật ký tồn kho.');
    }
  };

  useEffect(() => {
    loadInventoryLogs();
  }, [invLogPage, reloadKey]);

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

  const exportInventoryLogsCsv = async () => {
    onError('');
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
      onError(e.response?.data?.message || 'Xuất CSV kiểm kê kho thất bại.');
    }
  };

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

  return (
    <div className="space-y-6">
      {isAdmin && (
        <div className="space-y-3">
          <div className="flex flex-wrap justify-end gap-2">
            <Button aria-expanded={newCatOpen} onClick={() => setNewCatOpen((open) => !open)}>
              Thêm danh mục
            </Button>
            <Button kind="primary" onClick={() => onEditProduct({})}>
              <Plus className="w-4 h-4" aria-hidden="true" /> Thêm sản phẩm
            </Button>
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
          onClick={onToggleLowStock}
          className={`min-h-[40px] px-3.5 rounded-xl border font-semibold ${
            lowStockOnly ? 'bg-red-600 border-red-600 text-white' : 'border-slate-300 bg-white text-slate-700'
          }`}
        >
          Sắp hết hàng ({Number(lowStockCount || 0)})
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
                          onClick={() => onEditProduct(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 text-xs font-semibold transition"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenStockModal(p)}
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
            <label htmlFor="inv-filter-product" className="block font-semibold text-slate-600 mb-1">Sản phẩm</label>
            <select
              id="inv-filter-product"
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
            <label htmlFor="inv-filter-dir" className="block font-semibold text-slate-600 mb-1">Chiều biến động</label>
            <select
              id="inv-filter-dir"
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
            <label htmlFor="inv-filter-from" className="block font-semibold text-slate-600 mb-1">Từ ngày</label>
            <input
              id="inv-filter-from"
              type="date"
              value={invFilterFrom}
              onChange={(e) => setInvFilterFrom(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            />
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="inv-filter-to" className="block font-semibold text-slate-600 mb-1">Đến ngày</label>
            <input
              id="inv-filter-to"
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
                          onClick={() => onOpenOrder(l.ref_order_id)}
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
  );
}
