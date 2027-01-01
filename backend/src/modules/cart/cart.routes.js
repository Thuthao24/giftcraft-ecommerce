const express = require('express');
const db = require('../../config/db');
const { requireAuth } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, sanitizePlainText } = require('../../utils/sanitize');
const { validateAndPriceGiftBox } = require('../giftbox/giftbox.routes');

const router = express.Router();
const GUEST_CART_MAX_LINES = 30;

async function runThrottledVnpaySweep() {
  try {
    const orderModule = require('../order/order.routes');
    if (typeof orderModule.expireUnpaidVnpayOrdersThrottled === 'function') {
      await orderModule.expireUnpaidVnpayOrdersThrottled(60000);
    }
  } catch (_) {
    // Non-fatal in cart read/sync
  }
}

async function getOrCreateCartId(userId, exec = db, { lockForUpdate = false } = {}) {
  if (lockForUpdate) {
    const [locked] = await exec.query('SELECT id FROM carts WHERE user_id = ? FOR UPDATE', [userId]);
    if (locked.length) return locked[0].id;
    await exec.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [userId]);
    const [lockedAfter] = await exec.query('SELECT id FROM carts WHERE user_id = ? FOR UPDATE', [userId]);
    return lockedAfter[0].id;
  }
  const [rows] = await exec.query('SELECT id FROM carts WHERE user_id = ?', [userId]);
  if (rows.length) return rows[0].id;
  await exec.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [userId]);
  const [after] = await exec.query('SELECT id FROM carts WHERE user_id = ?', [userId]);
  return after[0].id;
}

// FIX-04: Compute real component-level availability & max_qty for a curated combo
async function evaluateComboAvailability(comboId, exec = db) {
  const [cItems] = await exec.query(
    `SELECT ci.product_id, ci.quantity, p.name, p.stock, p.is_active, p.price
     FROM combo_items ci
     JOIN products p ON ci.product_id = p.id
     WHERE ci.combo_id = ?`,
    [Number(comboId)]
  );
  if (!cItems.length) {
    return {
      available: false,
      max_qty: 0,
      limiting_product_name: null,
      reason: 'Combo không có sản phẩm thành phần hợp lệ',
      items: [],
    };
  }

  let minPossible = Infinity;
  let limitingName = null;

  for (const ci of cItems) {
    if (!Number(ci.is_active)) {
      return {
        available: false,
        max_qty: 0,
        limiting_product_name: ci.name,
        reason: `Thành phần "${ci.name}" đã ngừng kinh doanh`,
        items: cItems,
      };
    }
    const perCombo = Math.max(1, Number(ci.quantity || 1));
    const stock = Math.max(0, Number(ci.stock || 0));
    const possible = Math.floor(stock / perCombo);
    if (possible < minPossible) {
      minPossible = possible;
      limitingName = ci.name;
    }
  }

  if (!Number.isFinite(minPossible) || minPossible < 1) {
    return {
      available: false,
      max_qty: 0,
      limiting_product_name: limitingName,
      reason: `Thành phần "${limitingName || 'trong combo'}" hiện đã hết hàng`,
      items: cItems,
    };
  }

  return {
    available: true,
    max_qty: minPossible,
    limiting_product_name: limitingName,
    reason: '',
    items: cItems,
  };
}

