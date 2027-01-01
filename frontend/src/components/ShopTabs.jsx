import React from 'react';
import { Link, useLocation } from 'react-router-dom';

export default function ShopTabs() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Loại quà" className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-xl bg-rose-100/60 text-sm font-semibold sm:max-w-md">
      {[
        { to: '/combos', label: 'Hộp quà có sẵn' },
        { to: '/products', label: 'Quà tặng lẻ' },
      ].map((tab) => {
        const active = pathname.startsWith(tab.to);
        return (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={active ? 'page' : undefined}
            className={`min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center rounded-lg transition ${
              active ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-brand-700'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
