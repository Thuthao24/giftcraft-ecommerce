import { useEffect, useRef, useState } from 'react';
import api from '../../api/client';

// Loads an admin list again when its filters change or after any admin action (reloadKey)
export function useAdminList(url, params, reloadKey, onError) {
  const [state, setState] = useState({ rows: null, pagination: null });
  const seq = useRef(0);
  const query = JSON.stringify(params);
  useEffect(() => {
    const id = ++seq.current;
    api
      .get(url, { params: JSON.parse(query) })
      .then((r) => id === seq.current && setState({ rows: r.data.data || [], pagination: r.data.pagination || null }))
      .catch((err) => {
        if (id !== seq.current) return;
        setState((prev) => ({ ...prev, rows: prev.rows || [] }));
        onError(err.response?.data?.message || 'Chưa tải được dữ liệu. Vui lòng thử lại.');
      });
    return () => {
      seq.current += 1;
    };
  }, [url, query, reloadKey]);
  return state;
}

export function useDebounced(value, delay = 400) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