// FIX-04: Compute real component-level availability & max_qty for a custom gift box (box + card + wrap + inner items)
async function evaluateCustomBoxAvailability(boxPayload, exec = db) {
  const requiredPerBox = new Map();
  const addNeed = (pid, qty) => {
    const id = Number(pid);
    if (!Number.isInteger(id) || id < 1) return;
    requiredPerBox.set(id, (requiredPerBox.get(id) || 0) + Math.max(1, Number(qty || 1)));
  };

  if (boxPayload.box_product_id) addNeed(boxPayload.box_product_id, 1);
  if (boxPayload.card_product_id) addNeed(boxPayload.card_product_id, 1);
  if (boxPayload.wrap_product_id) addNeed(boxPayload.wrap_product_id, 1);
  for (const it of Array.isArray(boxPayload.items) ? boxPayload.items : []) {
    addNeed(it.product_id, it.quantity || 1);
  }

  const productIds = Array.from(requiredPerBox.keys());
  if (!productIds.length) {
    return {
      available: false,
      max_qty: 0,
      limiting_product_name: null,
      reason: 'Cấu hình hộp quà không hợp lệ',
      components: [],
    };
  }

  const placeholders = productIds.map(() => '?').join(', ');
  const [prodRows] = await exec.query(
    `SELECT id, name, stock, is_active FROM products WHERE id IN (${placeholders})`,
    productIds
  );
  const prodById = new Map(prodRows.map((p) => [Number(p.id), p]));

  let minPossible = Infinity;
  let limitingName = null;
  const components = [];

  for (const [pid, qtyPerBox] of requiredPerBox.entries()) {
    const prod = prodById.get(pid);
    if (!prod || !Number(prod.is_active)) {
      const label = prod ? prod.name : `Sản phẩm #${pid}`;
      return {
        available: false,
        max_qty: 0,
        limiting_product_name: label,
        reason: `Thành phần "${label}" không tồn tại hoặc đã ngừng kinh doanh`,
        components: [],
      };
    }
    const available = Math.max(0, Number(prod.stock || 0));
    const possible = Math.floor(available / qtyPerBox);
    components.push({
      product_id: pid,
      name: prod.name,
      qty_per_box: qtyPerBox,
      available,
    });
    if (possible < minPossible) {
      minPossible = possible;
      limitingName = prod.name;
    }
  }

  if (!Number.isFinite(minPossible) || minPossible < 1) {
    return {
      available: false,
      max_qty: 0,
      limiting_product_name: limitingName,
      reason: `Thành phần "${limitingName || 'trong hộp'}" không đủ tồn kho`,
      components,
    };
  }

  return {
    available: true,
    max_qty: minPossible,
    limiting_product_name: limitingName,
    reason: '',
    components,
  };
}

const CART_ROW_SELECT = `
            p.name AS product_name, p.price AS product_price, p.stock AS product_stock, p.image_url AS product_image, p.is_active AS product_active,
            cb.code AS combo_code, cb.name AS combo_name, cb.price AS combo_price, cb.image_url AS combo_image, cb.is_active AS combo_active`;

// Build authoritative cart response directly from live DB prices & stock (AUD-08 + FIX-04)
async function buildLiveCartPayload(userId, exec = db) {
  const cartId = await getOrCreateCartId(userId, exec);
  const [rows] = await exec.query(
    `SELECT ci.*, ${CART_ROW_SELECT}
     FROM cart_items ci
     LEFT JOIN products p ON ci.product_id = p.id
     LEFT JOIN combos cb ON ci.combo_id = cb.id
     WHERE ci.cart_id = ?
     ORDER BY ci.id ASC`,
    [cartId]
  );
  return { cart_id: cartId, ...(await evaluateCartRows(rows, exec)) };
}

