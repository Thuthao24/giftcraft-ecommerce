import React, { useState } from 'react';
import api, { formatVND } from '../../api/client';
import { formatDateTimeVN, getReturnStatusMeta } from '../../utils/labels';
import ReasonDialog from '../ReasonDialog';
import { Button, Empty } from './ui';
import { useAdminList } from './useAdminList';

const TYPE_LABEL = { RETURN: 'Đổi trả hàng', REFUND: 'Hoàn tiền', COMPLAINT: 'Khiếu nại dịch vụ' };
const FILTERS = [
  { key: 'open', label: 'Cần xử lý', statuses: ['PENDING', 'APPROVED'] },
  { key: 'closed', label: 'Đã xong', statuses: ['REFUNDED', 'REJECTED'] },
  { key: 'all', label: 'Tất cả' },
];
const REJECT_REASONS = ['Lỗi không thuộc diện đổi trả', 'Hình ảnh chưa cho thấy lỗi', 'Hàng hoàn không đúng mô tả', 'Khách đã đồng ý giữ hàng'];

export function faultyItems(request) {
  try {
    return JSON.parse(request.faulty_items_json || '[]');
  } catch {
    return [];
  }
}

export default function ReturnsTab({ includeSimulated, simToggle, reloadKey, runAction, onError, onOpenOrder, onRefund, refundLoading }) {
  const { rows } = useAdminList('/returns/admin', { include_simulated: includeSimulated ? 1 : 0 }, reloadKey, onError);
  const [filter, setFilter] = useState('open');
  const [rejecting, setRejecting] = useState(null);
  const inFilter = (f) => (rows || []).filter((r) => !f.statuses || f.statuses.includes(r.status));
  const shown = inFilter(FILTERS.find((f) => f.key === filter));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Button key={f.key} kind={filter === f.key ? 'primary' : 'plain'} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} ({inFilter(f).length})</Button>
        ))}
        {simToggle}
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {!rows && <li><Empty>Đang tải yêu cầu...</Empty></li>}
        {rows && !shown.length && <li><Empty>Không có yêu cầu nào.</Empty></li>}
        {shown.map((r) => {
          const status = getReturnStatusMeta(r.status);
          const items = faultyItems(r);
          return (
            <li key={r.id} className="p-4 flex flex-wrap justify-between items-start gap-3 text-xs">
              <div className="min-w-0 flex-1 basis-72 space-y-1 text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => onOpenOrder(r.order_id)} className="font-bold text-sm text-brand-700 hover:underline">{r.order_code}</button>
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${status.badge}`}>{status.label}</span>
                  <span>{TYPE_LABEL[r.request_type] || r.request_type}</span>
                </div>
                <div>{r.full_name}, {r.phone || r.email}, gửi {formatDateTimeVN(r.created_at)}</div>
                <p className="text-sm text-slate-900 break-words">{r.reason}</p>
                {items.length > 0 && <div>Món lỗi: {items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}</div>}
                {r.evidence_url && <a href={r.evidence_url} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline">Xem ảnh, video khách gửi</a>}
                {r.bank_account && <div>Hoàn về: <strong className="text-slate-900">{r.bank_name}, {r.bank_account}, {r.bank_holder}</strong></div>}
                {r.admin_note && <div>Ghi chú của shop: {r.admin_note}</div>}
                {r.status === 'REFUNDED' && <div className="text-emerald-700 font-semibold">Đã hoàn {formatVND(r.refund_amount)}{r.refund_reference ? `, mã giao dịch ${r.refund_reference}` : ''}</div>}
              </div>
              <div className="text-right space-y-2">
                <div className="text-slate-600">Giá trị đơn <strong className="text-slate-900 tabular-nums">{formatVND(r.total_amount)}</strong></div>
                <div className="flex flex-wrap justify-end gap-2">
                  {r.status === 'PENDING' && (
                    <Button kind="primary" onClick={() => runAction(() => api.patch(`/returns/admin/${r.id}`, { status: 'APPROVED', admin_note: 'Đã duyệt, chờ nhận hàng hoàn để kiểm tra' }), `Đã duyệt yêu cầu của đơn ${r.order_code}.`)}>Duyệt</Button>
                  )}
                  {r.status === 'APPROVED' && <Button kind="primary" disabled={refundLoading} onClick={() => onRefund(r)}>Kiểm hàng và hoàn tiền</Button>}
                  {['PENDING', 'APPROVED'].includes(r.status) && <Button kind="danger" onClick={() => setRejecting(r)}>Từ chối</Button>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {rejecting && (
        <ReasonDialog
          title={`Từ chối yêu cầu của đơn ${rejecting.order_code}?`}
          description="Khách sẽ thấy lý do này trong đơn hàng và có thể gửi lại một lần."
          reasons={REJECT_REASONS}
          confirmLabel="Từ chối yêu cầu"
          onClose={() => setRejecting(null)}
          onConfirm={async (reason) => {
            await api.patch(`/returns/admin/${rejecting.id}`, { status: 'REJECTED', admin_note: reason });
            setRejecting(null);
            await runAction(async () => {}, `Đã từ chối yêu cầu của đơn ${rejecting.order_code}.`);
          }}
        />
      )}
    </div>
  );
}
