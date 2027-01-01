import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import api from '../api/client';
import { useAuth } from './AuthContext';

const CartContext = createContext(null);
const GUEST_CART_KEY = 'giftcraft_guest_cart_v1';
const LEGACY_CART_KEY = 'giftcraft_cart_v2';
const HUB_KEY = 'giftcraft_hub_v1';
const EMPTY_CART = { items: [], custom_boxes: [], combos: [] };

const list = (value) => (Array.isArray(value) ? value : []);
const toCart = (data) => ({
  items: list(data?.items),
  combos: list(data?.combos),
  custom_boxes: list(data?.custom_boxes),
});
const isEmptyCart = (c) => !c.items.length && !c.combos.length && !c.custom_boxes.length;
const newUid = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const capOf = (value) => (Number(value) > 0 ? Number(value) : 99);

function readGuestCart() {
  try {
    return toCart(JSON.parse(localStorage.getItem(GUEST_CART_KEY) || '{}'));
  } catch {
    return EMPTY_CART;
  }
}

function writeGuestCart(cart) {
  if (isEmptyCart(cart)) localStorage.removeItem(GUEST_CART_KEY);
  else localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cart));
}

// Only ids, quantities and messages are sent to the server; prices always come from the database
function toCartRequest(cart) {
  return {
    items: cart.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
    combos: cart.combos.map((c) => ({
      uid: c.uid,
      combo_id: c.combo_id,
      quantity: c.quantity,
      card_message: c.card_message || '',
    })),
    custom_boxes: cart.custom_boxes.map((b) => ({ uid: b.id, quantity: b.quantity, ...toBoxConfig(b) })),
  };
}

export function toBoxConfig(box) {
  return {
    box_product_id: box.box_product_id,
    items: list(box.items).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
    card_product_id: box.card_product_id || null,
    card_message: box.card_message || '',
    wrap_product_id: box.wrap_product_id || null,
  };
}

function previewToBoxLine(preview) {
  return {
    box_product_id: preview.box.id,
    box_name: preview.box.name,
    box_image_url: preview.box.image_url || '',
    box_price: Number(preview.box.price || 0),
    items: list(preview.items),
    card_product_id: preview.card?.id || null,
    card_name: preview.card?.name || null,
    card_fee: Number(preview.card_fee || 0),
    card_message: preview.card_message || '',
    wrap_product_id: preview.wrap?.id || null,
    wrap_name: preview.wrap?.name || null,
    wrap_fee: Number(preview.wrap_fee || 0),
    total_box_price: Number(preview.total_box_price || 0),
  };
}

