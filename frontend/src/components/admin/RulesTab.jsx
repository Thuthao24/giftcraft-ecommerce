import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import api from '../../api/client';
import { HOBBIES, OCCASIONS, RECIPIENTS } from '../../utils/giftOptions';
import Modal from '../Modal';
import { Button, Empty, Field, fieldClass } from './ui';
import { useAdminList } from './useAdminList';

const CRITERIA = [
  { key: 'occasion_tag', label: 'Dịp tặng', options: OCCASIONS },
  { key: 'recipient_tag', label: 'Người nhận', options: RECIPIENTS },
  { key: 'hobby_tag', label: 'Phong cách', options: HOBBIES },
];

function RuleDialog({ rule, onSave, onClose }) {
  const [form, setForm] = useState({
    name: rule.name || '', occasion_tag: rule.occasion_tag || '', recipient_tag: rule.recipient_tag || '', hobby_tag: rule.hobby_tag || '', boost_score: rule.boost_score ?? 20,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!CRITERIA.some((c) => form[c.key])) {
      setError('Chọn ít nhất một điều kiện.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({ ...form, name: form.name.trim(), boost_score: Number(form.boost_score) });
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được quy tắc. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={rule.id ? 'Sửa quy tắc gợi ý' : 'Thêm quy tắc gợi ý'}
      onClose={onClose}
      busy={busy}
      footer={<Button kind="primary" type="submit" form="rule-form" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu quy tắc'}</Button>}
    >
      <form id="rule-form" onSubmit={submit} className="grid sm:grid-cols-3 gap-3">
        <Field label="Tên quy tắc *" className="sm:col-span-3" required maxLength={120} placeholder="Ưu tiên quà 8/3 cho người yêu" value={form.name} onChange={set('name')} />
        {CRITERIA.map(({ key, label, options }) => (
          <Field key={key} label={label}>
            <select value={form[key]} onChange={set(key)} className={fieldClass}>
              <option value="">Tất cả</option>
              {form[key] && !options.includes(form[key]) && <option>{form[key]}</option>}
              {options.map((o) => <option key={o}>{o}</option>)}
            </select>
          </Field>
        ))}
        <Field label="Điểm ưu tiên (0–100) *" className="sm:col-span-3" required type="number" min={0} max={100} value={form.boost_score} onChange={set('boost_score')} />
        {error && <p role="alert" className="sm:col-span-3 text-xs font-semibold text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

export default function RulesTab({ reloadKey, runAction, onError }) {
  const { rows } = useAdminList('/recommendations/admin/rules', {}, reloadKey, onError);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">Quà khớp điều kiện được cộng điểm và hiện lên trước ở trang Gợi ý.</p>
        <Button kind="primary" onClick={() => setEditing({})}><Plus className="w-4 h-4" aria-hidden="true" /> Thêm quy tắc</Button>
      </div>
      <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {rows?.length === 0 && <li><Empty>Chưa có quy tắc nào.</Empty></li>}
        {(rows || []).map((r) => {
          const active = Boolean(Number(r.is_active));
          return (
            <li key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="min-w-0 flex-1 basis-60 text-slate-600">
                <div className="font-semibold text-sm text-slate-900">{r.name}{active ? '' : ' (đang tắt)'}</div>
                <div>{CRITERIA.map((c) => `${c.label}: ${r[c.key] || 'tất cả'}`).join(' · ')}</div>
              </div>
              <div className="font-semibold text-slate-900 tabular-nums">+{r.boost_score} điểm</div>
              <div className="flex gap-2">
                <Button onClick={() => runAction(() => api.patch(`/recommendations/admin/rules/${r.id}`, { is_active: active ? 0 : 1 }), `Đã ${active ? 'tắt' : 'bật'} "${r.name}".`)}>{active ? 'Tắt' : 'Bật'}</Button>
                <Button onClick={() => setEditing(r)}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa</Button>
                <Button kind="danger" aria-label={`Xóa quy tắc ${r.name}`} onClick={() => setRemoving(r)}><Trash2 className="w-4 h-4" aria-hidden="true" /></Button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <RuleDialog
          rule={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            if (editing.id) await api.patch(`/recommendations/admin/rules/${editing.id}`, body);
            else await api.post('/recommendations/admin/rules', body);
            setEditing(null);
            await runAction(async () => {}, `Đã lưu quy tắc "${body.name}".`);
          }}
        />
      )}
      {removing && (
        <Modal
          title="Xóa quy tắc gợi ý?"
          size="sm"
          onClose={() => setRemoving(null)}
          footer={<><Button onClick={() => setRemoving(null)}>Giữ lại</Button><Button kind="danger" onClick={() => { runAction(() => api.delete(`/recommendations/admin/rules/${removing.id}`), `Đã xóa "${removing.name}".`); setRemoving(null); }}>Xóa quy tắc</Button></>}
        >
          "{removing.name}" sẽ bị xóa hẳn. Nếu chỉ muốn ngưng tạm thời, hãy tắt quy tắc.
        </Modal>
      )}
    </div>
  );
}
