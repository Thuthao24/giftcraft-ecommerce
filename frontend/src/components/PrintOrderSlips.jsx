import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, EyeOff, Package, Truck, Gift, AlertTriangle, CheckSquare } from 'lucide-react';
import { formatVND } from '../api/client';
import STORE_CONTACT from '../config/storeContact';
import { formatHubLabel, formatDateTimeVN, getOrderStatusMeta } from '../utils/labels';
import { comboTitle } from '../utils/restock';
import { isTopLayer, pushLayer } from './modalStack';

function formatDeliveryDate(dateStr) {
  if (!dateStr) return 'Chưa hẹn ngày';
  const raw = String(dateStr).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-');
    return `${d}/${m}/${y}`;
  }
  return raw;
}

function resolveSku(item, fallbackMap) {
  return item?.sku || item?.product_sku || fallbackMap?.[item?.product_id]?.sku || '';
}

function resolveBoxSku(box, field, idField, fallbackMap) {
  return box?.[field] || fallbackMap?.[box?.[idField]]?.sku || '';
}

export default function PrintOrderSlips({
  orders = [],
  initialMode = 'packing',
  productsById = {},
  onClose,
}) {
  const [mode, setMode] = useState(initialMode === 'delivery' ? 'delivery' : 'packing');
  const [paperSize, setPaperSize] = useState('A5');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    setMode(initialMode === 'delivery' ? 'delivery' : 'packing');
  }, [initialMode]);

  useEffect(() => {
    const layer = {};
    const removeLayer = pushLayer(layer);
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && isTopLayer(layer)) closeRef.current?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      removeLayer();
    };
  }, []);

  if (!orders || orders.length === 0) return null;

  const handlePrint = () => {
    window.print();
  };

  const portalContent = (
    <div id="giftcraft-print-portal">
      <style>{`
        @media print {
          @page {
            size: ${paperSize} portrait;
            margin: 8mm;
          }
          body > *:not(#giftcraft-print-portal) {
            display: none !important;
          }
          #giftcraft-print-portal {
            display: block !important;
            position: static !important;
            inset: auto !important;
            background: #ffffff !important;
          }
          #giftcraft-print-portal .gc-print-backdrop {
            position: static !important;
            inset: auto !important;
            display: block !important;
            background: transparent !important;
            padding: 0 !important;
            overflow: visible !important;
          }
          #giftcraft-print-portal .gc-print-dialog {
            max-width: none !important;
            max-height: none !important;
            width: 100% !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }
          #giftcraft-print-portal .gc-print-scroll {
            max-height: none !important;
            overflow: visible !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          #giftcraft-print-portal .gc-slip-card {
            break-after: page;
            page-break-after: always;
            box-shadow: none !important;
            margin: 0 0 8mm 0 !important;
            border: 1px solid #94a3b8 !important;
            border-radius: 6px !important;
            max-width: none !important;
          }
          #giftcraft-print-portal .gc-slip-card:last-child {
            break-after: auto;
            page-break-after: auto;
            margin-bottom: 0 !important;
          }
          #giftcraft-print-portal .no-print {
            display: none !important;
          }
        }
      `}</style>

      <div
        className="gc-print-backdrop fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Xem trước và in phiếu đơn hàng"
      >
        <div className="gc-print-dialog bg-white rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
          {/* Interactive Print Toolbar (Hidden on actual print) */}
          <div className="no-print px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-800 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setMode('packing')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
                    mode === 'packing'
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Phiếu đóng gói</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('delivery')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
                    mode === 'delivery'
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Phiếu giao hàng</span>
                </button>
              </div>

              <select
                aria-label="Chọn khổ giấy in"
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-100"
              >
                <option value="A5">Khổ A5 (Dán hộp)</option>
                <option value="A4">Khổ A4 (Tiêu chuẩn)</option>
              </select>

              <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-200 text-xs font-semibold">
                {orders.length} phiếu
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition min-h-[38px]"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>In ngay ({orders.length})</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng cửa sổ in"
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Printable Slip Stack */}
          <div className="gc-print-scroll flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-6 space-y-6">
            {orders.map((order) => {
              const hidePrice = Boolean(Number(order.hide_price));
              const isGiftForOther = Boolean(Number(order.is_gift_for_other) || order.sender_name || order.sender_phone);
              const giftBoxes = Array.isArray(order.gift_boxes) ? order.gift_boxes : [];
              const combos = Array.isArray(order.combos) ? order.combos : [];
              const singles = Array.isArray(order.items) ? order.items : [];

              if (mode === 'packing') {
                return (
                  <article
                    key={order.id}
                    className="gc-slip-card bg-white max-w-[680px] mx-auto rounded-2xl border border-slate-300 shadow-sm p-5 sm:p-6 text-xs text-slate-800 space-y-4"
                  >
                    {/* Packing Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-900 pb-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-brand-700 font-extrabold text-sm tracking-tight">
                          <Gift className="w-4 h-4" aria-hidden="true" />
                          <span>GIFTCRAFT · PHIẾU ĐÓNG GÓI NỘI BỘ</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Kiểm tra đúng SKU, số lượng, mẫu hộp, thiệp &amp; nguyên văn lời chúc trước khi niêm phong.
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-extrabold text-base text-slate-900">{order.order_code}</div>
                        <div className="text-[11px] text-slate-500">
                          Đặt lúc: {formatDateTimeVN(order.created_at)} · {getOrderStatusMeta(order.status).label}
                        </div>
                      </div>
                    </div>

                    {/* Critical Hide-Price Alert */}
                    {hidePrice && (
                      <div className="p-3 rounded-xl bg-red-600 text-white font-extrabold text-xs flex items-center gap-2 tracking-wide">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>ĐƠN ẨN GIÁ — TUYỆT ĐỐI KHÔNG BỎ HÓA ĐƠN GIÁ TIỀN VÀO HỘP QUÀ</span>
                      </div>
                    )}

                    {/* Schedule & Recipient Metadata */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="space-y-1">
                        <div>
                          <span className="text-slate-500">Người nhận:</span>{' '}
                          <strong className="text-slate-900">{order.recipient_name}</strong> ({order.recipient_phone})
                        </div>
                        <div>
                          <span className="text-slate-500">Địa chỉ:</span> {order.shipping_address}
                        </div>
                        {isGiftForOther && (
                          <div className="text-brand-700 font-semibold">
                            Người gửi tặng: {order.sender_name || 'Khách đặt hàng'}
                            {order.sender_phone ? ` (${order.sender_phone})` : ''}
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <div>
                          <span className="text-slate-500">Khu vực &amp; Gói ship:</span>{' '}
                          <strong>{formatHubLabel(order.delivery_hub)}</strong> · {order.shipping_method_name || 'Tiêu chuẩn'}
                        </div>
                        <div>
                          <span className="text-slate-500">Lịch hẹn giao:</span>{' '}
                          <strong className="text-brand-700">
                            {formatDeliveryDate(order.delivery_date)}
                            {order.delivery_time_slot ? ` (${order.delivery_time_slot})` : ''}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Thanh toán:</span>{' '}
                          <strong>{order.payment_method}</strong>
                          {order.carrier_name ? ` · ĐVVC: ${order.carrier_name}` : ''}
                          {order.tracking_code ? ` (${order.tracking_code})` : ''}
                        </div>
                      </div>
                      {order.delivery_note && (
                        <div className="sm:col-span-2 pt-2 border-t border-slate-200 text-amber-900 bg-amber-50/80 -mx-3 -mb-3 px-3 py-2 rounded-b-xl">
                          <strong>Ghi chú giao hàng:</strong> {order.delivery_note}
                        </div>
                      )}
                    </div>

                    {/* Packing Breakdown */}
                    <div className="space-y-3">
                      <div className="font-extrabold text-slate-900 uppercase tracking-wide text-[11px] flex items-center gap-1.5">
                        <CheckSquare className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                        <span>Bảng kê đóng gói chi tiết</span>
                      </div>

                      {/* Custom Gift Boxes */}
                      {giftBoxes.map((b, idx) => {
                        const boxSku = resolveBoxSku(b, 'box_sku', 'box_product_id', productsById);
                        const cardSku = resolveBoxSku(b, 'card_sku', 'card_product_id', productsById);
                        const wrapSku = resolveBoxSku(b, 'wrap_sku', 'wrap_product_id', productsById);
                        const boxQty = Number(b.quantity || 1);
                        return (
                          <div key={b.id || idx} className="rounded-xl border border-rose-200 bg-rose-50/30 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2 border-b border-rose-200/70 pb-1.5">
                              <div className="font-bold text-slate-900">
                                <span className="inline-block w-3.5 h-3.5 border border-slate-500 rounded-sm mr-2 align-middle" />
                                Hộp tự thiết kế #{idx + 1}: {b.box_name}
                                {boxSku && <span className="ml-1.5 font-mono text-[11px] text-slate-600">[{boxSku}]</span>}
                              </div>
                              <span className="font-extrabold text-brand-700 shrink-0">SL: ×{boxQty}</span>
                            </div>

                            <div className="pl-5 space-y-1">
                              {(b.items || []).map((bi, biIdx) => {
                                const sku = resolveSku(bi, productsById);
                                const perBox = Number(bi.quantity || 1);
                                const totalNeeded = perBox * boxQty;
                                return (
                                  <div key={bi.id || biIdx} className="flex items-center justify-between gap-2">
                                    <span>
                                      <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                      {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                      {bi.product_name}
                                    </span>
                                    <span className="font-bold text-slate-900 shrink-0">
                                      ×{perBox}
                                      {boxQty > 1 ? ` (Tổng: ${totalNeeded})` : ''}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="pl-5 pt-1.5 border-t border-rose-200/60 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                              <div>
                                <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                <strong>Thiệp:</strong>{' '}
                                {b.card_name ? (
                                  <>
                                    {cardSku && <span className="font-mono text-slate-600">[{cardSku}] </span>}
                                    {b.card_name} (×{boxQty})
                                  </>
                                ) : (
                                  <span className="text-slate-500">Không dùng thiệp</span>
                                )}
                              </div>
                              <div>
                                <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                <strong>Kiểu gói:</strong>{' '}
                                {b.wrap_name ? (
                                  <>
                                    {wrapSku && <span className="font-mono text-slate-600">[{wrapSku}] </span>}
                                    {b.wrap_name} (×{boxQty})
                                  </>
                                ) : (
                                  <span className="text-slate-500">Gói tiêu chuẩn</span>
                                )}
                              </div>
                            </div>

                            {b.card_message && String(b.card_message).trim() && (
                              <div className="mt-2 p-2.5 rounded-lg border-2 border-dashed border-brand-400 bg-white">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-brand-700">
                                  Lời chúc viết tay lên thiệp (Ghi đúng nguyên văn):
                                </div>
                                <div className="mt-1 text-sm font-semibold text-slate-900 whitespace-pre-wrap">
                                  “{b.card_message}”
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Curated Combos */}
                      {combos.map((c, idx) => {
                        const comboQty = Number(c.quantity || 1);
                        return (
                          <div key={c.id || idx} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2 border-b border-amber-200/80 pb-1.5">
                              <div className="font-bold text-slate-900">
                                <span className="inline-block w-3.5 h-3.5 border border-slate-500 rounded-sm mr-2 align-middle" />
                                {comboTitle(c.combo_name)}
                              </div>
                              <span className="font-extrabold text-amber-800 shrink-0">SL: ×{comboQty}</span>
                            </div>

                            <div className="pl-5 space-y-1">
                              {(c.items || []).map((ci, ciIdx) => {
                                const sku = resolveSku(ci, productsById);
                                const perCombo = Number(ci.quantity || 1);
                                const totalNeeded = perCombo * comboQty;
                                return (
                                  <div key={ci.id || ciIdx} className="flex items-center justify-between gap-2">
                                    <span>
                                      <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                      {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                      {ci.product_name}
                                    </span>
                                    <span className="font-bold text-slate-900 shrink-0">
                                      ×{perCombo}
                                      {comboQty > 1 ? ` (Tổng: ${totalNeeded})` : ''}
                                    </span>
                                  </div>
                                );
                              })}
                              {(c.upgrades || []).map((u) => (
                                <div key={`up-${u.id}`} className="flex items-center justify-between gap-2">
                                  <span>
                                    <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                    {u.sku && <strong className="font-mono text-slate-700 mr-1">[{u.sku}]</strong>}
                                    {u.product_name} <strong className="text-amber-800">(nâng cấp thêm)</strong>
                                  </span>
                                  <span className="font-bold text-slate-900 shrink-0">×{u.quantity}</span>
                                </div>
                              ))}
                            </div>

                            {c.card_name && (
                              <div className="pl-5 pt-1.5 border-t border-amber-200/80 text-[11px]">
                                <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                <strong>Thiệp:</strong> {c.card_name} (×{comboQty})
                              </div>
                            )}

                            {c.card_message && String(c.card_message).trim() && (
                              <div className="mt-2 p-2.5 rounded-lg border-2 border-dashed border-amber-500 bg-white">
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                                  Lời chúc tặng kèm Combo (Ghi đúng nguyên văn):
                                </div>
                                <div className="mt-1 text-sm font-semibold text-slate-900 whitespace-pre-wrap">
                                  “{c.card_message}”
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Single Products */}
                      {singles.length > 0 && (
                        <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                          <div className="font-bold text-slate-900 pb-1 border-b border-slate-100">
                            Sản phẩm quà tặng lẻ
                          </div>
                          {singles.map((it, idx) => {
                            const sku = resolveSku(it, productsById);
                            return (
                              <div key={it.id || idx} className="flex items-center justify-between gap-2">
                                <span>
                                  <span className="inline-block w-3 h-3 border border-slate-400 rounded-sm mr-1.5 align-middle" />
                                  {sku && <strong className="font-mono text-slate-700 mr-1">[{sku}]</strong>}
                                  {it.product_name}
                                </span>
                                <span className="font-bold text-slate-900 shrink-0">×{it.quantity}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Packing Sign-Off */}
                    <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-4 text-[11px] text-slate-600">
                      <div>
                        Nhân viên soạn &amp; gói: _______________________
                      </div>
                      <div className="text-right">
                        Kiểm tra chất lượng (QC): _______________________
                      </div>
                    </div>
                  </article>
                );
              }

              // DELIVERY SLIP (Automatically strips ALL prices when hide_price === 1)
              const deliveryLines = [
                ...giftBoxes.map((b) => ({
                  label: `${/^hộp\b/i.test(String(b.box_name || '').trim()) ? b.box_name : `Hộp quà ${b.box_name}`} (${(b.items || []).length} món)`,
                  quantity: Number(b.quantity || 1),
                  lineTotal: Number(b.total_box_price || 0) * Number(b.quantity || 1),
                })),
                ...combos.flatMap((c) => [
                  { label: comboTitle(c.combo_name), quantity: Number(c.quantity || 1), lineTotal: Number(c.line_total || 0) },
                  ...(c.upgrades || []).map((u) => ({ label: `${u.product_name} (kèm combo)`, quantity: Number(u.quantity || 1), lineTotal: Number(u.line_total || 0) })),
                ]),
                ...singles.map((it) => ({
                  label: it.product_name,
                  quantity: Number(it.quantity || 1),
                  lineTotal: Number(it.line_total || 0),
                })),
              ];

              const needsCodCollection =
                !hidePrice && order.payment_method === 'COD' && order.payment_status !== 'PAID';

              return (
                <article
                  key={order.id}
                  className="gc-slip-card bg-white max-w-[680px] mx-auto rounded-2xl border border-slate-300 shadow-sm p-5 sm:p-6 text-xs text-slate-800 space-y-4"
                >
                  {/* Delivery Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-900 pb-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-brand-700 font-extrabold text-sm">
                        <Gift className="w-4 h-4" aria-hidden="true" />
                        <span>GIFTCRAFT · PHIẾU GIAO HÀNG</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Quà tặng cá nhân hóa · Hotline: {STORE_CONTACT.hotlineDisplay}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-extrabold text-base text-slate-900">{order.order_code}</div>
                      <div className="text-[11px] text-slate-600">
                        ĐVVC: <strong>{order.carrier_name || order.shipping_method_name || 'Tiêu chuẩn'}</strong>
                        {order.tracking_code ? ` · ${order.tracking_code}` : ''}
                      </div>
                    </div>
                  </div>

                  {hidePrice && (
                    <div className="no-print px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center gap-1.5">
                      <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Đơn Ẩn giá: Phiếu giao hàng này đã tự động ẩn hoàn toàn giá tiền và tổng thanh toán.</span>
                    </div>
                  )}

                  {/* Sender & Recipient */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Người gửi</div>
                      {isGiftForOther ? (
                        <>
                          <div className="font-bold text-slate-900">{order.sender_name || 'Người gửi quà tặng'}</div>
                          {order.sender_phone && <div className="text-slate-700">SĐT: {order.sender_phone}</div>}
                          <div className="text-[11px] text-slate-500">Gửi qua GiftCraft Studio · {STORE_CONTACT.address}</div>
                        </>
                      ) : (
                        <>
                          <div className="font-bold text-slate-900">GiftCraft Studio</div>
                          <div className="text-slate-700">Hotline: {STORE_CONTACT.hotlineDisplay}</div>
                          <div className="text-[11px] text-slate-500">{STORE_CONTACT.address}</div>
                        </>
                      )}
                    </div>

                    <div className="p-3 rounded-xl border-2 border-slate-900 bg-white space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Người nhận</div>
                      <div className="font-extrabold text-sm text-slate-900">{order.recipient_name}</div>
                      <div className="font-bold text-slate-800">SĐT: {order.recipient_phone}</div>
                      <div className="text-slate-700 leading-snug">{order.shipping_address}</div>
                    </div>
                  </div>

                  {/* Delivery Schedule & Note */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]">
                    <div>
                      <strong>Khu vực:</strong> {formatHubLabel(order.delivery_hub)} ·{' '}
                      <strong>Hẹn giao:</strong> {formatDeliveryDate(order.delivery_date)}
                      {order.delivery_time_slot ? ` (${order.delivery_time_slot})` : ''}
                    </div>
                    {order.delivery_note && (
                      <div className="w-full pt-1 border-t border-slate-200 text-slate-800">
                        <strong>Ghi chú cho shipper:</strong> {order.delivery_note}
                      </div>
                    )}
                  </div>

                  {/* Items Table (Strictly NO price columns if hidePrice) */}
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-y border-slate-300 bg-slate-50 text-slate-700">
                        <th className="py-2 px-2 text-left w-10">#</th>
                        <th className="py-2 px-2 text-left">Nội dung kiện hàng</th>
                        <th className="py-2 px-2 text-center w-14">SL</th>
                        {!hidePrice && <th className="py-2 px-2 text-right w-28">Thành tiền</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {deliveryLines.map((line, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-2 text-slate-500">{idx + 1}</td>
                          <td className="py-2 px-2 font-medium text-slate-900">{line.label}</td>
                          <td className="py-2 px-2 text-center font-bold">×{line.quantity}</td>
                          {!hidePrice && (
                            <td className="py-2 px-2 text-right font-semibold tabular-nums">
                              {formatVND(line.lineTotal)}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Payment / COD Box (Completely hides ALL numbers when hidePrice is ON) */}
                  {hidePrice && order.payment_status === 'PAID' ? (
                    <div className="p-3.5 rounded-xl border-2 border-dashed border-brand-400 bg-rose-50/40 text-center space-y-0.5">
                      <div className="font-extrabold text-sm text-brand-700">
                        QUÀ TẶNG CÁ NHÂN HÓA — ĐÃ THANH TOÁN TRƯỚC · KHÔNG THU TIỀN NGƯỜI NHẬN
                      </div>
                      <div className="text-[11px] text-slate-700">
                        Hàng dễ móp méo, vui lòng nhẹ tay khi vận chuyển.
                      </div>
                    </div>
                  ) : hidePrice ? (
                    <div className="p-3.5 rounded-xl border-2 border-red-600 bg-red-50 text-center space-y-0.5">
                      <div className="font-extrabold text-sm text-red-700 flex items-center justify-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>CHƯA THANH TOÁN — KHÔNG XUẤT HÀNG</span>
                      </div>
                      <div className="text-[11px] text-red-800">
                        Kiểm tra lại thanh toán của đơn này trước khi đóng gói và xuất giao.
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end pt-2 border-t border-slate-200">
                      <div className="p-3 rounded-xl border-2 border-slate-900 text-center">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                          Tiền thu hộ người nhận (COD)
                        </div>
                        <div className="text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                          {needsCodCollection ? formatVND(order.total_amount) : order.payment_status === 'PAID' ? '0đ (Đã thanh toán)' : 'Chưa thanh toán, không giao'}
                        </div>
                      </div>
                      <div className="space-y-1 text-right text-xs tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Tạm tính:</span>
                          <span>{formatVND(order.subtotal)}</span>
                        </div>
                        {Number(order.discount_amount) > 0 && (
                          <div className="flex justify-between text-emerald-700">
                            <span>Giảm giá{order.voucher_code ? ` (${order.voucher_code})` : ''}:</span>
                            <span>-{formatVND(order.discount_amount)}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-slate-500">Phí vận chuyển:</span>
                          <span>{Number(order.shipping_fee) === 0 ? 'Miễn phí' : formatVND(order.shipping_fee)}</span>
                        </div>
                        <div className="flex justify-between font-extrabold text-sm text-slate-900 pt-1 border-t border-slate-200">
                          <span>Tổng cộng:</span>
                          <span>{formatVND(order.total_amount)}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Footer */}
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>Quay video khi mở hộp để được GiftCraft hỗ trợ nhanh nhất trong 48h · Hotline: {STORE_CONTACT.hotlineDisplay}</span>
                    <span>Chữ ký người nhận: ________________</span>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(portalContent, document.body);
}
