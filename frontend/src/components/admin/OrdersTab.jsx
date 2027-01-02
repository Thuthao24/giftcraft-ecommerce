import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Gift,
  Loader2,
  Package,
  Printer,
  RefreshCw,
  Search,
  Truck,
  X,
} from 'lucide-react';
import api, { formatVND } from '../../api/client';
import PrintOrderSlips from '../PrintOrderSlips';
import ReasonDialog from '../ReasonDialog';
import {
  ORDER_STATUS_META,
  formatDateTimeVN,
  formatHubLabel,
  getOrderStatusMeta,
  getPaymentStatusMeta,
  getRefundStatusMeta,
  getReturnStatusMeta,
} from '../../utils/labels';
import { comboTitle, extractOrderRestockableItems, resolveBoxPartSku, resolveItemSku, restockPayload } from '../../utils/restock';
import { BulkConfirmDialog, CompleteDialog, EditOrderDialog, RedeliverDialog } from './OrderDialogs';
import OrderRows, { OrderActions } from './OrderRows';
import RestockChecklist from './RestockChecklist';
import { faultyItems } from './ReturnsTab';
import { Pager, useSubmitOnce } from './ui';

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
  { key: 'overdue', label: 'Đơn trễ hẹn', alert: true },
  { key: 'stale_confirmation', label: 'Chờ xác nhận quá lâu', alert: true },
  { key: 'urgent_today', label: 'Cần giao hôm nay' },
  { key: 'hide_price', label: 'Đơn Ẩn giá' },
  { key: 'pending_refund', label: 'Chờ hoàn tiền', alert: true },
  { key: 'return_pending', label: 'Chờ nhận hàng hoàn', alert: true },
];

const CHIP_COUNT_KEYS = {
  overdue: 'overdue',
  stale_confirmation: 'stale_confirmation',
  pending_refund: 'pending_refund',
  return_pending: 'return_stock_pending',
};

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

