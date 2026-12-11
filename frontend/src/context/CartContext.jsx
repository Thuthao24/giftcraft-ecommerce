import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from './AuthContext';

const CartContext = createContext(null);
const STORAGE_KEY = 'giftcraft_cart_v2';
const HUB_KEY = 'giftcraft_hub_v1';
const PENDING_ACTION_KEY = 'giftcraft_pending_cart_action';
const EMPTY_CART = { items: [], custom_boxes: [], combos: [] };

function applyProductToCart(prev, product, quantity = 1) {
  const idx = prev.items.findIndex((i) => i.product_id === product.id);
  if (idx >= 0) {
    const next = [...prev.items];
    const newQty = Math.min(next[idx].quantity + quantity, product.stock || 99);
    next[idx] = { ...next[idx], quantity: newQty };
    return { ...prev, items: next };
  }
  return {
    ...prev,
    items: [
      ...prev.items,
      {
        product_id: product.id,
        name: product.name,
        price: Number(product.price),
        stock: Number(product.stock || 50),
        image_url: product.image_url,
        quantity,
      },
    ],
  };
}

function applyComboToCart(prev, combo, cardMessage = '') {
  return {
    ...prev,
    combos: [
      ...prev.combos,
      {
        uid: `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        combo_id: combo.id,
        code: combo.code || `CB${combo.id}`,
        name: combo.name,
        price: Number(combo.price),
        image_url: combo.image_url,
        items_summary: (combo.items || []).map((x) => x.name).join(', '),
        card_message: String(cardMessage || '').slice(0, 100),
        quantity: 1,
      },
    ],
  };
}

function applyCustomBoxToCart(prev, boxPreview) {
  return {
    ...prev,
    custom_boxes: [
      ...prev.custom_boxes,
      {
        id: `box-${Date.now()}`,
        box_product_id: boxPreview.box.id,
        box_name: boxPreview.box.name,
        box_image_url: boxPreview.box.image_url || '',
        box_price: Number(boxPreview.box.price || 0),
        items: boxPreview.items.map((it) => ({
          product_id: it.product_id,
          sku: it.sku || '',
          name: it.name,
          price: Number(it.price),
          image_url: it.image_url || '',
          quantity: it.quantity,
        })),
        card_product_id: boxPreview.card ? boxPreview.card.id : null,
        card_name: boxPreview.card ? boxPreview.card.name : null,
        card_fee: boxPreview.card_fee || 0,
        card_message: boxPreview.card_message || '',
        wrap_product_id: boxPreview.wrap ? boxPreview.wrap.id : null,
        wrap_name: boxPreview.wrap ? boxPreview.wrap.name : null,
        wrap_fee: boxPreview.wrap_fee || 0,
        total_box_price: Number(boxPreview.total_box_price),
        quantity: 1,
      },
    ],
  };
}

export function CartProvider({ children }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [hub, setHub] = useState(() => localStorage.getItem(HUB_KEY) || 'Ho Chi Minh');
  const [cartWarnings, setCartWarnings] = useState([]);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const syncedUserIdRef = useRef(null);
  const syncPromiseRef = useRef(null);

  const [cart, setCart] = useState(() => {
    // Only restore cached cart if an authenticated user session exists
    if (!localStorage.getItem('giftcraft_token')) return EMPTY_CART;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        custom_boxes: Array.isArray(parsed.custom_boxes) ? parsed.custom_boxes : [],
        combos: Array.isArray(parsed.combos) ? parsed.combos : [],
      };
    } catch {
      return EMPTY_CART;
    }
  });

  const showToast = (text) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => {
    if (user) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    }
  }, [cart, user]);

  useEffect(() => {
    localStorage.setItem(HUB_KEY, hub);
  }, [hub]);

  const applyServerCart = (data) => {
    if (!data) return;
    setCart({
      items: Array.isArray(data.items) ? data.items : [],
      combos: Array.isArray(data.combos) ? data.combos : [],
      custom_boxes: Array.isArray(data.custom_boxes) ? data.custom_boxes : [],
    });
    setCartWarnings(Array.isArray(data.warnings) ? data.warnings : []);
  };

  const requireLoginForCart = (pendingAction, reasonText) => {
    if (pendingAction) {
      try {
        sessionStorage.setItem(PENDING_ACTION_KEY, JSON.stringify(pendingAction));
      } catch (_) {}
    }
    const targetFrom = pendingAction?.redirectTo || location.pathname + location.search;
    showToast('Vui lòng đăng nhập hoặc đăng ký để thêm vào giỏ hàng.');
    navigate('/auth', {
      state: {
        from: targetFrom,
        reason:
          reasonText ||
          'Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng và đặt mua. Chưa có tài khoản? Chuyển sang tab Đăng ký ngay tại đây.',
      },
    });
    return false;
  };

  // Clear local cart on logout or admin login; on customer login/register, load live DB cart & execute any pending add-to-cart action!
  useEffect(() => {
    if (!user || user.role === 'admin') {
      syncedUserIdRef.current = user?.role === 'admin' ? user.id : null;
      setCart(EMPTY_CART);
      setCartWarnings([]);
      localStorage.removeItem(STORAGE_KEY);
      if (user?.role === 'admin') {
        try {
          sessionStorage.removeItem(PENDING_ACTION_KEY);
        } catch (_) {}
      }
      return;
    }
    if (syncedUserIdRef.current === user.id) return;
    syncedUserIdRef.current = user.id;

    let pending = null;
    try {
      const rawPending = sessionStorage.getItem(PENDING_ACTION_KEY);
      if (rawPending) {
        pending = JSON.parse(rawPending);
        sessionStorage.removeItem(PENDING_ACTION_KEY);
      }
    } catch (_) {
      sessionStorage.removeItem(PENDING_ACTION_KEY);
    }

    if (pending) {
      const mergePayload = { mode: 'merge', items: [], combos: [], custom_boxes: [] };
      let pendingLabel = '';
      if (pending.kind === 'product' && pending.product) {
        mergePayload.items = [{ product_id: pending.product.id, quantity: pending.quantity || 1 }];
        pendingLabel = `"${pending.product.name}"`;
      } else if (pending.kind === 'combo' && pending.combo) {
        mergePayload.combos = [{ combo_id: pending.combo.id, quantity: 1, card_message: pending.cardMessage || '' }];
        pendingLabel = `"${pending.combo.name}"`;
      } else if (pending.kind === 'custom_box' && pending.boxPreview) {
        const bp = pending.boxPreview;
        mergePayload.custom_boxes = [
          {
            box_product_id: bp.box.id,
            items: (bp.items || []).map((it) => ({ product_id: it.product_id, quantity: it.quantity })),
            card_product_id: bp.card ? bp.card.id : null,
            card_message: bp.card_message || '',
            wrap_product_id: bp.wrap ? bp.wrap.id : null,
            quantity: 1,
          },
        ];
        pendingLabel = 'Hộp Quà tự thiết kế';
      }

      const p = api
        .post('/cart/sync', mergePayload)
        .then((res) => {
          applyServerCart(res.data.data);
          if (pendingLabel) showToast(`Đã tự động thêm ${pendingLabel} vào giỏ hàng!`);
        })
        .catch(() => api.get('/cart').then((res) => applyServerCart(res.data.data)).catch(() => {}))
        .finally(() => {
          if (syncPromiseRef.current === p) syncPromiseRef.current = null;
        });
      syncPromiseRef.current = p;
    } else {
      const p = api
        .get('/cart')
        .then((res) => applyServerCart(res.data.data))
        .catch(() => {})
        .finally(() => {
          if (syncPromiseRef.current === p) syncPromiseRef.current = null;
        });
      syncPromiseRef.current = p;
    }
  }, [user]);

  const persistIfLoggedIn = (nextCart) => {
    if (!user || user.role === 'admin') return;
    api
      .post('/cart/sync', {
        mode: 'replace',
        items: nextCart.items,
        combos: nextCart.combos,
        custom_boxes: nextCart.custom_boxes,
      })
      .then((res) => {
        if (res.data?.data?.warnings?.length) {
          setCartWarnings(res.data.data.warnings);
        }
      })
      .catch(() => {});
  };

  const refreshCart = async () => {
    if (!user || user.role === 'admin') return;
    if (syncPromiseRef.current) {
      await syncPromiseRef.current;
      return;
    }
    try {
      const res = await api.get('/cart');
      applyServerCart(res.data.data);
    } catch (_) {}
  };

  const updateCart = (updater, toastText = '') => {
    setCart((prev) => {
      const next = updater(prev);
      persistIfLoggedIn(next);
      return next;
    });
    if (toastText) showToast(toastText);
  };

  const addProduct = (product, quantity = 1) => {
    if (user?.role === 'admin') {
      showToast('Tài khoản Quản trị viên không sử dụng giỏ hàng.');
      return false;
    }
    if (!user) {
      return requireLoginForCart({
        kind: 'product',
        product: {
          id: product.id,
          name: product.name,
          price: Number(product.price),
          stock: Number(product.stock || 50),
          image_url: product.image_url,
        },
        quantity,
        redirectTo: location.pathname + location.search,
      });
    }
    updateCart((prev) => applyProductToCart(prev, product, quantity), `Đã thêm "${product.name}" vào giỏ hàng!`);
    return true;
  };

  const addCombo = (combo, cardMessage = '') => {
    if (user?.role === 'admin') {
      showToast('Tài khoản Quản trị viên không sử dụng giỏ hàng.');
      return false;
    }
    if (!user) {
      return requireLoginForCart({
        kind: 'combo',
        combo: {
          id: combo.id,
          code: combo.code,
          name: combo.name,
          price: Number(combo.price),
          image_url: combo.image_url,
        },
        cardMessage: String(cardMessage || '').slice(0, 100),
        redirectTo: location.pathname + location.search,
      });
    }
    updateCart((prev) => applyComboToCart(prev, combo, cardMessage), `Đã thêm "${combo.name}" vào giỏ hàng!`);
    return true;
  };

  const addCustomBox = (boxPreview) => {
    if (user?.role === 'admin') {
      showToast('Tài khoản Quản trị viên không sử dụng giỏ hàng.');
      return false;
    }
    if (!user) {
      return requireLoginForCart(
        {
          kind: 'custom_box',
          boxPreview,
          redirectTo: '/cart',
        },
        'Vui lòng đăng nhập để thêm Hộp Quà tự thiết kế vào giỏ hàng và đặt mua. Nếu chưa có tài khoản, hãy đăng ký ngay — hộp quà bạn vừa thiết kế sẽ được giữ lại tự động!'
      );
    }
    updateCart((prev) => applyCustomBoxToCart(prev, boxPreview), 'Đã thêm Hộp Quà tự thiết kế vào giỏ hàng!');
    return true;
  };

  const updateProductQty = (productId, qty) => {
    if (!user) return;
    if (qty < 1) return removeProduct(productId);
    updateCart((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.product_id === productId ? { ...i, quantity: Math.min(qty, i.stock || 99) } : i
      ),
    }));
  };

  const updateComboQty = (uid, qty) => {
    if (!user) return;
    if (qty < 1) return removeCombo(uid);
    updateCart((prev) => ({
      ...prev,
      combos: prev.combos.map((c) => (c.uid === uid ? { ...c, quantity: Math.min(qty, 20) } : c)),
    }));
  };

  const updateCustomBoxQty = (boxUid, qty) => {
    if (!user) return;
    if (qty < 1) return removeCustomBox(boxUid);
    updateCart((prev) => ({
      ...prev,
      custom_boxes: prev.custom_boxes.map((b) => (b.id === boxUid ? { ...b, quantity: Math.min(qty, 20) } : b)),
    }));
  };

  const removeProduct = (productId) => {
    if (!user) return;
    updateCart((prev) => ({ ...prev, items: prev.items.filter((i) => i.product_id !== productId) }));
  };

  const removeCombo = (uid) => {
    if (!user) return;
    updateCart((prev) => ({ ...prev, combos: prev.combos.filter((c) => c.uid !== uid) }));
  };

  const removeCustomBox = (boxUid) => {
    if (!user) return;
    updateCart((prev) => ({ ...prev, custom_boxes: prev.custom_boxes.filter((b) => b.id !== boxUid) }));
  };

  const clearCart = () => {
    setCart(EMPTY_CART);
    setCartWarnings([]);
    if (user) {
      api.delete('/cart').catch(() => {});
    }
  };

  const itemCount =
    cart.items.reduce((s, i) => s + i.quantity, 0) +
    cart.custom_boxes.reduce((s, b) => s + b.quantity, 0) +
    cart.combos.reduce((s, c) => s + c.quantity, 0);

  const subtotal =
    cart.items.reduce((s, i) => s + i.price * i.quantity, 0) +
    cart.custom_boxes.reduce((s, b) => s + b.total_box_price * b.quantity, 0) +
    cart.combos.reduce((s, c) => s + c.price * c.quantity, 0);

  return (
    <CartContext.Provider
      value={{
        hub,
        setHub,
        cart,
        cartWarnings,
        itemCount,
        subtotal,
        addProduct,
        addCombo,
        addCustomBox,
        updateProductQty,
        updateComboQty,
        updateCustomBoxQty,
        removeProduct,
        removeCombo,
        removeCustomBox,
        clearCart,
        refreshCart,
      }}
    >
      {children}
      {toast && (
        <div className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-50 px-4 py-3 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-lg border border-slate-700 text-center sm:text-left">
          {toast}
        </div>
      )}
    </CartContext.Provider>
  );
}

export const useCart = () => useContext(CartContext);
