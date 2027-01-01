import { useEffect, useState } from 'react';

const KEY = 'giftcraft_wishlist_v1';
const CHANGED = 'giftcraft:wishlist-changed';

function read() {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(ids) ? ids.map(Number).filter((n) => n > 0) : [];
  } catch {
    return [];
  }
}

export function useWishlist() {
  const [ids, setIds] = useState(read);

  useEffect(() => {
    const sync = () => setIds(read());
    window.addEventListener(CHANGED, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return {
    ids,
    has: (id) => ids.includes(Number(id)),
    toggle: (id) => {
      const current = read();
      const num = Number(id);
      const next = current.includes(num) ? current.filter((x) => x !== num) : [num, ...current].slice(0, 100);
      localStorage.setItem(KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(CHANGED));
    },
  };
}
