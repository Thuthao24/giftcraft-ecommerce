const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, sanitizePlainText } = require('../../utils/sanitize');
const { validateAndPriceGiftBox } = require('../giftbox/giftbox.service');
const cartRepo = require('./cart.repository');

const GUEST_CART_MAX_LINES = 30;

async function getOrCreateCartId(userId, exec = db, { lockForUpdate = false } = {}) {
  const existingId = await cartRepo.findCartIdByUserId(userId, { lockForUpdate }, exec);
  if (existingId !== null) return existingId;
  await cartRepo.ensureCartRow(userId, exec);
  return cartRepo.findCartIdByUserId(userId, { lockForUpdate }, exec);
}

// How many sets the stock allows, and every part that is missing (FIX-35: the customer is told exactly which ones)
function summarizeParts(parts, emptyReason) {
  if (!parts.length) {
    return { available: false, max_qty: 0, limiting_product_name: null, reason: emptyReason, unavailable_items: [] };
  }
  const limits = parts.map((p) => ({
    ...p,
    possible: p.is_active ? Math.floor(Math.max(0, p.stock) / Math.max(1, p.per_set)) : 0,
  }));
  const missing = limits.filter((p) => p.possible < 1);
  const tightest = limits.reduce((a, b) => (b.possible < a.possible ? b : a));
  const first = missing[0];
  return {
    available: !first,
    max_qty: first ? 0 : tightest.possible,
    limiting_product_name: first ? first.name : tightest.name,
    reason: !first ? '' : first.is_active ? `"${first.name}" đã hết hàng` : `"${first.name}" đã ngừng bán`,
    unavailable_items: missing.map((p) => p.name),
  };
}

async function evaluateComboAvailability(comboId, exec = db) {
  const items = await cartRepo.findComboItemsWithProducts(comboId, exec);
  const parts = items.map((ci) => ({
    name: ci.name,
    stock: Number(ci.stock || 0),
    is_active: Boolean(Number(ci.is_active)),
    per_set: Number(ci.quantity || 1),
  }));
  return { ...summarizeParts(parts, 'Combo không có sản phẩm thành phần hợp lệ'), items };
}

// Box + card + wrap + inner items
async function evaluateCustomBoxAvailability(boxPayload, exec = db) {
  const perBox = new Map();
  const addNeed = (pid, qty) => {
    const id = Number(pid);
    if (Number.isInteger(id) && id > 0) perBox.set(id, (perBox.get(id) || 0) + Math.max(1, Number(qty || 1)));
  };
  for (const pid of [boxPayload.box_product_id, boxPayload.card_product_id, boxPayload.wrap_product_id]) {
    if (pid) addNeed(pid, 1);
  }
  for (const it of Array.isArray(boxPayload.items) ? boxPayload.items : []) {
    addNeed(it.product_id, it.quantity || 1);
  }

  const ids = Array.from(perBox.keys());
  const products = ids.length ? await cartRepo.findProductsByIds(ids, exec) : [];
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const parts = ids.map((id) => ({
    product_id: id,
    name: byId.get(id)?.name || `Sản phẩm #${id}`,
    stock: Number(byId.get(id)?.stock || 0),
    is_active: Boolean(Number(byId.get(id)?.is_active || 0)),
    per_set: perBox.get(id),
  }));
  return {
    ...summarizeParts(parts, 'Cấu hình hộp quà không hợp lệ'),
    components: parts.map((p) => ({
      product_id: p.product_id,
      name: p.name,
      qty_per_box: p.per_set,
      available: Math.max(0, p.stock),
    })),
    products: byId,
  };
}

