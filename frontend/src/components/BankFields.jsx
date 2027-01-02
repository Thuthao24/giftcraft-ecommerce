import React, { useState } from 'react';

export const EMPTY_BANK = { bank_name: '', bank_account: '', bank_holder: '' };
const FIELDS = [
  ['bank_name', 'Ngân hàng'],
  ['bank_account', 'Số tài khoản'],
  ['bank_holder', 'Chủ tài khoản'],
];
const inputClass = 'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-normal';

/** Same rule as the server: all three parts, or none when the account is optional. */
export function bankError(bank, { required = true } = {}) {
  const filled = Object.values(bank).filter((v) => v.trim()).length;
  if (!filled && !required) return '';
  if (filled < 3) return 'Nhập đủ tên ngân hàng, số tài khoản và chủ tài khoản để nhận tiền hoàn.';
  if (!/^\d{6,20}$/.test(bank.bank_account.replace(/[\s.-]/g, ''))) return 'Số tài khoản gồm 6–20 chữ số.';
  return '';
}

export function BankFields({ value, onChange, required = true, legend }) {
  return (
    <fieldset className="grid sm:grid-cols-3 gap-3">
      <legend className="text-xs text-slate-600 mb-2">{legend}</legend>
      {FIELDS.map(([name, label]) => (
        <label key={name} className="block text-xs font-semibold text-slate-600">
          {label}{required ? ' *' : ''}
          <input
            value={value[name]}
            maxLength={name === 'bank_account' ? 30 : 120}
            inputMode={name === 'bank_account' ? 'numeric' : undefined}
            onChange={(e) => onChange({ ...value, [name]: e.target.value })}
            className={inputClass}
          />
        </label>
      ))}
    </fieldset>
  );
}

// Shows the saved refund account and lets the customer add or correct it until the money is sent
export function BankEditor({ saved, onSave }) {
  const hasAccount = Boolean(saved.bank_account);
  const [editing, setEditing] = useState(!hasAccount);
  const [bank, setBank] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!editing) {
    return (
      <p className="text-xs text-slate-700">
        Tiền hoàn sẽ chuyển vào: <strong>{saved.bank_name}, {saved.bank_account}, {saved.bank_holder}</strong>{' '}
        <button type="button" onClick={() => setEditing(true)} className="min-h-[40px] px-1 font-semibold text-brand-700 hover:underline">Sửa</button>
      </p>
    );
  }
  const save = async (e) => {
    e.preventDefault();
    const problem = bankError(bank);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await onSave(bank);
      setEditing(false);
    } catch (err) {
      setError(err.response?.data?.message || 'Chưa lưu được tài khoản. Vui lòng thử lại.');
    }
    setBusy(false);
  };
  return (
    <form onSubmit={save} noValidate className="space-y-2">
      <BankFields value={bank} onChange={setBank} legend="Tài khoản bạn muốn nhận tiền hoàn" />
      {error && <p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className="min-h-[44px] px-4 rounded-xl bg-brand-600 text-white text-xs font-semibold disabled:opacity-50">
        {busy ? 'Đang lưu...' : 'Lưu tài khoản nhận tiền'}
      </button>
    </form>
  );
}
