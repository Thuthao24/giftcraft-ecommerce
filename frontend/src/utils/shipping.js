import { useEffect, useState } from 'react';
import api from '../api/client';

export function methodsForHub(methods, hub) {
  const zone = hub === 'Ho Chi Minh' ? 'inner_city' : 'outer_province';
  return methods.filter((m) => m.zone === zone || m.zone === 'all');
}

// The method used for "freeship từ ..." hints: the cheapest one that offers free shipping
export function freeshipMethod(methods, hub) {
  return methodsForHub(methods, hub)
    .filter((m) => Number(m.fee) > 0 && Number(m.free_shipping_threshold) > 0)
    .sort((a, b) => Number(a.fee) - Number(b.fee))[0];
}

// "500k", "1,2 triệu"
const shortMoney = (amount) =>
  amount >= 1000000 ? `${(amount / 1000000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} triệu` : `${(amount / 1000).toLocaleString('vi-VN')}k`;

// Banner wording from the live shipping settings; empty until they load or when nothing is offered
export function freeshipSlogan(methods, hub) {
  const method = freeshipMethod(methods, hub);
  if (!method) return '';
  const cap = Number(method.max_freeship_discount || 0);
  const benefit = cap > 0 && cap < Number(method.fee) ? `Giảm ${shortMoney(cap)} phí giao` : 'Freeship';
  return `${benefit} từ ${shortMoney(Number(method.free_shipping_threshold))}`;
}

export function useShippingMethods() {
  const [methods, setMethods] = useState([]);
  useEffect(() => {
    let current = true;
    api.get('/shipping/methods').then((r) => current && setMethods(r.data.data || [])).catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  return methods;
}

// Same rule as the server: freeship is checked on the amount left after the voucher
export function shippingFeeFor(method, netAmount) {
  const fee = Number(method?.fee || 0);
  if (!method || netAmount < Number(method.free_shipping_threshold || 0)) return fee;
  const cap = Number(method.max_freeship_discount || 0);
  return cap > 0 ? Math.max(0, fee - cap) : 0;
}