// A box that cannot be sold right now, described from the catalogue so the customer still recognises it
function describeUnavailableBox(payload, products) {
  const part = (id) => products.get(Number(id)) || null;
  const box = part(payload.box_product_id);
  if (!box) return null;
  const card = part(payload.card_product_id);
  const wrap = part(payload.wrap_product_id);
  const items = payload.items
    .filter((it) => part(it.product_id))
    .map((it) => {
      const p = part(it.product_id);
      return {
        product_id: p.id,
        name: p.name,
        price: Number(p.price),
        image_url: p.image_url || '',
        quantity: Number(it.quantity || 1),
      };
    });
  const price = (p) => Number(p?.price || 0);
  return {
    box_product_id: box.id,
    box_name: box.name,
    box_image_url: box.image_url || '',
    box_price: price(box),
    items,
    card_product_id: card?.id || null,
    card_name: card?.name || null,
    card_fee: price(card),
    card_message: payload.card_message || '',
    wrap_product_id: wrap?.id || null,
    wrap_name: wrap?.name || null,
    wrap_fee: price(wrap),
    total_box_price: price(box) + price(card) + price(wrap) + items.reduce((sum, it) => sum + it.price * it.quantity, 0),
  };
}

// FIX-47: cards and wraps a customer adds to a ready-made box
async function loadUpgrades(ids, exec = db) {
  const wanted = [
    ...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0)),
  ].slice(0, 10);
  if (!wanted.length) return [];
  return cartRepo.findUpgradeProductsByIds(wanted, exec);
}

async function upgradesJson(ids, exec = db) {
  const upgrades = (await loadUpgrades(ids, exec)).filter((u) => Number(u.is_active) && Number(u.stock) > 0);
  return upgrades.length ? JSON.stringify(upgrades.map((u) => u.id)) : null;
}

const parseIds = (json) => {
  try {
    return JSON.parse(json || '[]');
  } catch (_) {
    return [];
  }
};