// FIX-15: price & stock-check a guest cart kept in the browser; nothing is stored in the database
async function buildGuestCartPayload({ items, combos, custom_boxes }, exec = db) {
  const list = (value) => (Array.isArray(value) ? value : []).filter((x) => x && typeof x === 'object').slice(0, GUEST_CART_MAX_LINES);
  const qtyOf = (x) => Math.max(1, Math.trunc(Number(x.quantity)) || 1);
  const uidOf = (x, fallback) => String(x.uid || x.id || fallback).slice(0, 60);
  const rows = [];
  for (const it of list(items)) {
    const [found] = await exec.query(
      `SELECT p.id AS product_id, ${CART_ROW_SELECT} FROM products p LEFT JOIN combos cb ON cb.id = NULL WHERE p.id = ?`,
      [Number(it.product_id) || 0]
    );
    if (found.length) rows.push({ ...found[0], item_kind: 'product', quantity: qtyOf(it) });
  }
  for (const cb of list(combos)) {
    const [found] = await exec.query(
      `SELECT cb.id AS combo_id, ${CART_ROW_SELECT} FROM combos cb LEFT JOIN products p ON p.id = NULL WHERE cb.id = ?`,
      [Number(cb.combo_id) || 0]
    );
    if (found.length) {
      rows.push({
        ...found[0],
        item_kind: 'combo',
        quantity: qtyOf(cb),
        card_message: sanitizePlainText(String(cb.card_message || '').slice(0, 100)),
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

async function evaluateCartRows(rows, rawExec, { persist = true } = {}) {
  // Guest rows have no cart_items record, so corrections are only reported back, never written
  const exec = persist
    ? rawExec
    : { query: (sql, params) => (/^(UPDATE|DELETE)/.test(sql) ? [[]] : rawExec.query(sql, params)) };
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
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }
      const liveStock = Number(row.product_stock || 0);
      const qty = liveStock > 0 ? Math.min(Number(row.quantity), liveStock) : 0;
      if (qty === 0) {
        warnings.push(`Sản phẩm "${row.product_name}" hiện đã hết hàng.`);
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }
      if (qty !== Number(row.quantity)) {
        await exec.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [qty, row.id]);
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
      if (!row.combo_id || !Number(row.combo_active)) {
        warnings.push(`Combo "${row.combo_name || row.combo_id}" đã ngừng kinh doanh.`);
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }
      const comboAvail = await evaluateComboAvailability(row.combo_id, exec);
      if (!comboAvail.available) {
        warnings.push(`Combo "${row.combo_name}" không còn đủ hàng (${comboAvail.reason}) và đã được loại khỏi giỏ.`);
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }
      const requestedQty = Math.max(1, Number(row.quantity || 1));
      const effectiveQty = Math.min(requestedQty, comboAvail.max_qty);
      if (effectiveQty !== requestedQty) {
        await exec.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [effectiveQty, row.id]);
        warnings.push(
          `Số lượng combo "${row.combo_name}" đã được điều chỉnh về ${effectiveQty} theo tồn kho hiện tại (giới hạn bởi "${comboAvail.limiting_product_name}").`
        );
      }

      combos.push({
        uid: row.client_uid || `db-combo-${row.id}`,
        cart_item_id: row.id,
        combo_id: row.combo_id,
        code: row.combo_code,
        name: row.combo_name,
        price: Number(row.combo_price),
        image_url: row.combo_image,
        items_summary: comboAvail.items.map((x) => x.name).join(', '),
        card_message: row.card_message || '',
        max_qty: comboAvail.max_qty,
        limiting_product_name: comboAvail.limiting_product_name,
        quantity: effectiveQty,
        line_total: Number(row.combo_price) * effectiveQty,
      });

      for (const ci of comboAvail.items) {
        trackDemand({
          product_id: ci.product_id,
          name: ci.name,
          available: Number(ci.stock || 0),
          qty_needed: Number(ci.quantity || 1) * effectiveQty,
          line: { kind: 'combo', cart_item_id: row.id, label: row.combo_name },
        });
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
      if (!boxAvail.available) {
        warnings.push(
          `Hộp quà tự thiết kế "${cfg.box_name || cfg.box?.name || row.id}" không còn đủ hàng (${boxAvail.reason}) và đã được loại khỏi giỏ.`
        );
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }

      let effectiveQty = Math.min(requestedQty, boxAvail.max_qty);
      if (effectiveQty !== requestedQty) {
        await exec.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [effectiveQty, row.id]);
        warnings.push(
          `Số lượng hộp quà "${cfg.box_name || cfg.box?.name || row.id}" đã được điều chỉnh về ${effectiveQty} do tồn kho thành phần "${boxAvail.limiting_product_name}" chỉ đủ ${boxAvail.max_qty} hộp.`
        );
      }

      // Always re-price & re-validate structure/capacity from authoritative DB rows
      let livePriced = null;
      try {
        livePriced = await validateAndPriceGiftBox(boxPayload, exec, { includeCost: false, boxQuantity: effectiveQty });
      } catch (boxErr) {
        warnings.push(
          `Hộp quà tự thiết kế "${cfg.box_name || cfg.box?.name || row.id}" không còn hợp lệ (${boxErr.message}) và đã được loại khỏi giỏ.`
        );
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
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

// UC10: Get live DB cart (FIX-03: throttled VNPay expiry sweep first)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    await runThrottledVnpaySweep();
    const payload = await buildLiveCartPayload(req.user.id);
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
});

// FIX-15: Guests keep their cart in the browser; this returns live prices, max quantities and stock conflicts for it
router.post('/preview', async (req, res, next) => {
  try {
    await runThrottledVnpaySweep();
    res.json({ success: true, data: await buildGuestCartPayload(req.body || {}) });
  } catch (err) {
    next(err);
  }
});

// UC10: Sync guest/frontend cart with authenticated user's DB cart (mode: 'merge' on login, 'replace' on local mutations)
router.post('/sync', requireAuth, async (req, res, next) => {
  try {
    await runThrottledVnpaySweep();
    const { items = [], combos = [], custom_boxes = [], mode = 'merge' } = req.body;

    // Ensure cart row exists outside the transaction so FOR UPDATE acquires X-lock directly without S->X upgrade deadlock
    await db.query('INSERT IGNORE INTO carts (user_id) VALUES (?)', [req.user.id]);

    const runSyncTx = () =>
      db.withTransaction(async (tx) => {
        // Lock parent carts row first to serialize per-user mutations and prevent MySQL InnoDB gap-lock deadlocks
        const cartId = await getOrCreateCartId(req.user.id, tx, { lockForUpdate: true });
        if (mode === 'replace') {
          await tx.query('DELETE FROM cart_items WHERE cart_id = ?', [cartId]);
        }

        for (const it of Array.isArray(items) ? items : []) {
          const pid = Number(it.product_id);
          const qty = Math.max(1, Math.trunc(Number(it.quantity || 1)));
          const [pRows] = await tx.query('SELECT id, stock FROM products WHERE id = ? AND is_active = 1', [pid]);
          if (!pRows.length || Number(pRows[0].stock) < 1) continue;
          const maxQty = Number(pRows[0].stock);
          const [existing] = await tx.query(
            "SELECT id, quantity FROM cart_items WHERE cart_id = ? AND item_kind = 'product' AND product_id = ?",
            [cartId, pid]
          );
          if (existing.length) {
            const nextQty = Math.min(mode === 'merge' ? Number(existing[0].quantity) + qty : qty, maxQty);
            await tx.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [nextQty, existing[0].id]);
          } else {
            await tx.query(
              "INSERT INTO cart_items (cart_id, item_kind, product_id, quantity) VALUES (?, 'product', ?, ?)",
              [cartId, pid, Math.min(qty, maxQty)]
            );
          }
        }

        for (const cb of Array.isArray(combos) ? combos : []) {
          const cid = Number(cb.combo_id);
          const qty = Math.max(1, Math.trunc(Number(cb.quantity || 1)));
          const msg = sanitizePlainText(String(cb.card_message || '').slice(0, 100));
          const [cRows] = await tx.query('SELECT id FROM combos WHERE id = ? AND is_active = 1', [cid]);
          if (!cRows.length) continue;
          // Insert requested qty; buildLiveCartPayload immediately validates component stock, clamps to max_qty, or removes with warning
          await tx.query(
            "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message) VALUES (?, 'combo', ?, ?, ?)",
            [cartId, cid, qty, msg]
          );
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
            if (!avail.available) continue;
            const effectiveQty = Math.min(qty, avail.max_qty);
            const priced = await validateAndPriceGiftBox(boxPayload, tx, { includeCost: false, boxQuantity: effectiveQty });
            await tx.query(
              "INSERT INTO cart_items (cart_id, item_kind, quantity, box_config_json) VALUES (?, 'custom_box', ?, ?)",
              [cartId, effectiveQty, JSON.stringify(priced)]
            );
          } catch (_) {
            // Skip invalid or out-of-stock custom box silently during sync
          }
        }

        return buildLiveCartPayload(req.user.id, tx);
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

    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
});

// UC10: Add item (single product, curated combo, or custom gift box)
router.post('/items', requireAuth, async (req, res, next) => {
  try {
    const cartId = await getOrCreateCartId(req.user.id);
    const kind = req.body.item_kind || 'product';
    const quantity = Number(req.body.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new AppError(400, 'Số lượng phải >= 1.');
    }

    if (kind === 'custom_box') {
      const priced = await validateAndPriceGiftBox(req.body.box_config || req.body, db, { includeCost: false, boxQuantity: quantity });
      const [resDb] = await db.query(
        `INSERT INTO cart_items (cart_id, item_kind, product_id, quantity, box_config_json)
         VALUES (?, 'custom_box', NULL, ?, ?)`,
        [cartId, quantity, JSON.stringify(priced)]
      );
      return res.status(201).json({ success: true, message: 'Đã thêm hộp quà cá nhân hóa vào giỏ hàng.', data: { id: resDb.insertId, box_config: priced } });
    }

    if (kind === 'combo') {
      const comboId = Number(req.body.combo_id);
      const rawCardMsg = String(req.body.card_message || '');
      if (rawCardMsg.length > 100) {
        throw new AppError(400, 'Lời chúc kèm combo không được vượt quá 100 ký tự.');
      }
      const cardMsg = sanitizePlainText(rawCardMsg);
      const [cRows] = await db.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [comboId]);
      if (!cRows.length) throw new AppError(404, 'Combo không tồn tại hoặc đã ngừng bán.');

      // FIX-04: Validate component-level stock before adding combo to cart
      const avail = await evaluateComboAvailability(comboId, db);
      if (!avail.available) {
        throw new AppError(409, `Combo "${cRows[0].name}" hiện không đủ tồn kho (${avail.reason}).`);
      }
      if (quantity > avail.max_qty) {
        throw new AppError(
          409,
          `Combo "${cRows[0].name}" chỉ còn tối đa ${avail.max_qty} bộ trong kho (giới hạn bởi "${avail.limiting_product_name}").`
        );
      }

      const [resDb] = await db.query(
        "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message) VALUES (?, 'combo', ?, ?, ?)",
        [cartId, comboId, quantity, cardMsg]
      );
      return res.status(201).json({
        success: true,
        message: 'Đã thêm combo vào giỏ hàng.',
        data: { id: resDb.insertId, max_qty: avail.max_qty, limiting_product_name: avail.limiting_product_name },
      });
    }

    const productId = Number(req.body.product_id);
    const [pRows] = await db.query('SELECT * FROM products WHERE id = ? AND is_active = 1', [productId]);
    if (!pRows.length) throw new AppError(404, 'Sản phẩm không tồn tại hoặc đã ngừng bán.');
    const product = pRows[0];

    const [existing] = await db.query(
      "SELECT * FROM cart_items WHERE cart_id = ? AND item_kind = 'product' AND product_id = ?",
      [cartId, productId]
    );
    const targetQty = existing.length ? Number(existing[0].quantity) + quantity : quantity;
    if (targetQty > Number(product.stock)) {
      throw new AppError(409, `Sản phẩm "${product.name}" chỉ còn ${product.stock} sản phẩm trong kho.`);
    }

    if (existing.length) {
      await db.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [targetQty, existing[0].id]);
      return res.json({ success: true, message: 'Đã cập nhật số lượng trong giỏ hàng.' });
    }
    const [resDb] = await db.query(
      "INSERT INTO cart_items (cart_id, item_kind, product_id, quantity) VALUES (?, 'product', ?, ?)",
      [cartId, productId, quantity]
    );
    res.status(201).json({ success: true, message: 'Đã thêm sản phẩm vào giỏ hàng.', data: { id: resDb.insertId } });
  } catch (err) {
    next(err);
  }
});

// UC10: Update quantity (FIX-04: validates product, combo, and custom_box live stock)
router.put('/items/:id', requireAuth, async (req, res, next) => {
  try {
    const cartId = await getOrCreateCartId(req.user.id);
    const itemId = parsePositiveInt(req.params.id, 'ID mục giỏ hàng');
    const quantity = Number(req.body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new AppError(400, 'Số lượng phải >= 1.');
    }

    const [rows] = await db.query('SELECT * FROM cart_items WHERE id = ? AND cart_id = ?', [itemId, cartId]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy sản phẩm trong giỏ.');

    if (rows[0].item_kind === 'product') {
      const [pRows] = await db.query('SELECT stock, name, is_active FROM products WHERE id = ?', [rows[0].product_id]);
      if (!pRows.length || !Number(pRows[0].is_active)) {
        throw new AppError(409, 'Sản phẩm này đã ngừng kinh doanh.');
      }
      if (quantity > Number(pRows[0].stock)) {
        throw new AppError(409, `Chỉ còn ${pRows[0].stock} sản phẩm "${pRows[0].name}" trong kho.`);
      }
    } else if (rows[0].item_kind === 'combo') {
      const [cRows] = await db.query('SELECT id, name, is_active FROM combos WHERE id = ?', [rows[0].combo_id]);
      if (!cRows.length || !Number(cRows[0].is_active)) {
        throw new AppError(409, 'Combo này đã ngừng kinh doanh.');
      }
      const avail = await evaluateComboAvailability(rows[0].combo_id, db);
      if (!avail.available) {
        throw new AppError(409, `Combo "${cRows[0].name}" hiện không đủ tồn kho (${avail.reason}).`);
      }
      if (quantity > avail.max_qty) {
        throw new AppError(
          409,
          `Combo "${cRows[0].name}" chỉ còn tối đa ${avail.max_qty} bộ trong kho (giới hạn bởi "${avail.limiting_product_name}").`
        );
      }
    } else if (rows[0].item_kind === 'custom_box' && rows[0].box_config_json) {
      const cfg = JSON.parse(rows[0].box_config_json);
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

    await db.query('UPDATE cart_items SET quantity = ? WHERE id = ?', [quantity, itemId]);
    res.json({ success: true, message: 'Đã cập nhật số lượng.' });
  } catch (err) {
    next(err);
  }
});

// FIX-13: Update combo card_message or custom_box configuration in place without deleting the cart item
router.put('/items/:id/config', requireAuth, async (req, res, next) => {
  try {
    const cartId = await getOrCreateCartId(req.user.id);
    const itemId = parsePositiveInt(req.params.id, 'ID mục giỏ hàng');

    const [rows] = await db.query('SELECT * FROM cart_items WHERE id = ? AND cart_id = ?', [itemId, cartId]);
    if (!rows.length) throw new AppError(404, 'Không tìm thấy mục này trong giỏ hàng.');
    const row = rows[0];

    if (row.item_kind === 'combo') {
      const rawMsg = String(req.body.card_message ?? '');
      if (rawMsg.length > 100) {
        throw new AppError(400, 'Lời chúc kèm combo không được vượt quá 100 ký tự.');
      }
      const cleanMsg = sanitizePlainText(rawMsg);
      await db.query('UPDATE cart_items SET card_message = ? WHERE id = ?', [cleanMsg, itemId]);
      const cart = await buildLiveCartPayload(req.user.id);
      return res.json({
        success: true,
        message: 'Đã cập nhật lời chúc cho combo.',
        data: cart,
      });
    }

    if (row.item_kind === 'custom_box') {
      let curCfg = {};
      try {
        curCfg = JSON.parse(row.box_config_json || '{}');
      } catch (_) {
        curCfg = {};
      }

      const incomingCfg = req.body.box_config || (req.body.box_product_id !== undefined ? req.body : null);
      const nextQty =
        req.body.quantity !== undefined ? Number(req.body.quantity) : Number(row.quantity || 1);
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
                : req.body.card_message !== undefined
                  ? req.body.card_message
                  : '',
            wrap_product_id: incomingCfg.wrap_product_id ?? (incomingCfg.wrap ? incomingCfg.wrap.id : null),
          }
        : {
            box_product_id: curCfg.box_product_id || curCfg.box?.id,
            items: (curCfg.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
            card_product_id: curCfg.card_product_id ?? (curCfg.card ? curCfg.card.id : null),
            card_message: req.body.card_message !== undefined ? req.body.card_message : curCfg.card_message || '',
            wrap_product_id: curCfg.wrap_product_id ?? (curCfg.wrap ? curCfg.wrap.id : null),
          };

      const priced = await validateAndPriceGiftBox(nextPayload, db, {
        includeCost: false,
        boxQuantity: nextQty,
      });

      await db.query('UPDATE cart_items SET box_config_json = ?, quantity = ? WHERE id = ?', [
        JSON.stringify(priced),
        nextQty,
        itemId,
      ]);

      const cart = await buildLiveCartPayload(req.user.id);
      return res.json({
        success: true,
        message: 'Đã cập nhật cấu hình hộp quà trong giỏ hàng.',
        data: cart,
      });
    }

    throw new AppError(400, 'Sản phẩm lẻ không hỗ trợ chỉnh sửa cấu hình hộp/lời chúc.');
  } catch (err) {
    next(err);
  }
});

// UC10: Delete cart item
router.delete('/items/:id', requireAuth, async (req, res, next) => {
  try {
    const cartId = await getOrCreateCartId(req.user.id);
    const itemId = parsePositiveInt(req.params.id, 'ID mục giỏ hàng');
    await db.query('DELETE FROM cart_items WHERE id = ? AND cart_id = ?', [itemId, cartId]);
    res.json({ success: true, message: 'Đã xóa khỏi giỏ hàng.' });
  } catch (err) {
    next(err);
  }
});

// Clear cart
router.delete('/', requireAuth, async (req, res, next) => {
  try {
    const cartId = await getOrCreateCartId(req.user.id);
    await db.query('DELETE FROM cart_items WHERE cart_id = ?', [cartId]);
    res.json({ success: true, message: 'Đã làm trống giỏ hàng.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.getOrCreateCartId = getOrCreateCartId;
module.exports.buildLiveCartPayload = buildLiveCartPayload;
module.exports.evaluateComboAvailability = evaluateComboAvailability;
module.exports.evaluateCustomBoxAvailability = evaluateCustomBoxAvailability;
