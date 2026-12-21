const express = require('express');
const db = require('../../config/db');
const { requireAuth } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');
const { validateAndPriceGiftBox } = require('../giftbox/giftbox.routes');

const router = express.Router();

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

// Build authoritative cart response directly from live DB prices & stock (AUD-08)
async function buildLiveCartPayload(userId, exec = db) {
  const cartId = await getOrCreateCartId(userId, exec);
  const [rows] = await exec.query(
    `SELECT ci.*,
            p.name AS product_name, p.price AS product_price, p.stock AS product_stock, p.image_url AS product_image, p.is_active AS product_active,
            cb.code AS combo_code, cb.name AS combo_name, cb.price AS combo_price, cb.image_url AS combo_image, cb.is_active AS combo_active
     FROM cart_items ci
     LEFT JOIN products p ON ci.product_id = p.id
     LEFT JOIN combos cb ON ci.combo_id = cb.id
     WHERE ci.cart_id = ?
     ORDER BY ci.id ASC`,
    [cartId]
  );

  const items = [];
  const combos = [];
  const custom_boxes = [];
  const warnings = [];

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
        image_url: row.product_image,
        quantity: qty,
        line_total: Number(row.product_price) * qty,
      });
    } else if (row.item_kind === 'combo') {
      if (!row.combo_id || !Number(row.combo_active)) {
        warnings.push(`Combo "${row.combo_name || row.combo_id}" đã ngừng kinh doanh.`);
        await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
        continue;
      }
      const [cItems] = await exec.query(
        'SELECT p.name, ci.quantity FROM combo_items ci JOIN products p ON ci.product_id = p.id WHERE ci.combo_id = ?',
        [row.combo_id]
      );
      combos.push({
        uid: `db-combo-${row.id}`,
        cart_item_id: row.id,
        combo_id: row.combo_id,
        code: row.combo_code,
        name: row.combo_name,
        price: Number(row.combo_price),
        image_url: row.combo_image,
        items_summary: cItems.map((x) => x.name).join(', '),
        card_message: row.card_message || '',
        quantity: Number(row.quantity || 1),
        line_total: Number(row.combo_price) * Number(row.quantity || 1),
      });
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

      // Always re-price & re-validate stock from authoritative DB rows (never trust stale cached JSON prices)
      let livePriced = null;
      let effectiveQty = requestedQty;
      try {
        livePriced = await validateAndPriceGiftBox(boxPayload, exec, { includeCost: false, boxQuantity: effectiveQty });
      } catch (boxErr) {
        if (effectiveQty > 1) {
          try {
            livePriced = await validateAndPriceGiftBox(boxPayload, exec, { includeCost: false, boxQuantity: 1 });
            effectiveQty = 1;
            await exec.query('UPDATE cart_items SET quantity = 1 WHERE id = ?', [row.id]);
            warnings.push(`Số lượng hộp quà "${livePriced.box.name}" đã được điều chỉnh về 1 do tồn kho thành phần thay đổi.`);
          } catch (innerErr) {
            warnings.push(`Hộp quà tự thiết kế "${cfg.box_name || cfg.box?.name || row.id}" không còn đủ hàng (${innerErr.message}) và đã được loại khỏi giỏ.`);
            await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
            continue;
          }
        } else {
          warnings.push(`Hộp quà tự thiết kế "${cfg.box_name || cfg.box?.name || row.id}" không còn đủ hàng (${boxErr.message}) và đã được loại khỏi giỏ.`);
          await exec.query('DELETE FROM cart_items WHERE id = ?', [row.id]);
          continue;
        }
      }

      custom_boxes.push({
        id: `db-box-${row.id}`,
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
        quantity: effectiveQty,
        line_total: Number(livePriced.total_box_price || 0) * effectiveQty,
      });
    }
  }

  const subtotal =
    items.reduce((s, i) => s + i.line_total, 0) +
    combos.reduce((s, c) => s + c.line_total, 0) +
    custom_boxes.reduce((s, b) => s + b.line_total, 0);

  return { cart_id: cartId, items, combos, custom_boxes, subtotal, warnings };
}

// UC10: Get live DB cart
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const payload = await buildLiveCartPayload(req.user.id);
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
});

// UC10: Sync guest/frontend cart with authenticated user's DB cart (mode: 'merge' on login, 'replace' on local mutations)
router.post('/sync', requireAuth, async (req, res, next) => {
  try {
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
        const msg = String(cb.card_message || '').slice(0, 100);
        const [cRows] = await tx.query('SELECT id FROM combos WHERE id = ? AND is_active = 1', [cid]);
        if (!cRows.length) continue;
        await tx.query(
          "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message) VALUES (?, 'combo', ?, ?, ?)",
          [cartId, cid, qty, msg]
        );
      }

      for (const bx of Array.isArray(custom_boxes) ? custom_boxes : []) {
        const qty = Math.max(1, Math.trunc(Number(bx.quantity || 1)));
        try {
          const priced = await validateAndPriceGiftBox(
            {
              box_product_id: bx.box_product_id || bx.box?.id,
              items: (bx.items || []).map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
              card_product_id: bx.card_product_id ?? (bx.card ? bx.card.id : null),
              card_message: bx.card_message || '',
              wrap_product_id: bx.wrap_product_id ?? (bx.wrap ? bx.wrap.id : null),
            },
            tx,
            { includeCost: false, boxQuantity: qty }
          );
          await tx.query(
            "INSERT INTO cart_items (cart_id, item_kind, quantity, box_config_json) VALUES (?, 'custom_box', ?, ?)",
            [cartId, qty, JSON.stringify(priced)]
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
      const cardMsg = String(req.body.card_message || '').slice(0, 100);
      const [cRows] = await db.query('SELECT * FROM combos WHERE id = ? AND is_active = 1', [comboId]);
      if (!cRows.length) throw new AppError(404, 'Combo không tồn tại hoặc đã ngừng bán.');
      const [resDb] = await db.query(
        "INSERT INTO cart_items (cart_id, item_kind, combo_id, quantity, card_message) VALUES (?, 'combo', ?, ?, ?)",
        [cartId, comboId, quantity, cardMsg]
      );
      return res.status(201).json({ success: true, message: 'Đã thêm combo vào giỏ hàng.', data: { id: resDb.insertId } });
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

// UC10: Update quantity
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
      const [pRows] = await db.query('SELECT stock, name FROM products WHERE id = ?', [rows[0].product_id]);
      if (quantity > Number(pRows[0].stock)) {
        throw new AppError(409, `Chỉ còn ${pRows[0].stock} sản phẩm "${pRows[0].name}" trong kho.`);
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