async function evaluateCartRows(rows, exec, { persist = true } = {}) {
  const items = [];
  const combos = [];
  const custom_boxes = [];
  const warnings = [];

  // FIX-04: Track cross-line aggregated product demand across all singles, combos, and custom boxes
  const demandByProduct = new Map();
  const trackDemand = ({ product_id, name, available, qty_needed, line }) => {
    const pid = Number(product_id);
    if (!demandByProduct.has(pid)) {
      demandByProduct.set(pid, {
        product_id: pid,
        name: name || `SP #${pid}`,
        available: Math.max(0, Number(available || 0)),
        needed: 0,
        affected_lines: [],
      });
    }
    const entry = demandByProduct.get(pid);
    entry.needed += Number(qty_needed || 0);
    entry.affected_lines.push({ ...line, qty_needed: Number(qty_needed || 0) });
  };

  for (const row of rows) {
    if (row.item_kind === 'product') {
      if (!row.product_id || !Number(row.product_active)) {
        warnings.push(`Sản phẩm "${row.product_name || row.product_id}" đã ngừng kinh doanh và đã được loại khỏi giỏ.`);
        if (persist) await cartRepo.deleteCartItemById(row.id, exec);
        continue;
      }
      const liveStock = Number(row.product_stock || 0);
      const qty = liveStock > 0 ? Math.min(Number(row.quantity), liveStock) : 0;
      if (qty === 0) {
        warnings.push(`Sản phẩm "${row.product_name}" hiện đã hết hàng.`);
        if (persist) await cartRepo.deleteCartItemById(row.id, exec);
        continue;
      }
      if (qty !== Number(row.quantity)) {
        if (persist) await cartRepo.updateCartItemQuantity(row.id, qty, exec);
        warnings.push(`Số lượng "${row.product_name}" đã được điều chỉnh về ${qty} theo tồn kho hiện tại.`);
      }
      items.push({
        cart_item_id: row.id,
        product_id: row.product_id,
        name: row.product_name,
        price: Number(row.product_price),
        stock: liveStock,
        max_qty: liveStock,
        image_url: row.product_image,
        quantity: qty,
        line_total: Number(row.product_price) * qty,
      });
      trackDemand({
        product_id: row.product_id,
        name: row.product_name,
        available: liveStock,
        qty_needed: qty,
        line: { kind: 'product', cart_item_id: row.id, label: row.product_name },
      });
    } else if (row.item_kind === 'combo') {
      const comboAvail = await evaluateComboAvailability(row.combo_id, exec);
      const savedUpgrades = await loadUpgrades(parseIds(row.upgrades_json), exec);
      const upgrades = savedUpgrades.filter((u) => Number(u.is_active) && Number(u.stock) > 0);
      if (upgrades.length < savedUpgrades.length) {
        const gone = savedUpgrades.filter((u) => !upgrades.includes(u)).map((u) => `"${u.name}"`);
        warnings.push(`${gone.join(', ')} đã hết nên được bỏ khỏi phần nâng cấp của "${row.combo_name}".`);
        if (persist) {
          await cartRepo.updateCartItemUpgrades(row.id, JSON.stringify(upgrades.map((u) => u.id)), exec);
        }
      }
      const price = Number(row.combo_price) + upgrades.reduce((sum, u) => sum + Number(u.price), 0);
      const line = {
        uid: row.client_uid || `db-combo-${row.id}`,
        cart_item_id: row.id,
        combo_id: row.combo_id,
        code: row.combo_code,
        name: row.combo_name,
        price,
        image_url: row.combo_image,
        items_summary: comboAvail.items.map((x) => x.name).join(', '),
        upgrades: upgrades.map((u) => ({ id: u.id, name: u.name, price: Number(u.price), image_url: u.image_url || '' })),
        card_message: row.card_message || '',
      };
      const requestedQty = Math.max(1, Number(row.quantity || 1));
      const discontinued = !Number(row.combo_active);
      if (discontinued || !comboAvail.available) {
        combos.push({
          ...line,
          unavailable: true,
          discontinued,
          unavailable_reason: discontinued ? 'GiftCraft đã ngừng bán hộp này' : comboAvail.reason,
          unavailable_items: discontinued ? [] : comboAvail.unavailable_items,
          max_qty: 0,
          quantity: requestedQty,
          line_total: 0,
        });
        continue;
      }
      const tightUpgrade = upgrades.find((u) => Number(u.stock) < comboAvail.max_qty);
      const maxQty = Math.min(comboAvail.max_qty, ...upgrades.map((u) => Number(u.stock)));
      const limitingName = tightUpgrade ? tightUpgrade.name : comboAvail.limiting_product_name;
      const effectiveQty = Math.min(requestedQty, maxQty);
      if (effectiveQty !== requestedQty) {
        if (persist) await cartRepo.updateCartItemQuantity(row.id, effectiveQty, exec);
        warnings.push(`Số lượng "${row.combo_name}" đã được điều chỉnh về ${effectiveQty} vì "${limitingName}" sắp hết.`);
      }
      combos.push({
        ...line,
        max_qty: maxQty,
        limiting_product_name: limitingName,
        quantity: effectiveQty,
        line_total: price * effectiveQty,
      });

      const lineRef = { kind: 'combo', cart_item_id: row.id, label: row.combo_name };
      for (const ci of comboAvail.items) {
        trackDemand({
          product_id: ci.product_id,
          name: ci.name,
          available: Number(ci.stock || 0),
          qty_needed: Number(ci.quantity || 1) * effectiveQty,
          line: lineRef,
        });
      }
      for (const u of upgrades) {
        trackDemand({ product_id: u.id, name: u.name, available: Number(u.stock), qty_needed: effectiveQty, line: lineRef });
      }
    } else if (row.item_kind === 'custom_box' && row.box_config_json) {
      let cfg;
      try {
        cfg = JSON.parse(row.box_config_json);
      } catch (_) {
        continue;
      }
      const requestedQty = Math.max(1, Number(row.quantity || 1));
      const boxPayload = {
        box_product_id: cfg.box_product_id || cfg.box?.id,
        items: (cfg.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
        card_product_id: cfg.card_product_id ?? (cfg.card ? cfg.card.id : null),
        card_message: cfg.card_message || '',
        wrap_product_id: cfg.wrap_product_id ?? (cfg.wrap ? cfg.wrap.id : null),
      };

      const boxAvail = await evaluateCustomBoxAvailability(boxPayload, exec);
      const keepAsUnavailable = (reason, missing) => {
        const described = describeUnavailableBox(boxPayload, boxAvail.products);
        if (!described) return;
        custom_boxes.push({
          id: row.client_uid || `db-box-${row.id}`,
          cart_item_id: row.id,
          ...described,
          unavailable: true,
          unavailable_reason: reason,
          unavailable_items: missing,
          max_qty: 0,
          quantity: requestedQty,
          line_total: 0,
        });
      };
      if (!boxAvail.available) {
        keepAsUnavailable(boxAvail.reason, boxAvail.unavailable_items);
        continue;
      }

      const effectiveQty = Math.min(requestedQty, boxAvail.max_qty);
      if (effectiveQty !== requestedQty) {
        if (persist) await cartRepo.updateCartItemQuantity(row.id, effectiveQty, exec);
        warnings.push(
          `Số lượng hộp quà "${cfg.box_name || cfg.box?.name || row.id}" đã được điều chỉnh về ${effectiveQty} do tồn kho thành phần "${boxAvail.limiting_product_name}" chỉ đủ ${boxAvail.max_qty} hộp.`
        );
      }

      // Always re-price & re-validate structure/capacity from authoritative DB rows
      let livePriced = null;
      try {
        livePriced = await validateAndPriceGiftBox(boxPayload, exec, { includeCost: false, boxQuantity: effectiveQty });
      } catch (boxErr) {
        keepAsUnavailable(boxErr.message, []);
        continue;
      }

      custom_boxes.push({
        id: row.client_uid || `db-box-${row.id}`,
        cart_item_id: row.id,
        box_product_id: livePriced.box.id,
        box_name: livePriced.box.name,
        box_image_url: livePriced.box.image_url || '',
        box_price: livePriced.box.price,
        items: livePriced.items,
        card_product_id: livePriced.card ? livePriced.card.id : null,
        card_name: livePriced.card ? livePriced.card.name : null,
        card_fee: Number(livePriced.card_fee || 0),
        card_message: livePriced.card_message || '',
        wrap_product_id: livePriced.wrap ? livePriced.wrap.id : null,
        wrap_name: livePriced.wrap ? livePriced.wrap.name : null,
        wrap_fee: Number(livePriced.wrap_fee || 0),
        total_box_price: Number(livePriced.total_box_price || 0),
        max_qty: boxAvail.max_qty,
        limiting_product_name: boxAvail.limiting_product_name,
        quantity: effectiveQty,
        line_total: Number(livePriced.total_box_price || 0) * effectiveQty,
      });

      for (const comp of boxAvail.components) {
        trackDemand({
          product_id: comp.product_id,
          name: comp.name,
          available: comp.available,
          qty_needed: comp.qty_per_box * effectiveQty,
          line: { kind: 'custom_box', cart_item_id: row.id, label: livePriced.box.name },
        });
      }
    }
  }

  const stock_conflicts = Array.from(demandByProduct.values())
    .filter((entry) => entry.needed > entry.available)
    .map((entry) => ({
      product_id: entry.product_id,
      name: entry.name,
      needed: entry.needed,
      available: entry.available,
      affected_lines: entry.affected_lines,
    }));

  const subtotal =
    items.reduce((s, i) => s + i.line_total, 0) +
    combos.reduce((s, c) => s + c.line_total, 0) +
    custom_boxes.reduce((s, b) => s + b.line_total, 0);

  return { items, combos, custom_boxes, subtotal, warnings, stock_conflicts };
}

// Build authoritative cart response directly from live DB prices & stock (AUD-08 + FIX-04)
async function buildLiveCartPayload(userId, exec = db) {
  const cartId = await getOrCreateCartId(userId, exec);
  const rows = await cartRepo.listCartRowsWithDetails(cartId, exec);
  return { cart_id: cartId, ...(await evaluateCartRows(rows, exec)) };
}

// FIX-15: price & stock-check a guest cart kept in the browser; nothing is stored in the database
async function buildGuestCartPayload({ items, combos, custom_boxes }, exec = db) {
  const list = (value) => (Array.isArray(value) ? value : []).filter((x) => x && typeof x === 'object').slice(0, GUEST_CART_MAX_LINES);
  const qtyOf = (x) => Math.max(1, Math.trunc(Number(x.quantity)) || 1);
  const uidOf = (x, fallback) => String(x.uid || x.id || fallback).slice(0, 60);
  const rows = [];
  for (const it of list(items)) {
    const found = await cartRepo.findGuestProductCartRow(Number(it.product_id) || 0, exec);
    if (found) rows.push({ ...found, item_kind: 'product', quantity: qtyOf(it) });
  }
  for (const cb of list(combos)) {
    const found = await cartRepo.findGuestComboCartRow(Number(cb.combo_id) || 0, exec);
    if (found) {
      rows.push({
        ...found,
        item_kind: 'combo',
        quantity: qtyOf(cb),
        card_message: sanitizePlainText(String(cb.card_message || '').slice(0, 100)),
        upgrades_json: JSON.stringify(Array.isArray(cb.upgrade_ids) ? cb.upgrade_ids : []),
        client_uid: uidOf(cb, `combo-${rows.length}`),
      });
    }
  }
  for (const bx of list(custom_boxes)) {
    rows.push({
      item_kind: 'custom_box',
      quantity: qtyOf(bx),
      box_config_json: JSON.stringify({ ...bx, items: list(bx.items) }),
      client_uid: uidOf(bx, `box-${rows.length}`),
    });
  }
  return evaluateCartRows(rows, exec, { persist: false });
}

async function getCart(userId) {
  return buildLiveCartPayload(userId);
}

async function previewGuestCart(body) {
  return buildGuestCartPayload(body || {});
}

async function syncCart(userId, body) {
  const { items = [], combos = [], custom_boxes = [], mode = 'merge' } = body;

  // Ensure cart row exists outside the transaction so FOR UPDATE acquires X-lock directly without S->X upgrade deadlock
  await cartRepo.ensureCartRow(userId);

  const runSyncTx = () =>
    db.withTransaction(async (tx) => {
      // Lock parent carts row first to serialize per-user mutations and prevent MySQL InnoDB gap-lock deadlocks
      const cartId = await getOrCreateCartId(userId, tx, { lockForUpdate: true });
      if (mode === 'replace') {
        await cartRepo.deleteAllCartItemsByCartId(cartId, tx);
      }

      for (const it of Array.isArray(items) ? items : []) {
        const pid = Number(it.product_id);
        const qty = Math.max(1, Math.trunc(Number(it.quantity || 1)));
        const prod = await cartRepo.findActiveProductById(pid, tx);
        if (!prod || Number(prod.stock) < 1) continue;
        const maxQty = Number(prod.stock);
        const existing = await cartRepo.findProductCartItem(cartId, pid, tx);
        if (existing) {
          const nextQty = Math.min(mode === 'merge' ? Number(existing.quantity) + qty : qty, maxQty);
          await cartRepo.updateCartItemQuantity(existing.id, nextQty, tx);
        } else {
          await cartRepo.insertProductCartItem(cartId, pid, Math.min(qty, maxQty), tx);
        }
      }

      for (const cb of Array.isArray(combos) ? combos : []) {
        const cid = Number(cb.combo_id);
        const qty = Math.max(1, Math.trunc(Number(cb.quantity || 1)));
        const msg = sanitizePlainText(String(cb.card_message || '').slice(0, 100));
        const combo = await cartRepo.findActiveComboById(cid, tx);
        if (!combo) continue;
        // Insert requested qty; buildLiveCartPayload immediately validates component stock, clamps to max_qty, or removes with warning
        await cartRepo.insertComboCartItem(cartId, cid, qty, msg, await upgradesJson(cb.upgrade_ids, tx), tx);
      }

      for (const bx of Array.isArray(custom_boxes) ? custom_boxes : []) {
        const qty = Math.max(1, Math.trunc(Number(bx.quantity || 1)));
        const boxPayload = {
          box_product_id: bx.box_product_id || bx.box?.id,
          items: (bx.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
          card_product_id: bx.card_product_id ?? (bx.card ? bx.card.id : null),
          card_message: bx.card_message || '',
          wrap_product_id: bx.wrap_product_id ?? (bx.wrap ? bx.wrap.id : null),
        };
        try {
          const avail = await evaluateCustomBoxAvailability(boxPayload, tx);
          if (!avail.available) {
            // Keep it: the cart shows which part is missing so the customer can replace it
            if (describeUnavailableBox(boxPayload, avail.products)) {
              const kept = { ...boxPayload, card_message: sanitizePlainText(String(boxPayload.card_message).slice(0, 100)) };
              await cartRepo.insertCustomBoxCartItem(cartId, qty, JSON.stringify(kept), tx);
            }
            continue;
          }
          const effectiveQty = Math.min(qty, avail.max_qty);
          const priced = await validateAndPriceGiftBox(boxPayload, tx, { includeCost: false, boxQuantity: effectiveQty });
          await cartRepo.insertCustomBoxCartItem(cartId, effectiveQty, JSON.stringify(priced), tx);
        } catch (_) {
          // Skip invalid or out-of-stock custom box silently during sync
        }
      }

      return buildLiveCartPayload(userId, tx);
    });

  let payload;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      payload = await runSyncTx();
      break;
    } catch (err) {
      if ((err?.code === 'ER_LOCK_DEADLOCK' || err?.errno === 1213) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 40 * attempt));
        continue;
      }
      throw err;
    }
  }
  return payload;
}

