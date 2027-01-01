import React, { useState } from 'react';
import { Search } from 'lucide-react';
import api, { formatVND } from '../../api/client';
import { formatDateTimeVN, getOrderStatusMeta, getPaymentStatusMeta } from '../../utils/labels';
import Modal from '../Modal';
import { Button, Empty, Field, Pager, fieldClass } from './ui';
import { useAdminList, useDebounced } from './useAdminList';

const TIERS = ['VIP', 'Thân thiết', 'Khách mới'];

function CustomerOrders({ customer, onClose, onOpenOrder, onError }) {
  const { rows } = useAdminList(`/admin/crm/customers/${customer.id}/orders`, {}, 0, onError);
  return (
    <Modal title={`Đơn hàng của ${customer.full_name}`} onClose={onClose}>
      <p className="text-xs text-slate-600 mb-2">{customer.email}{customer.phone ? `, ${customer.phone}` : ''}</p>
      {!rows ? <Empty>Đang tải...</Empty> : !rows.length ? <Empty>Khách này chưa đặt đơn nào.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((o) => (
            <li key={o.id}>
              <button type="button" onClick={() => onOpenOrder(o.id)} className="w-full min-h-[56px] py-2 flex justify-between items-center gap-3 text-left text-xs hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block font-semibold text-brand-700">{o.order_code}{Number(o.is_simulated) ? ' (mẫu)' : ''}</span>
                  <span className="text-slate-600">{formatDateTimeVN(o.created_at)}, {getPaymentStatusMeta(o.payment_status).label}</span>
                </span>
                <span className="text-right shrink-0">
                  <span className="block font-semibold text-slate-900 tabular-nums">{formatVND(o.total_amount)}</span>
                  <span className="text-slate-600">{getOrderStatusMeta(o.status).label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function StaffPanel({ reloadKey, runAction, onError }) {
  const { rows } = useAdminList('/admin/crm/staff', {}, reloadKey, onError);
  const [email, setEmail] = useState('');
  const [removing, setRemoving] = useState(null);
  const setRole = (target, role) => runAction(() => api.patch('/admin/crm/staff', { email: target, role }), role === 'staff' ? `Đã cấp quyền nhân viên cho ${target}.` : `Đã gỡ quyền nhân viên của ${target}.`);
  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
      <div>
        <h2 className="font-bold text-slate-900">Nhân viên đóng gói</h2>
        <p className="text-xs text-slate-600 mt-0.5">Nhân viên xử lý đơn, xem kho và trả lời đánh giá. Họ không thấy doanh thu, giá vốn và khách hàng.</p>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await setRole(email.trim().toLowerCase(), 'staff')) setEmail('');
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <Field label="Email của tài khoản đã đăng ký" className="flex-1 basis-60" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button kind="primary" type="submit">Cấp quyền</Button>
      </form>
      <ul className="divide-y divide-slate-100 text-xs">
        {(rows || []).map((s) => (
          <li key={s.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-all"><strong className="text-slate-900">{s.full_name}</strong>, {s.email}</span>
            {removing === s.id ? (
              <span className="flex gap-2">
                <Button kind="danger" onClick={() => { setRemoving(null); setRole(s.email, 'customer'); }}>Gỡ quyền</Button>
                <Button onClick={() => setRemoving(null)}>Giữ lại</Button>
              </span>
            ) : <Button onClick={() => setRemoving(s.id)}>Gỡ quyền...</Button>}
          </li>
        ))}
        {rows?.length === 0 && <li className="py-2 text-slate-600">Chưa có nhân viên nào.</li>}
      </ul>
    </section>
  );
}

export default function CrmTab({ includeSimulated, simToggle, reloadKey, runAction, onError, onOpenOrder }) {
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState(null);
  const [locking, setLocking] = useState(null);
  const q = useDebounced(query.trim());
  const { rows, pagination } = useAdminList('/admin/crm/customers', { q, tier, page, limit: 20, include_simulated: includeSimulated ? 1 : 0 }, reloadKey, onError);

  const toggleLock = (c) =>
    runAction(() => api.patch(`/admin/crm/customers/${c.id}/lock`, { is_locked: !Number(c.is_locked) }), `Đã ${Number(c.is_locked) ? 'mở khóa' : 'khóa'} tài khoản ${c.email}.`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 basis-60">
          <span className="sr-only">Tìm khách hàng</span>
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input type="search" value={query} placeholder="Tên, email hoặc số điện thoại" onChange={(e) => { setQuery(e.target.value); setPage(1); }} className={`${fieldClass} !mt-0 pl-9`} />
        </label>
        <select aria-label="Hạng khách hàng" value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }} className={`${fieldClass} !mt-0 !w-auto`}>
          <option value="">Mọi hạng</option>
          {TIERS.map((t) => <option key={t}>{t}</option>)}
        </select>
        {simToggle}
      </div>

      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {!rows && <li><Empty>Đang tải khách hàng...</Empty></li>}
        {rows?.length === 0 && <li><Empty>Không có khách hàng nào khớp.</Empty></li>}
        {(rows || []).map((c) => (
          <li key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="min-w-0 flex-1 basis-56">
              <div className="font-semibold text-sm text-slate-900">
                {c.full_name} <span className="ml-1 px-2 py-0.5 rounded-full bg-rose-50 text-brand-700 text-xs">{c.tier}</span>
              </div>
              <div className="text-slate-600 break-all">{c.email}</div>
              <div className="text-slate-600">{c.phone ? <a href={`tel:${c.phone}`} className="text-brand-700 hover:underline">{c.phone}</a> : 'Chưa có số điện thoại'}</div>
            </div>
            <div className="text-slate-600 tabular-nums">
              <strong className="text-sm text-slate-900">{formatVND(c.total_spent)}</strong>
              <br />{c.completed_orders} đơn hoàn thành
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setViewing(c)}>Lịch sử đơn</Button>
              <Button kind={Number(c.is_locked) ? 'plain' : 'danger'} onClick={() => (Number(c.is_locked) ? toggleLock(c) : setLocking(c))}>{Number(c.is_locked) ? 'Mở khóa' : 'Khóa'}</Button>
            </div>
          </li>
        ))}
      </ul>
      <Pager pagination={pagination} onPage={setPage} />
      <StaffPanel reloadKey={reloadKey} runAction={runAction} onError={onError} />

      {viewing && (
        <CustomerOrders customer={viewing} onClose={() => setViewing(null)} onError={onError} onOpenOrder={(id) => { setViewing(null); onOpenOrder(id); }} />
      )}
      {locking && (
        <Modal
          title={`Khóa tài khoản ${locking.full_name}?`}
          size="sm"
          onClose={() => setLocking(null)}
          footer={<><Button onClick={() => setLocking(null)}>Quay lại</Button><Button kind="danger" onClick={() => { toggleLock(locking); setLocking(null); }}>Khóa tài khoản</Button></>}
        >
          Khách sẽ bị đăng xuất ngay và không đăng nhập được cho đến khi bạn mở khóa. Các đơn đã đặt vẫn giữ nguyên.
        </Modal>
      )}
    </div>
  );
}
