import React, { useRef, useState } from 'react';

export const fieldClass =
  'mt-1 w-full min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-normal text-slate-900 focus:outline-none focus:border-brand-500 disabled:bg-slate-100 disabled:text-slate-500';
export const labelClass = 'block text-xs font-semibold text-slate-600';
const BUTTONS = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700',
  plain: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
  danger: 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
};

export function Button({ kind = 'plain', className = '', ...props }) {
  return (
    <button
      type="button"
      className={`min-h-[44px] sm:min-h-[40px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${BUTTONS[kind]} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, className = '', children, ...props }) {
  return (
    <label className={`${labelClass} ${className}`}>
      {label}
      {children || <input className={fieldClass} {...props} />}
    </label>
  );
}

/** FIX-69: wraps runAction so a second click is ignored until the first one is answered. Returns [submitting, runOnce]. */
export function useSubmitOnce(runAction) {
  const running = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const runOnce = async (fn, successMessage) => {
    if (running.current) return false;
    running.current = true;
    setSubmitting(true);
    try {
      return await runAction(fn, successMessage);
    } finally {
      running.current = false;
      setSubmitting(false);
    }
  };
  return [submitting, runOnce];
}

export function Pager({ pagination, onPage }) {
  if (!pagination || pagination.total_pages <= 1) return null;
  const { page, total_pages: pages, total } = pagination;
  return (
    <nav aria-label="Phân trang" className="flex justify-center items-center gap-3 text-xs">
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>Trang trước</Button>
      <span className="font-semibold tabular-nums">Trang {page}/{pages} ({total})</span>
      <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>Trang sau</Button>
    </nav>
  );
}

export function Empty({ children }) {
  return <p className="py-8 text-center text-sm text-slate-600">{children}</p>;
}
