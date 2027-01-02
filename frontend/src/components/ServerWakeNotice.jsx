import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

export default function ServerWakeNotice() {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    const handler = (e) => {
      setWaking(Boolean(e?.detail?.waking));
    };
    window.addEventListener('giftcraft:server-waking', handler);
    return () => window.removeEventListener('giftcraft:server-waking', handler);
  }, []);

  if (!waking) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-28 left-4 right-4 sm:left-auto sm:max-w-sm lg:top-auto lg:bottom-5 lg:left-5 lg:right-auto z-50 bg-slate-900/95 text-white text-xs sm:text-sm rounded-2xl px-4 py-3 shadow-xl border border-slate-700 flex items-center gap-3"
    >
      <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
      <span>
        GiftCraft đang chuẩn bị gian hàng cho bạn, chờ tụi mình vài giây nhé...
      </span>
    </div>
  );
}
