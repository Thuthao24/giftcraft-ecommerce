import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export default function Breadcrumb({ items, current }) {
  return (
    <nav aria-label="Đường dẫn trang" className="mb-2 text-sm text-slate-500">
      <ol className="flex items-center gap-1 min-w-0">
        {items.map(({ label, to }) => (
          <li key={to} className="flex items-center gap-1 shrink-0">
            <Link to={to} className="inline-flex items-center min-h-[44px] hover:text-brand-600 hover:underline">
              {label}
            </Link>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </li>
        ))}
        <li aria-current="page" className="min-w-0 truncate font-medium text-slate-700">
          {current}
        </li>
      </ol>
    </nav>
  );
}
