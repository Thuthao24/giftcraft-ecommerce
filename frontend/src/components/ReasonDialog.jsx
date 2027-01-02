import React, { useState } from 'react';
import Modal from './Modal';

const OTHER = 'Lý do khác';

// Two-step confirmation that always records why the action was taken.
// `children` adds fields below the reason; `check` returns what is still wrong with them.
export default function ReasonDialog({ title, description, reasons, confirmLabel, onConfirm, onClose, children = null, check = () => '' }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const finalReason = [reason === OTHER ? '' : reason, note.trim()].filter(Boolean).join(' – ');

  const submit = async () => {
    const problem = check();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await onConfirm(finalReason);
    } catch (err) {
      setError(err.response?.data?.message || 'Thao tác chưa thành công. Vui lòng thử lại.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      size="sm"
      busy={busy}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Quay lại
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || finalReason.length < 3}
            className="min-h-[44px] px-4 rounded-xl bg-red-600 text-white font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? 'Đang xử lý...' : confirmLabel}
          </button>
        </>
      }
    >
      {description && <p className="mb-3 leading-relaxed">{description}</p>}
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-slate-600 mb-1">Chọn lý do *</legend>
        {[...reasons, OTHER].map((r) => (
          <label key={r} className="flex items-center gap-2.5 min-h-[40px] cursor-pointer">
            <input
              type="radio"
              name="reason"
              checked={reason === r}
              onChange={() => setReason(r)}
              className="w-4 h-4 accent-brand-600"
            />
            <span>{r}</span>
          </label>
        ))}
      </fieldset>
      <label className="block mt-3 text-xs font-semibold text-slate-600">
        Ghi chú {reason === OTHER ? '*' : '(không bắt buộc)'}
        <textarea
          rows={2}
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-sm font-normal"
        />
      </label>
      {children && <div className="mt-4">{children}</div>}
      {error && <p role="alert" className="mt-2 text-xs font-medium text-red-600">{error}</p>}
    </Modal>
  );
}