export function CartProvider({ children }) {
  const { user } = useAuth();
  const isShopAccount = user?.role === 'admin' || user?.role === 'staff';
  const isMember = Boolean(user) && !isShopAccount;

  const [hub, setHub] = useState(() => localStorage.getItem(HUB_KEY) || 'Ho Chi Minh');
  const [cart, setCartState] = useState(() => (user ? EMPTY_CART : readGuestCart()));
  const [cartReady, setCartReady] = useState(!user);
  const [cartWarnings, setCartWarnings] = useState([]);
  const [stockConflicts, setStockConflicts] = useState([]);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const cartRef = useRef(cart);
  const queueRef = useRef(Promise.resolve());
  const pendingRef = useRef(0);
  const ownerRef = useRef(undefined);
  const previewSeq = useRef(0);

  const showToast = useCallback((text) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => {
    localStorage.setItem(HUB_KEY, hub);
  }, [hub]);

  const setCart = (next) => {
    cartRef.current = next;
    setCartState(next);
  };

  const applyServerCart = (data) => {
    if (!data) return;
    setCart(toCart(data));
    setCartWarnings(list(data.warnings));
    setStockConflicts(list(data.stock_conflicts));
  };

  // Guest cart: saved in the browser, then re-checked against live prices and stock
  const saveGuestCart = async (next) => {
    setCart(next);
    writeGuestCart(next);
    const seq = ++previewSeq.current;
    if (isEmptyCart(next)) {
      setCartWarnings([]);
      setStockConflicts([]);
      return;
    }
    try {
      const res = await api.post('/cart/preview', toCartRequest(next));
      if (seq !== previewSeq.current || ownerRef.current !== null) return;
      applyServerCart(res.data.data);
      writeGuestCart(cartRef.current);
    } catch (_) {
      // Keep the locally saved cart when the server is unreachable
    }
  };

  // Member cart: requests run one at a time; the screen refreshes from the server after the last one
  const runOnServer = (request) => {
    const owner = ownerRef.current;
    pendingRef.current += 1;
    const job = queueRef.current.then(async () => {
      let failure = null;
      try {
        if (ownerRef.current !== owner) return false; // signed out or switched account meanwhile
        await request();
      } catch (err) {
        failure = err;
      }
      if (ownerRef.current !== owner) return false;
      pendingRef.current -= 1;
      if (pendingRef.current === 0) {
        try {
          const res = await api.get('/cart');
          if (ownerRef.current === owner && pendingRef.current === 0) applyServerCart(res.data.data);
        } catch (_) {
          // The next cart action or page load refreshes again
        }
      }
      if (failure) {
        showToast(failure.response?.data?.message || 'Chưa cập nhật được giỏ hàng. Vui lòng thử lại.');
        return false;
      }
      return true;
    });
    queueRef.current = job.catch(() => false);
    return job;
  };

  // Load the right cart when the visitor signs in, signs out or switches account
  useEffect(() => {
    const owner = isMember ? user.id : isShopAccount ? 'shop' : null;
    if (ownerRef.current === owner) return;
    ownerRef.current = owner;
    queueRef.current = Promise.resolve();
    pendingRef.current = 0;
    localStorage.removeItem(LEGACY_CART_KEY);
    setCartWarnings([]);
    setStockConflicts([]);

    if (owner === 'shop') {
      setCart(EMPTY_CART);
      setCartReady(true);
      return;
    }
    if (owner === null) {
      setCartReady(true);
      saveGuestCart(readGuestCart());
      return;
    }

    const guest = readGuestCart();
    const hasGuestCart = !isEmptyCart(guest);
    setCart(EMPTY_CART);
    setCartReady(false);
    if (hasGuestCart) localStorage.removeItem(GUEST_CART_KEY);
    const request = hasGuestCart
      ? api.post('/cart/sync', { mode: 'merge', ...toCartRequest(guest) })
      : api.get('/cart');
    request
      .then((res) => {
        if (ownerRef.current !== owner) return;
        applyServerCart(res.data.data);
        if (hasGuestCart) showToast('Đã gộp giỏ hàng bạn chọn trước đó vào tài khoản.');
      })
      .catch(() => {
        // Not merged: keep the guest cart so nothing the customer picked is lost
        if (hasGuestCart) writeGuestCart(guest);
      })
      .finally(() => {
        if (ownerRef.current === owner) setCartReady(true);
      });
  }, [user?.id, user?.role]);

  const refreshCart = async () => {
    if (isMember) await runOnServer(async () => {});
    else if (!isShopAccount) await saveGuestCart(cartRef.current);
  };

  const blockShopAccount = () => {
    if (isShopAccount) showToast('Tài khoản quản trị không sử dụng giỏ hàng.');
    return isShopAccount;
  };

  const addProduct = async (product, quantity = 1, { silent = false } = {}) => {
    if (blockShopAccount()) return false;
    const stock = Number(product.stock ?? 99);
    if (isMember) {
      const ok = await runOnServer(() => api.post('/cart/items', { product_id: product.id, quantity }));
      if (ok && !silent) showToast(`Đã thêm "${product.name}" vào giỏ hàng!`);
      return ok;
    }
    const prev = cartRef.current;
    const existing = prev.items.find((i) => i.product_id === product.id);
    const nextQty = (existing?.quantity || 0) + quantity;
    if (nextQty > stock) {
      showToast(stock > 0 ? `"${product.name}" chỉ còn ${stock} sản phẩm.` : `"${product.name}" đã hết hàng.`);
      return false;
    }
    const line = {
      product_id: product.id,
      name: product.name,
      price: Number(product.price),
      stock,
      image_url: product.image_url,
      quantity: nextQty,
    };
    saveGuestCart({
      ...prev,
      items: existing ? prev.items.map((i) => (i === existing ? line : i)) : [...prev.items, line],
    });
    if (!silent) showToast(`Đã thêm "${product.name}" vào giỏ hàng!`);
    return true;
  };

  const addCombo = async (combo, cardMessage = '', { quantity = 1, silent = false } = {}) => {
    if (blockShopAccount()) return false;
    const message = String(cardMessage || '').slice(0, 100);
    const same = cartRef.current.combos.find(
      (c) => Number(c.combo_id) === Number(combo.id) && (c.card_message || '') === message
    );
    if (isMember) {
      const ok = await runOnServer(() =>
        same?.cart_item_id
          ? api.put(`/cart/items/${same.cart_item_id}`, { quantity: same.quantity + quantity })
          : api.post('/cart/items', { item_kind: 'combo', combo_id: combo.id, quantity, card_message: message })
      );
      if (ok && !silent) showToast(`Đã thêm "${combo.name}" vào giỏ hàng!`);
      return ok;
    }
    const cap = capOf(combo.max_available_qty ?? combo.max_qty);
    const nextQty = (same?.quantity || 0) + quantity;
    if (nextQty > cap) {
      showToast(`"${combo.name}" chỉ còn ${cap} bộ.`);
      return false;
    }
    const prev = cartRef.current;
    saveGuestCart({
      ...prev,
      combos: same
        ? prev.combos.map((c) => (c === same ? { ...c, quantity: nextQty } : c))
        : [
            ...prev.combos,
            {
              uid: newUid('combo'),
              combo_id: combo.id,
              code: combo.code,
              name: combo.name,
              price: Number(combo.price),
              image_url: combo.image_url,
              items_summary: list(combo.items).map((x) => x.name).join(', '),
              card_message: message,
              max_qty: cap,
              quantity: nextQty,
            },
          ],
    });
    if (!silent) showToast(`Đã thêm "${combo.name}" vào giỏ hàng!`);
    return true;
  };

  const addCustomBox = async (preview) => {
    if (blockShopAccount()) return false;
    const line = previewToBoxLine(preview);
    if (isMember) {
      const ok = await runOnServer(() =>
        api.post('/cart/items', { item_kind: 'custom_box', quantity: 1, box_config: toBoxConfig(line) })
      );
      if (ok) showToast('Đã thêm Hộp Quà tự thiết kế vào giỏ hàng!');
      return ok;
    }
    const prev = cartRef.current;
    saveGuestCart({
      ...prev,
      custom_boxes: [...prev.custom_boxes, { id: newUid('box'), ...line, quantity: 1 }],
    });
    showToast('Đã thêm Hộp Quà tự thiết kế vào giỏ hàng!');
    return true;
  };

  // kind: 'items' | 'combos' | 'custom_boxes'; key: product_id, combo uid or box id
  const keyOf = (kind, line) => (kind === 'items' ? line.product_id : kind === 'combos' ? line.uid : line.id);

  const changeLine = (kind, key, buildLine, serverRequest) => {
    const prev = cartRef.current;
    const current = prev[kind].find((line) => keyOf(kind, line) === key);
    if (!current) return Promise.resolve(false);
    const changed = buildLine(current);
    const next = {
      ...prev,
      [kind]: prev[kind].flatMap((line) => (line === current ? (changed ? [changed] : []) : [line])),
    };
    if (!isMember) {
      saveGuestCart(next);
      return Promise.resolve(true);
    }
    setCart(next);
    return runOnServer(() => serverRequest(current.cart_item_id, changed));
  };

  const setQty = (kind, key, qty) =>
    qty < 1
      ? removeLine(kind, key)
      : changeLine(
          kind,
          key,
          (line) => ({ ...line, quantity: Math.min(qty, capOf(kind === 'items' ? line.stock : line.max_qty)) }),
          (id, line) => api.put(`/cart/items/${id}`, { quantity: line.quantity })
        );

  const removeLine = (kind, key) =>
    changeLine(kind, key, () => null, (id) => api.delete(`/cart/items/${id}`));

  const updateComboMessage = (uid, message) =>
    changeLine(
      'combos',
      uid,
      (line) => ({ ...line, card_message: message.slice(0, 100) }),
      (id, line) => api.put(`/cart/items/${id}/config`, { card_message: line.card_message })
    );

  const updateCustomBox = (boxId, patch) =>
    changeLine(
      'custom_boxes',
      boxId,
      (line) => ({ ...line, ...(patch.box ? previewToBoxLine(patch) : patch) }),
      (id, line) => api.put(`/cart/items/${id}/config`, { box_config: toBoxConfig(line) })
    );

  const itemCount = [...cart.items, ...cart.combos, ...cart.custom_boxes].reduce((s, l) => s + Number(l.quantity), 0);

  return (
    <CartContext.Provider
      value={{
        hub,
        setHub,
        cart,
        cartReady,
        cartWarnings,
        stockConflicts,
        itemCount,
        addProduct,
        addCombo,
        addCustomBox,
        setQty,
        removeLine,
        updateComboMessage,
        updateCustomBox,
        refreshCart,
        showToast,
      }}
    >
      {children}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-[60] px-4 py-3 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-lg border border-slate-700 text-center sm:text-left"
        >
          {toast}
        </div>
      )}
    </CartContext.Provider>
  );
}

export const useCart = () => useContext(CartContext);