export function useOrderOperations({ productsById, isAdmin, runAction, onError, onCloseOrderDetail }) {
  const [submitting, runOnce] = useSubmitOnce(runAction);
  const [orderDetail, setOrderDetail] = useState(null);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);

  const [printSlipOrders, setPrintSlipOrders] = useState([]);
  const [printSlipMode, setPrintSlipMode] = useState('packing');
  const [printLoading, setPrintLoading] = useState(false);

  const [shippingModalOrder, setShippingModalOrder] = useState(null);
  const [shipCarrier, setShipCarrier] = useState('GHN');
  const [shipTrackingCode, setShipTrackingCode] = useState('');
  const [shipLocationNote, setShipLocationNote] = useState('');
  const [shipFormError, setShipFormError] = useState('');

  const [statusConfirmModal, setStatusConfirmModal] = useState(null);
  const [returnReceiptModal, setReturnReceiptModal] = useState(null);
  const [returnReceiptNote, setReturnReceiptNote] = useState('');
  const [orderDialog, setOrderDialog] = useState(null);

  const [refundModalOrder, setRefundModalOrder] = useState(null);
  const [refundAmountActual, setRefundAmountActual] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [refundNote, setRefundNote] = useState('');

  const [returnProcessModal, setReturnProcessModal] = useState(null);
  const [returnRefundAmount, setReturnRefundAmount] = useState('');
  const [returnRefundRef, setReturnRefundRef] = useState('');
  const [returnAdminNote, setReturnAdminNote] = useState('');
  const [returnModalLoading, setReturnModalLoading] = useState(false);

  const closeOrderDetail = () => {
    setOrderDetail(null);
    onCloseOrderDetail?.();
  };

  const openOrderDetail = async (id) => {
    onError('');
    setOrderDetailLoading(true);
    try {
      const res = await api.get(`/orders/${id}`);
      setOrderDetail(res.data.data);
    } catch (e) {
      onError(e.response?.data?.message || 'Không thể tải chi tiết đơn hàng.');
    } finally {
      setOrderDetailLoading(false);
    }
  };

  const openPrintForOrders = async (orderOrIds, mode = 'packing') => {
    onError('');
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
      onError(e.response?.data?.message || 'Không thể tải dữ liệu chi tiết đơn để in phiếu.');
    } finally {
      setPrintLoading(false);
    }
  };

  const openShippingModal = (order) => {
    setShippingModalOrder(order);
    setShipCarrier(order.carrier_name && CARRIER_OPTIONS.some((c) => c.value === order.carrier_name) ? order.carrier_name : 'GHN');
    setShipTrackingCode(order.tracking_code || '');
    setShipLocationNote('');
    setShipFormError('');
  };

  const submitShippingModal = async (e) => {
    e.preventDefault();
    if (submitting || !shippingModalOrder) return;
    const isInternal = shipCarrier === 'Nội bộ GiftCraft';
    const cleanCode = shipTrackingCode.trim();
    if (!isInternal && !cleanCode) {
      setShipFormError('Bắt buộc nhập mã vận đơn thực tế từ ĐVVC (chỉ miễn khi chọn "Nội bộ GiftCraft").');
      return;
    }
    const target = shippingModalOrder;
    setShipFormError('');
    await runOnce(async () => {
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

  const afterOrderSaved = async (order, message) => {
    setOrderDialog(null);
    await runAction(async () => {
      if (orderDetail && orderDetail.id === order.id) setOrderDetail((await api.get(`/orders/${order.id}`)).data.data);
    }, message);
  };

  const openReturnReceiptModal = async (order) => {
    onError('');
    try {
      const detail =
        orderDetail && orderDetail.id === order.id
          ? orderDetail
          : (await api.get(`/orders/${order.id}`)).data.data;
      const items = extractOrderRestockableItems(detail, productsById);
      setReturnReceiptModal({ order: detail, items });
      setReturnReceiptNote('');
    } catch (e) {
      onError(e.response?.data?.message || 'Không thể tải danh sách sản phẩm trong đơn để kiểm kho hoàn.');
    }
  };

  const submitReturnReceipt = async (e) => {
    e.preventDefault();
    if (submitting || !returnReceiptModal) return;
    const { order, items } = returnReceiptModal;
    const restockItems = restockPayload(items);

    await runOnce(async () => {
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

  const openRefundModal = async (order) => {
    onError('');
    try {
      const detail = orderDetail?.id === order.id ? orderDetail : (await api.get(`/orders/${order.id}`)).data.data;
      const waiting = (detail.payments || []).filter((p) => p.status === 'PENDING_REFUND').reduce((sum, p) => sum + Number(p.amount), 0);
      const refundable = waiting || Number(detail.total_amount || 0);
      setRefundModalOrder({ ...order, ...detail, refundable });
      setRefundAmountActual(String(refundable));
      setRefundReference('');
      setRefundNote('');
    } catch (e) {
      onError(e.response?.data?.message || 'Chưa tải được đơn cần hoàn tiền. Vui lòng thử lại.');
    }
  };

  const submitCompleteRefund = async (e) => {
    e.preventDefault();
    if (submitting || !refundModalOrder) return;
    const amt = Number(refundAmountActual);
    if (!Number.isFinite(amt) || amt <= 0 || amt > refundModalOrder.refundable) {
      onError(`Số tiền hoàn phải từ 1đ đến ${formatVND(refundModalOrder.refundable)}.`);
      return;
    }
    if (!refundReference.trim()) {
      onError('Vui lòng nhập mã giao dịch chuyển khoản / đối soát hoàn tiền.');
      return;
    }
    const target = refundModalOrder;
    await runOnce(async () => {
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

  const openReturnProcessModal = async (ret) => {
    onError('');
    setReturnModalLoading(true);
    try {
      const res = await api.get(`/orders/${ret.order_id}`);
      const detail = res.data.data;
      const faulty = new Map(faultyItems(ret).map((f) => [Number(f.product_id), Number(f.quantity || 1)]));
      const items = extractOrderRestockableItems(detail, productsById).map((item) => {
        const good = item.maxQty - (faulty.get(item.product_id) || 0);
        return faulty.has(item.product_id) ? { ...item, selected: good > 0, quantity: Math.max(1, good), faulty: true } : item;
      });
      setReturnProcessModal({ ret, orderDetail: detail, items });
      setReturnRefundAmount(String(Number(ret.suggested_refund || detail.total_amount || 0)));
      setReturnRefundRef(ret.refund_reference || '');
      setReturnAdminNote('Đã kiểm tra hàng hoàn và xử lý hoàn tiền cho khách.');
    } catch (e) {
      onError(e.response?.data?.message || 'Không thể tải chi tiết đơn hàng cho yêu cầu đổi trả.');
    } finally {
      setReturnModalLoading(false);
    }
  };

  // FIX-73: same rule as the server, paying back all the goods cancels the sale even when the delivery fee is kept
  const returnGoodsPaid = Math.max(
    0,
    Number(returnProcessModal?.orderDetail?.subtotal || 0) - Number(returnProcessModal?.orderDetail?.discount_amount || 0)
  );

  const submitReturnRefundModal = async (e) => {
    e.preventDefault();
    if (submitting || !returnProcessModal) return;
    const { ret, items } = returnProcessModal;
    const amt = Number(returnRefundAmount);
    const maxAmt = Number(ret.total_amount || returnProcessModal.orderDetail?.total_amount || 0);
    if (!Number.isFinite(amt) || amt <= 0 || (maxAmt > 0 && amt > maxAmt)) {
      onError(`Số tiền hoàn phải trong khoảng 1đ – ${formatVND(maxAmt)}.`);
      return;
    }
    const restockItems = restockPayload(items);
    await runOnce(async () => {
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

  const handleOrderAction = (kind, order) => {
    if (kind === 'confirm') updateOrderStatusSimple(order, 'CONFIRMED');
    else if (kind === 'pack') updateOrderStatusSimple(order, 'PACKING');
    else if (kind === 'ship') openShippingModal(order);
    else if (kind === 'fail') setStatusConfirmModal({ order, nextStatus: 'DELIVERY_FAILED' });
    else if (kind === 'cancel') setStatusConfirmModal({ order, nextStatus: 'CANCELLED' });
    else if (kind === 'receipt') openReturnReceiptModal(order);
    else if (kind === 'refund') openRefundModal(order);
    else setOrderDialog({ kind, order });
  };

  const orderModals = (
    <>
      {/* MODAL: ORDER DETAIL */}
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

                  {Boolean(Number(orderDetail.hide_price)) && (
                    <div className="p-3.5 rounded-xl bg-red-600 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2.5 shadow-sm">
                      <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
                      <span>ĐƠN ẨN GIÁ — TUYỆT ĐỐI KHÔNG IN GIÁ TIỀN LÊN PHIẾU GIAO</span>
                    </div>
                  )}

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

                    {(orderDetail.original_order || (orderDetail.replacement_orders || []).length > 0) && (
                      <div className="sm:col-span-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                        {orderDetail.original_order ? 'Đơn gửi bù 0đ cho đơn ' : 'Đã gửi bù bằng đơn '}
                        {(orderDetail.original_order ? [orderDetail.original_order] : orderDetail.replacement_orders).map((o, i) => (
                          <React.Fragment key={o.id}>
                            {i > 0 && ', '}
                            <button type="button" onClick={() => openOrderDetail(o.id)} className="font-mono font-bold underline">{o.order_code}</button>
                            {' '}({getOrderStatusMeta(o.status).label.toLowerCase()})
                          </React.Fragment>
                        ))}
                      </div>
                    )}

                    {orderDetail.refund_status && orderDetail.refund_status !== 'NONE' && (
                      <div className="sm:col-span-2 p-2.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong>Đối soát hoàn tiền:</strong> {getRefundStatusMeta(orderDetail.refund_status).label}
                          {Number(orderDetail.refund_amount_actual) > 0 && (
                            <> · Thực hoàn: <strong>{formatVND(orderDetail.refund_amount_actual)}</strong></>
                          )}
                          {Number(orderDetail.partial_refund_amount) > 0 && (
                            <> · Hoàn một phần: <strong>{formatVND(orderDetail.partial_refund_amount)}</strong></>
                          )}
                          {orderDetail.refund_bank_account && (
                            <> · Tài khoản nhận: <strong>{orderDetail.refund_bank_name}, {orderDetail.refund_bank_account}, {orderDetail.refund_bank_holder}</strong></>
                          )}
                          {orderDetail.refund_reference && (
                            <> · Mã GD: <span className="font-mono font-bold">{orderDetail.refund_reference}</span></>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <OrderActions order={orderDetail} isAdmin={isAdmin} onAction={handleOrderAction} showEdit />

                  <div className="space-y-3">
                    <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Package className="w-4 h-4 text-brand-600" aria-hidden="true" />
                      <span>Chi tiết sản phẩm &amp; đóng gói</span>
                    </div>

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

                    {(orderDetail.combos || []).map((c, idx) => {
                      const cQty = Number(c.quantity || 1);
                      return (
                        <div key={c.id || idx} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2">
                          <div className="flex flex-wrap justify-between items-center gap-2 border-b border-amber-200/70 pb-2">
                            <span className="font-bold text-amber-900">
                              {comboTitle(c.combo_name)} × {cQty}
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
                          {(c.upgrades || []).length > 0 && (
                            <div className="space-y-1 pl-2">
                              <div className="text-[11px] font-bold text-slate-600">Khách nâng cấp thêm:</div>
                              {c.upgrades.map((u) => (
                                <div key={u.id} className="flex justify-between gap-2 text-slate-800">
                                  <span>• {u.sku && <strong className="font-mono text-slate-700 mr-1">[{u.sku}]</strong>}{u.product_name} ×{u.quantity}</span>
                                  <span className="font-semibold shrink-0 tabular-nums">{formatVND(u.line_total)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {c.card_name && <div className="pl-2"><strong>Thiệp tặng kèm:</strong> {c.card_name} ×{cQty}</div>}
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

                  <div className="space-y-1 border-t border-slate-200 pt-3">
                    <div className="font-bold text-slate-900">Lịch sử trạng thái:</div>
                    {(orderDetail.timeline || []).map((t) => (
                      <div key={t.id} className="text-slate-600">
                        • <strong>{getOrderStatusMeta(t.status).label}</strong>: {t.location_note} ({formatDateTimeVN(t.created_at)}{t.changed_by_role && t.changed_by_role !== 'customer' ? `, ${t.changed_by_name}` : ''})
                      </div>
                    ))}
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}

      {/* MODAL: PER-ORDER SHIPPING */}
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
                disabled={submitting}
                onClick={() => setShippingModalOrder(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận Giao ĐVVC'}
              </button>
            </div>
          </form>
        </div>
      )}

      {orderDialog?.kind === 'redeliver' && <RedeliverDialog order={orderDialog.order} onClose={() => setOrderDialog(null)} onSaved={afterOrderSaved} />}
      {orderDialog?.kind === 'edit' && <EditOrderDialog order={orderDialog.order} onClose={() => setOrderDialog(null)} onSaved={afterOrderSaved} />}
      {orderDialog?.kind === 'complete' && <CompleteDialog order={orderDialog.order} onClose={() => setOrderDialog(null)} onSaved={afterOrderSaved} />}

      {statusConfirmModal && (
        <ReasonDialog
          title={`${statusConfirmModal.nextStatus === 'DELIVERY_FAILED' ? 'Báo giao thất bại' : 'Hủy'} đơn ${statusConfirmModal.order.order_code}?`}
          description={[
            statusConfirmModal.nextStatus === 'DELIVERY_FAILED'
              ? 'Sau đó bạn có thể hẹn giao lại, hoặc nhận hàng về kho để cộng lại tồn.'
              : 'Các món trong đơn được cộng lại vào tồn kho ngay.',
            statusConfirmModal.order.payment_status === 'PAID' ? 'Đơn đã thanh toán nên sẽ vào danh sách chờ hoàn tiền.' : '',
          ].join(' ')}
          reasons={STATUS_REASONS[statusConfirmModal.nextStatus]}
          confirmLabel={statusConfirmModal.nextStatus === 'DELIVERY_FAILED' ? 'Báo giao thất bại' : 'Hủy đơn'}
          onClose={() => setStatusConfirmModal(null)}
          onConfirm={submitStatusConfirm}
        />
      )}

      {/* MODAL: CONFIRM RETURN RECEIPT */}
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

            <RestockChecklist items={returnReceiptModal.items} onChange={(items) => setReturnReceiptModal((prev) => ({ ...prev, items }))} />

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
                disabled={submitting}
                onClick={() => setReturnReceiptModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-orange-600 text-white font-semibold hover:bg-orange-700 disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận nhận hoàn & Cập nhật kho'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: COMPLETE VNPAY REFUND */}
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
              <div><strong>Tiền đang chờ hoàn:</strong> <strong className="tabular-nums">{formatVND(refundModalOrder.refundable)}</strong></div>
              {refundModalOrder.refund_bank_account ? (
                <div>
                  <strong>Tài khoản khách nhận:</strong> {refundModalOrder.refund_bank_name}, <span className="font-mono font-bold">{refundModalOrder.refund_bank_account}</span>, {refundModalOrder.refund_bank_holder}
                </div>
              ) : (
                <div>Khách chưa nhập tài khoản nhận tiền. Hãy hoàn qua VNPay hoặc gọi khách để hỏi.</div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số tiền thực hoàn (VNĐ) *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={refundModalOrder.refundable}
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
                disabled={submitting}
                onClick={() => setRefundModalOrder(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận đã hoàn tiền'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RETURNS STEP 2 ITEM-LEVEL RESTOCK & REFUND */}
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
              <div><strong>Khách đã trả cho cả đơn:</strong> <strong className="tabular-nums">{formatVND(returnProcessModal.ret.total_amount)}</strong></div>
              {Number(returnProcessModal.ret.suggested_refund) < Number(returnProcessModal.ret.total_amount) && (
                <div>
                  <strong>Giá trị món lỗi (đã trừ khuyến mãi):</strong> <strong className="tabular-nums">{formatVND(returnProcessModal.ret.suggested_refund)}</strong>.
                </div>
              )}
              {returnGoodsPaid > 0 && (
                <div>
                  <strong>Tiền hàng (không gồm phí giao):</strong> <strong className="tabular-nums">{formatVND(returnGoodsPaid)}</strong>.
                  Hoàn từ mức này trở lên là trả cả đơn. Hoàn ít hơn thì đơn vẫn tính là bán thành công.
                </div>
              )}
              {(returnProcessModal.ret.bank_name || returnProcessModal.ret.bank_account) && (
                <div className="text-brand-700 font-semibold">
                  TK nhận tiền hoàn: {returnProcessModal.ret.bank_name} · {returnProcessModal.ret.bank_account} ({returnProcessModal.ret.bank_holder})
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-bold text-slate-800">Món khách đã gửi lại và còn bán được</p>
              <RestockChecklist items={returnProcessModal.items} onChange={(items) => setReturnProcessModal((prev) => ({ ...prev, items }))} />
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
                disabled={submitting}
                onClick={() => setReturnProcessModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận Hoàn tiền & Cập nhật kho'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRINT SLIPS PORTAL */}
      {printSlipOrders.length > 0 && (
        <PrintOrderSlips
          orders={printSlipOrders}
          initialMode={printSlipMode}
          productsById={productsById}
          onClose={() => setPrintSlipOrders([])}
        />
      )}
    </>
  );

  return {
    openOrderDetail,
    handleOrderAction,
    openPrintForOrders,
    openReturnProcessModal,
    returnModalLoading,
    printLoading,
    orderModals,
  };
}

export default function OrdersTab({
  isAdmin,
  includeSimulated,
  simToggle,
  actionCounts,
  reloadKey,
  queueRequest,
  runAction,
  onError,
  onMessage,
  onOpenOrder,
  onOrderAction,
  onOpenPrint,
  printLoading,
}) {
  const [orders, setOrders] = useState([]);
  const [orderPagination, setOrderPagination] = useState({ total: 0, page: 1, total_pages: 1 });
  const [orderPage, setOrderPage] = useState(1);
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderQuickChip, setOrderQuickChip] = useState(() => queueRequest?.chip || 'all');
  const [orderSearchInput, setOrderSearchInput] = useState('');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [orderSlotFilter, setOrderSlotFilter] = useState('');
  const [orderSort, setOrderSort] = useState('newest');
  const [selectedOrderIds, setSelectedOrderIds] = useState([]);
  const [bulkOrders, setBulkOrders] = useState(null);

  const searchDebounceRef = useRef(null);
  const searchMountedRef = useRef(false);

  // Sync external queue requests (e.g. clicking AlertCenter or "Xử lý ngay" from Dashboard)
  useEffect(() => {
    if (!queueRequest?.chip) return;
    setOrderStatusFilter('');
    setOrderSlotFilter('');
    setOrderSearchInput('');
    setOrderSearchQuery('');
    setOrderQuickChip(queueRequest.chip);
    if (['urgent_today', 'overdue'].includes(queueRequest.chip)) setOrderSort('delivery_asc');
    setOrderPage(1);
  }, [queueRequest?.nonce]);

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

  // Fetch orders list
  useEffect(() => {
    let active = true;
    const params = {
      page: orderPage,
      limit: 30,
      include_simulated: includeSimulated ? 1 : 0,
      sort: orderSort,
    };
    if (orderSearchQuery) params.q = orderSearchQuery;
    if (orderSlotFilter) params.delivery_slot = orderSlotFilter;

    if (['urgent_today', 'overdue', 'stale_confirmation'].includes(orderQuickChip)) {
      params[orderQuickChip] = 1;
    } else if (orderQuickChip === 'hide_price') {
      params.hide_price = 1;
    } else if (orderQuickChip === 'pending_refund') {
      params.refund_status = 'PENDING_REFUND';
    } else if (orderQuickChip === 'return_pending') {
      params.status = 'DELIVERY_FAILED';
      params.return_stock_pending = 1;
    }

    if (orderStatusFilter && orderQuickChip !== 'return_pending') {
      params.status = orderStatusFilter;
    }

    api
      .get('/orders/admin/all', { params })
      .then((res) => {
        if (!active) return;
        setOrders(res.data.data || []);
        if (res.data.pagination) setOrderPagination(res.data.pagination);
      })
      .catch((e) => {
        if (active) onError(e.response?.data?.message || 'Chưa tải được danh sách đơn hàng.');
      });

    return () => {
      active = false;
    };
  }, [
    orderPage,
    orderStatusFilter,
    orderQuickChip,
    orderSearchQuery,
    orderSlotFilter,
    orderSort,
    includeSimulated,
    reloadKey,
  ]);

  // Clear batch selection when filters change
  useEffect(() => {
    setSelectedOrderIds([]);
  }, [orderPage, orderStatusFilter, orderQuickChip, orderSearchQuery, orderSlotFilter, orderSort, includeSimulated]);

  const visibleOrders = useMemo(() => {
    if (orderQuickChip === 'return_pending') {
      return orders.filter((o) => o.status === 'DELIVERY_FAILED' && Number(o.return_stock_pending) === 1);
    }
    return orders;
  }, [orders, orderQuickChip]);

  const allVisibleSelected =
    visibleOrders.length > 0 && visibleOrders.every((o) => selectedOrderIds.includes(o.id));
  const selectedWaiting = visibleOrders.filter((o) => o.status === 'PENDING_CONFIRMATION' && selectedOrderIds.includes(o.id));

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

  const expireUnpaidSweep = () =>
    runAction(async () => {
      const res = await api.post('/orders/admin/expire-unpaid');
      onMessage(res.data.message);
    });

  return (
    <div className="space-y-4">
      <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 w-full sm:w-auto overflow-x-auto sm:flex-wrap" role="group" aria-label="Bộ lọc nhanh vận hành kho">
            {QUICK_ORDER_CHIPS.map((chip) => {
              const active = orderQuickChip === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setOrderQuickChip(chip.key);
                    if (['urgent_today', 'overdue'].includes(chip.key)) setOrderSort('delivery_asc');
                    if (chip.key !== 'all') setOrderStatusFilter('');
                    setOrderPage(1);
                  }}
                  className={`shrink-0 whitespace-nowrap px-3 py-2 rounded-xl border font-semibold transition min-h-[40px] ${
                    active
                      ? chip.alert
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
          {simToggle}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-12 gap-2.5 items-center [&>*]:min-w-0">
          <div className="col-span-2 lg:col-span-4 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              aria-label="Tìm kiếm đơn hàng"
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

      {selectedOrderIds.length > 0 && (
        <div className="bg-slate-900 text-white px-4 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs shadow-md">
          <div className="font-bold">
            Đã chọn <span className="text-rose-400">{selectedOrderIds.length}</span> đơn hàng
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedWaiting.length > 0 && (
              <button
                type="button"
                onClick={() => setBulkOrders(selectedWaiting)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-slate-900 hover:bg-slate-100 font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Xác nhận {selectedWaiting.length} đơn đang chờ
              </button>
            )}
            <button
              type="button"
              disabled={printLoading}
              onClick={() => onOpenPrint(selectedOrderIds, 'packing')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 font-semibold disabled:opacity-50"
            >
              {printLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" aria-hidden="true" />}
              In hàng loạt Phiếu đóng gói
            </button>
            <button
              type="button"
              disabled={printLoading}
              onClick={() => onOpenPrint(selectedOrderIds, 'delivery')}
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

      <OrderRows
        orders={visibleOrders}
        selectedIds={selectedOrderIds}
        isAdmin={isAdmin}
        onToggle={toggleSelectOrder}
        onToggleAll={toggleSelectAllVisible}
        onOpen={onOpenOrder}
        onAction={onOrderAction}
      />

      <Pager pagination={{ ...orderPagination, page: orderPage }} onPage={setOrderPage} />

      {bulkOrders && (
        <BulkConfirmDialog
          orders={bulkOrders}
          onClose={() => setBulkOrders(null)}
          onDone={async (done, failed) => {
            setBulkOrders(null);
            setSelectedOrderIds([]);
            await runAction(async () => {}, done ? `Đã xác nhận ${done} đơn.` : '');
            if (failed.length) onError(`Chưa xác nhận được: ${failed.join('; ')}`);
          }}
        />
      )}
    </div>
  );
}