async function addCartItem(userId, body) {
  const cartId = await getOrCreateCartId(userId);
  const kind = body.item_kind || 'product';
  const quantity = Number(body.quantity || 1);
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError(400, 'Số lượng phải >= 1.');
  }

  if (kind === 'custom_box') {
    const priced = await validateAndPriceGiftBox(body.box_config || body, db, { includeCost: false, boxQuantity: quantity });
    const insertId = await cartRepo.insertCustomBoxCartItem(cartId, quantity, JSON.stringify(priced));
    return {
      status: 201,
      message: 'Đã thêm hộp quà cá nhân hóa vào giỏ hàng.',
      data: { id: insertId, box_config: priced },
    };
  }

  if (kind === 'combo') {
    const comboId = Number(body.combo_id);
    const rawCardMsg = String(body.card_message || '');
    if (rawCardMsg.length > 100) {
      throw new AppError(400, 'Lời chúc kèm combo không được vượt quá 100 ký tự.');
    }
    const cardMsg = sanitizePlainText(rawCardMsg);
    const combo = await cartRepo.findActiveComboById(comboId);
    if (!combo) throw new AppError(404, 'Combo không tồn tại hoặc đã ngừng bán.');

    // FIX-04: Validate component-level stock before adding combo to cart
    const avail = await evaluateComboAvailability(comboId, db);
    if (!avail.available) {
      throw new AppError(409, `Combo "${combo.name}" hiện không đủ tồn kho (${avail.reason}).`);
    }
    if (quantity > avail.max_qty) {
      throw new AppError(
        409,
        `Combo "${combo.name}" chỉ còn tối đa ${avail.max_qty} bộ trong kho (giới hạn bởi "${avail.limiting_product_name}").`
      );
    }

    const insertId = await cartRepo.insertComboCartItem(
      cartId,
      comboId,
      quantity,
      cardMsg,
      await upgradesJson(body.upgrade_ids, db)
    );
    return {
      status: 201,
      message: 'Đã thêm combo vào giỏ hàng.',
      data: { id: insertId, max_qty: avail.max_qty, limiting_product_name: avail.limiting_product_name },
    };
  }

  const productId = Number(body.product_id);
  const product = await cartRepo.findActiveProductById(productId);
  if (!product) throw new AppError(404, 'Sản phẩm không tồn tại hoặc đã ngừng bán.');

  const existing = await cartRepo.findProductCartItem(cartId, productId);
  const targetQty = existing ? Number(existing.quantity) + quantity : quantity;
  if (targetQty > Number(product.stock)) {
    throw new AppError(409, `Sản phẩm "${product.name}" chỉ còn ${product.stock} sản phẩm trong kho.`);
  }

  if (existing) {
    await cartRepo.updateCartItemQuantity(existing.id, targetQty);
    return { status: 200, message: 'Đã cập nhật số lượng trong giỏ hàng.' };
  }
  const insertId = await cartRepo.insertProductCartItem(cartId, productId, quantity);
  return { status: 201, message: 'Đã thêm sản phẩm vào giỏ hàng.', data: { id: insertId } };
}

