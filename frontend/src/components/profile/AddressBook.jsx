import React, { useEffect, useState } from 'react';
import { MapPin, Plus } from 'lucide-react';
import api from '../../api/client';
import { cleanPhone, EMPTY_RECIPIENT, recipientError } from '../../utils/recipient';
import { addressLine } from '../../utils/vnLocations';
import AddressFields, { fieldClass, labelClass } from '../AddressFields';
import Modal from '../Modal';

const MAX_ADDRESSES = 3;
const messageOf = (err) => err.response?.data?.message || 'Chưa lưu được. Vui lòng thử lại.';

function AddressDialog({ address, onSaved, onClose }) {
  const [form, setForm] = useState({
    label: address.label || 'Nhà riêng',
    is_default: Boolean(Number(address.is_default)),
    ...Object.fromEntries(Object.keys(EMPTY_RECIPIENT).map((k) => [k, address[k] || ''])),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    const problem = recipientError(form);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    const body = { ...form, recipient_phone: cleanPhone(form.recipient_phone) };
    try {
      const res = address.id ? await api.put(`/auth/addresses/${address.id}`, body) : await api.post('/auth/addresses', body);
      onSaved(res.data.data);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={address.id ? 'Sửa địa chỉ' : 'Thêm địa chỉ'}
      onClose={onClose}
      busy={busy}
      footer={
        <button type="button" onClick={save} disabled={busy} className="min-h-[44px] px-5 rounded-xl bg-brand-600 text-white font-semibold text-sm disabled:opacity-50">
          {busy ? 'Đang lưu...' : 'Lưu địa chỉ'}
        </button>
      }
    >
      <div className="space-y-3">
        <label className={labelClass}>
          Tên gợi nhớ
          <input value={form.label} maxLength={60} placeholder="Nhà riêng, Công ty, Nhà mẹ..." onChange={(e) => set({ label: e.target.value })} className={fieldClass} />
        </label>
        <AddressFields value={form} onChange={set} />
        <label className="flex items-center gap-2.5 min-h-[44px] text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={form.is_default}
            disabled={Boolean(Number(address.is_default))}
            onChange={(e) => set({ is_default: e.target.checked })}
            className="w-5 h-5 accent-brand-600"
          />
          Dùng làm địa chỉ mặc định
        </label>
        {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

export default function AddressBook({ user }) {
  const [addresses, setAddresses] = useState(null);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/auth/addresses').then((r) => setAddresses(r.data.data || [])).catch((err) => setError(messageOf(err)));
  }, []);

  const request = async (send) => {
    setError('');
    try {
      const res = await send();
      setAddresses(res.data.data);
    } catch (err) {
      setError(messageOf(err));
    }
    setRemoving(null);
  };

  const linkClass = 'min-h-[40px] px-1 font-semibold hover:underline';
  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="font-bold text-slate-900">Sổ địa chỉ ({addresses?.length || 0}/{MAX_ADDRESSES})</h2>
        {addresses && addresses.length < MAX_ADDRESSES && (
          <button
            type="button"
            onClick={() => setEditing({ recipient_name: user.full_name, recipient_phone: user.phone })}
            className="min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl border border-brand-600 text-brand-700 text-sm font-semibold"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> Thêm địa chỉ
          </button>
        )}
      </div>
      {error && <p role="alert" className="mb-2 text-xs font-semibold text-red-600">{error}</p>}
      {addresses?.length === 0 && <p className="text-sm text-slate-600">Lưu địa chỉ để đặt hàng nhanh hơn.</p>}
      <ul className="divide-y divide-slate-100">
        {(addresses || []).map((a) => (
          <li key={a.id} className="py-3 flex gap-3 text-sm">
            <MapPin className="w-4 h-4 mt-0.5 text-brand-600 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">
                {a.label}
                {Number(a.is_default) ? <span className="ml-2 px-2 py-0.5 rounded-full bg-rose-50 text-brand-700 text-xs">Mặc định</span> : null}
              </div>
              <div className="text-slate-600 break-words">{a.recipient_name}, {a.recipient_phone}</div>
              <div className="text-slate-600 break-words">{addressLine(a)}</div>
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-brand-700">
                {removing === a.id ? (
                  <>
                    <span className="inline-flex items-center text-slate-700">Xóa địa chỉ này?</span>
                    <button type="button" onClick={() => request(() => api.delete(`/auth/addresses/${a.id}`))} className={`${linkClass} text-red-700`}>Xóa</button>
                    <button type="button" onClick={() => setRemoving(null)} className={`${linkClass} text-slate-700`}>Giữ lại</button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => setEditing(a)} className={linkClass}>Sửa</button>
                    {!Number(a.is_default) && (
                      <button type="button" onClick={() => request(() => api.put(`/auth/addresses/${a.id}`, { is_default: true }))} className={linkClass}>Đặt mặc định</button>
                    )}
                    <button type="button" onClick={() => setRemoving(a.id)} className={`${linkClass} text-slate-600`}>Xóa</button>
                  </>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <AddressDialog
          address={editing}
          onClose={() => setEditing(null)}
          onSaved={(list) => {
            setAddresses(list);
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}
