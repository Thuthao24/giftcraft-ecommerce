import React, { useState } from 'react';
import api, { formatVND } from '../../api/client';
import { formatDateTimeVN, getOrderStatusMeta, getReturnStatusMeta, RESOLUTION_LABEL } from '../../utils/labels';
import { photosOf } from '../../utils/media';
import Modal from '../Modal';
import { PhotoRow } from '../PhotoPicker';
import ReasonDialog from '../ReasonDialog';
import ReplacementDialog from './ReplacementDialog';
import { Button, Empty, Field } from './ui';
import { useAdminList } from './useAdminList';

const TYPE_LABEL = { RETURN: 'Đổi trả hàng', REFUND: 'Hoàn tiền', COMPLAINT: 'Khiếu nại dịch vụ' };
const FILTERS = [
  { key: 'open', label: 'Cần xử lý', statuses: ['PENDING', 'APPROVED'] },
  { key: 'closed', label: 'Đã xong', statuses: ['REFUNDED', 'REPLACED', 'REJECTED'] },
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

const RESOLUTION_HINT = {
  RESEND: 'Khách giữ hàng, shop gửi món thay thế 0đ.',
  EXCHANGE: 'Khách gửi lại món cũ, shop gửi món khác 0đ.',
  REFUND: 'Trả lại toàn bộ hoặc một phần tiền.',
};

// Approving also settles how the request will be handled, so the customer knows what to expect
function ApproveDialog({ request, onSaved, onClose }) {
  const isReplacement = Boolean(request.replacement_for_order_id);
  const choices = Object.keys(RESOLUTION_LABEL).filter((key) => key !== 'REFUND' || !isReplacement);
  const wanted = request.request_type === 'REFUND' ? 'REFUND' : request.desired_resolution;
  const [resolution, setResolution] = useState(choices.includes(wanted) ? wanted : choices[0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api.patch(`/returns/admin/${request.id}`, { status: 'APPROVED', resolution, admin_note: note.trim() });
      await onSaved(resolution);
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa duyệt được yêu cầu. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Duyệt yêu cầu của đơn ${request.order_code}`}
      size="sm"
      onClose={onClose}
      busy={busy}
      footer={<><Button onClick={onClose} disabled={busy}>Quay lại</Button><Button kind="primary" disabled={busy} onClick={submit}>{busy ? 'Đang duyệt...' : 'Duyệt yêu cầu'}</Button></>}
    >
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-slate-600 mb-1">Cách xử lý *</legend>
        {choices.map((key) => (
          <label key={key} className="flex items-start gap-2.5 min-h-[44px] py-1 cursor-pointer">
            <input type="radio" name="resolution" checked={resolution === key} onChange={() => setResolution(key)} className="w-4 h-4 mt-0.5 accent-brand-600" />
            <span>
              <strong className="text-slate-900">{RESOLUTION_LABEL[key]}</strong>{wanted === key && ' (khách mong muốn)'}
              <span className="block text-xs">{RESOLUTION_HINT[key]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label="Nhắn khách (không bắt buộc)" className="mt-3" maxLength={500} placeholder="Ví dụ: Shop sẽ gọi bạn hẹn lấy hàng cũ" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
    </Modal>
  );
}

export default function ReturnsTab({ products, includeSimulated, simToggle, reloadKey, runAction, onError, onOpenOrder, onRefund, refundLoading }) {
  const { rows } = useAdminList('/returns/admin', { include_simulated: includeSimulated ? 1 : 0 }, reloadKey, onError);
  const [filter, setFilter] = useState('open');
  const [rejecting, setRejecting] = useState(null);
  const [approving, setApproving] = useState(null);
  const [replacing, setReplacing] = useState(null);
  // A replacement that never arrived leaves the customer with nothing, so the request goes back to the list to handle
  const inFilter = (f) => (rows || []).filter((r) => !f.statuses || f.statuses.includes(r.replacement_failed ? 'APPROVED' : r.status));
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
          const sendsGoods = ['RESEND', 'EXCHANGE'].includes(r.resolution);
          return (
            <li key={r.id} className="p-4 flex flex-wrap justify-between items-start gap-3 text-xs">
              <div className="min-w-0 flex-1 basis-72 space-y-1 text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => onOpenOrder(r.order_id)} className="font-bold text-sm text-brand-700 hover:underline">{r.order_code}</button>
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${r.replacement_failed ? 'bg-red-50 text-red-700' : status.badge}`}>{r.replacement_failed ? 'Gửi bù chưa tới khách' : status.label}</span>
                  <span>{TYPE_LABEL[r.request_type] || r.request_type}</span>
                </div>
                <div>{r.full_name}, {r.phone || r.email}, gửi {formatDateTimeVN(r.created_at)}</div>
                <p className="text-sm text-slate-900 break-words">{r.reason}</p>
                {items.length > 0 && <div>Món lỗi: {items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}</div>}
                {RESOLUTION_LABEL[r.resolution || r.desired_resolution] && r.request_type !== 'COMPLAINT' && (
                  <div>{r.resolution ? 'Cách xử lý' : 'Khách muốn'}: <strong className="text-slate-900">{RESOLUTION_LABEL[r.resolution || r.desired_resolution]}</strong></div>
                )}
                <PhotoRow photos={photosOf(r.evidence_urls_json, r.evidence_url)} />
                {r.bank_account && <div>Hoàn về: <strong className="text-slate-900">{r.bank_name}, {r.bank_account}, {r.bank_holder}</strong></div>}
                {r.admin_note && <div>Ghi chú của shop: {r.admin_note}</div>}
                {r.replacement_order_id && (
                  <div>
                    Đơn gửi bù:{' '}
                    <button type="button" onClick={() => onOpenOrder(r.replacement_order_id)} className="font-semibold text-brand-700 hover:underline">{r.replacement_order_code}</button>
                    , {getOrderStatusMeta(r.replacement_order_status).label.toLowerCase()}
                  </div>
                )}
                {r.status === 'REFUNDED' && <div className="text-emerald-700 font-semibold">Đã hoàn {formatVND(r.refund_amount)}{r.refund_reference ? `, mã giao dịch ${r.refund_reference}` : ''}</div>}
              </div>
              <div className="text-right space-y-2">
                <div className="text-slate-600">Giá trị đơn <strong className="text-slate-900 tabular-nums">{formatVND(r.total_amount)}</strong></div>
                {items.length > 0 && Number(r.suggested_refund) > 0 && (
                  <div className="text-slate-600">Giá trị món lỗi <strong className="text-slate-900 tabular-nums">{formatVND(r.suggested_refund)}</strong></div>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  {r.status === 'PENDING' && <Button kind="primary" onClick={() => setApproving(r)}>Duyệt</Button>}
                  {((r.status === 'APPROVED' && sendsGoods) || r.replacement_failed) && (
                    <Button kind="primary" onClick={() => setReplacing(r)}>{r.replacement_failed ? 'Tạo lại đơn gửi bù' : 'Tạo đơn gửi bù'}</Button>
                  )}
                  {(r.status === 'APPROVED' || r.replacement_failed) && !r.replacement_for_order_id && (
                    <Button kind={sendsGoods ? 'plain' : 'primary'} disabled={refundLoading} onClick={() => onRefund(r)}>{sendsGoods ? 'Hoàn tiền thay thế' : 'Kiểm hàng và hoàn tiền'}</Button>
                  )}
                  {['PENDING', 'APPROVED'].includes(r.status) && <Button kind="danger" onClick={() => setRejecting(r)}>Từ chối</Button>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {approving && (
        <ApproveDialog
          request={approving}
          onClose={() => setApproving(null)}
          onSaved={async (resolution) => {
            const code = approving.order_code;
            setApproving(null);
            await runAction(async () => {}, `Đã duyệt yêu cầu của đơn ${code}: ${RESOLUTION_LABEL[resolution].toLowerCase()}.`);
          }}
        />
      )}
      {replacing && (
        <ReplacementDialog
          request={replacing}
          faulty={faultyItems(replacing)}
          products={products.filter((p) => Number(p.is_active) || faultyItems(replacing).some((f) => Number(f.product_id) === Number(p.id)))}
          onClose={() => setReplacing(null)}
          onSaved={async (message) => {
            setReplacing(null);
            await runAction(async () => {}, message);
          }}
        />
      )}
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