async function updateCartItemQuantity(userId, rawItemId, rawQuantity) {
  const cartId = await getOrCreateCartId(userId);
  const itemId = parsePositiveInt(rawItemId, 'ID mục giỏ hàng');
  const quantity = Number(rawQuantity);
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError(400, 'Số lượng phải >= 1.');
  }

  const item = await cartRepo.findCartItemByIdAndCartId(itemId, cartId);
  if (!item) throw new AppError(404, 'Không tìm thấy sản phẩm trong giỏ.');

  if (item.item_kind === 'product') {
    const prod = await cartRepo.findProductStockInfoById(item.product_id);
    if (!prod || !Number(prod.is_active)) {
      throw new AppError(409, 'Sản phẩm này đã ngừng kinh doanh.');
    }
    if (quantity > Number(prod.stock)) {
      throw new AppError(409, `Chỉ còn ${prod.stock} sản phẩm "${prod.name}" trong kho.`);
    }
  } else if (item.item_kind === 'combo') {
    const combo = await cartRepo.findComboStatusById(item.combo_id);
    if (!combo || !Number(combo.is_active)) {
      throw new AppError(409, 'Combo này đã ngừng kinh doanh.');
    }
    const avail = await evaluateComboAvailability(item.combo_id, db);
    if (!avail.available) {
      throw new AppError(409, `Combo "${combo.name}" hiện không đủ tồn kho (${avail.reason}).`);
    }
    if (quantity > avail.max_qty) {
      throw new AppError(
        409,
        `Combo "${combo.name}" chỉ còn tối đa ${avail.max_qty} bộ trong kho (giới hạn bởi "${avail.limiting_product_name}").`
      );
    }
  } else if (item.item_kind === 'custom_box' && item.box_config_json) {
    const cfg = JSON.parse(item.box_config_json);
    await validateAndPriceGiftBox(
      {
        box_product_id: cfg.box_product_id || cfg.box?.id,
        items: (cfg.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
        card_product_id: cfg.card_product_id ?? (cfg.card ? cfg.card.id : null),
        card_message: cfg.card_message || '',
        wrap_product_id: cfg.wrap_product_id ?? (cfg.wrap ? cfg.wrap.id : null),
      },
      db,
      { includeCost: false, boxQuantity: quantity }
    );
  }

  await cartRepo.updateCartItemQuantity(itemId, quantity);
}

async function updateCartItemConfig(userId, rawItemId, body) {
  const cartId = await getOrCreateCartId(userId);
  const itemId = parsePositiveInt(rawItemId, 'ID mục giỏ hàng');

  const row = await cartRepo.findCartItemByIdAndCartId(itemId, cartId);
  if (!row) throw new AppError(404, 'Không tìm thấy mục này trong giỏ hàng.');

  if (row.item_kind === 'combo') {
    const rawMsg = String(body.card_message ?? row.card_message ?? '');
    if (rawMsg.length > 100) {
      throw new AppError(400, 'Lời chúc kèm combo không được vượt quá 100 ký tự.');
    }
    const cleanMsg = sanitizePlainText(rawMsg);
    const upgrades = body.upgrade_ids === undefined ? row.upgrades_json : await upgradesJson(body.upgrade_ids, db);
    await cartRepo.updateCartItemComboConfig(itemId, cleanMsg, upgrades);
    const cart = await buildLiveCartPayload(userId);
    return { message: 'Đã cập nhật hộp quà trong giỏ.', data: cart };
  }

  if (row.item_kind === 'custom_box') {
    let curCfg = {};
    try {
      curCfg = JSON.parse(row.box_config_json || '{}');
    } catch (_) {
      curCfg = {};
    }

    const incomingCfg = body.box_config || (body.box_product_id !== undefined ? body : null);
    const nextQty = body.quantity !== undefined ? Number(body.quantity) : Number(row.quantity || 1);
    if (!Number.isInteger(nextQty) || nextQty < 1) {
      throw new AppError(400, 'Số lượng hộp quà phải >= 1.');
    }

    const nextPayload = incomingCfg
      ? {
          box_product_id: incomingCfg.box_product_id || incomingCfg.box?.id,
          items: (incomingCfg.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
          card_product_id: incomingCfg.card_product_id ?? (incomingCfg.card ? incomingCfg.card.id : null),
          card_message:
            incomingCfg.card_message !== undefined
              ? incomingCfg.card_message
              : body.card_message !== undefined
                ? body.card_message
                : '',
          wrap_product_id: incomingCfg.wrap_product_id ?? (incomingCfg.wrap ? incomingCfg.wrap.id : null),
        }
      : {
          box_product_id: curCfg.box_product_id || curCfg.box?.id,
          items: (curCfg.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
          card_product_id: curCfg.card_product_id ?? (curCfg.card ? curCfg.card.id : null),
          card_message: body.card_message !== undefined ? body.card_message : curCfg.card_message || '',
          wrap_product_id: curCfg.wrap_product_id ?? (curCfg.wrap ? curCfg.wrap.id : null),
        };

    const priced = await validateAndPriceGiftBox(nextPayload, db, {
      includeCost: false,
      boxQuantity: nextQty,
    });

    await cartRepo.updateCartItemCustomBox(itemId, JSON.stringify(priced), nextQty);
    const cart = await buildLiveCartPayload(userId);
    return { message: 'Đã cập nhật cấu hình hộp quà trong giỏ hàng.', data: cart };
  }

  throw new AppError(400, 'Sản phẩm lẻ không hỗ trợ chỉnh sửa cấu hình hộp/lời chúc.');
}

async function deleteCartItem(userId, rawItemId) {
  const cartId = await getOrCreateCartId(userId);
  const itemId = parsePositiveInt(rawItemId, 'ID mục giỏ hàng');
  await cartRepo.deleteCartItemByIdAndCartId(itemId, cartId);
}

async function clearCart(userId) {
  const cartId = await getOrCreateCartId(userId);
  await cartRepo.deleteAllCartItemsByCartId(cartId);
}

module.exports = {
  getOrCreateCartId,
  buildLiveCartPayload,
  evaluateComboAvailability,
  evaluateCustomBoxAvailability,
  getCart,
  previewGuestCart,
  syncCart,
  addCartItem,
  updateCartItemQuantity,
  updateCartItemConfig,
  deleteCartItem,
  clearCart,
};
