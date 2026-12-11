const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, validateSafeUrl } = require('../../utils/sanitize');

const router = express.Router();

const PUBLIC_PRODUCT_COLS = `
  id, sku, category_id, name, description, item_type,
  price, stock, dimensions, material, color, weight_g, box_suggestion,
  capacity_units, max_capacity,
  recipients, occasions, hobbies, image_url, is_active
`;

async function validateAndPriceGiftBox(payload, exec = db, { includeCost = false, boxQuantity = 1 } = {}) {
  const { box_product_id, items = [], card_product_id = null, card_message = '', wrap_product_id = null } = payload;
  const boxQty = Math.max(1, Math.trunc(Number(boxQuantity || payload.quantity || 1)));

  if (!box_product_id) {
    throw new AppError(400, 'Vui lòng chọn mẫu hộp quà.');
  }
  const rawMsg = String(card_message || '');
  if (rawMsg.length > 100) {
    throw new AppError(400, 'Lời chúc trên thiệp không được vượt quá 100 ký tự.');
  }
  const msg = sanitizePlainText(rawMsg);
  if (msg.length > 0 && !card_product_id) {
    throw new AppError(400, 'Thiệp chúc mừng có tính phí — vui lòng chọn một mẫu thiệp trước khi nhập lời chúc.');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(400, 'Hộp quà phải có ít nhất 1 món quà bên trong.');
  }

  const [boxRows] = await exec.query(
    "SELECT * FROM products WHERE id = ? AND item_type = 'box' AND is_active = 1",
    [Number(box_product_id)]
  );
  if (!boxRows.length) throw new AppError(404, 'Mẫu hộp quà không tồn tại hoặc đã ngừng bán.');
  const box = boxRows[0];
  if (Number(box.stock) < boxQty) {
    throw new AppError(409, `Mẫu hộp "${box.name}" chỉ còn ${box.stock} chiếc trong kho.`);
  }

  // Merge duplicate product_id rows so total requested stock per SKU is validated accurately
  const mergedItemsMap = new Map();
  for (const item of items) {
    const pid = Number(item.product_id);
    const qty = Number(item.quantity || 1);
    if (!Number.isInteger(pid) || pid < 1 || !Number.isInteger(qty) || qty < 1) {
      throw new AppError(400, 'Số lượng sản phẩm trong hộp không hợp lệ.');
    }
    mergedItemsMap.set(pid, (mergedItemsMap.get(pid) || 0) + qty);
  }

  let usedCapacity = 0;
  let itemsSubtotal = 0;
  const resolvedItems = [];

  for (const [pid, qty] of mergedItemsMap.entries()) {
    const [pRows] = await exec.query(
      "SELECT * FROM products WHERE id = ? AND item_type = 'gift' AND is_active = 1",
      [pid]
    );
    if (!pRows.length) throw new AppError(404, `Sản phẩm ID ${pid} không tồn tại hoặc đã ngừng bán.`);
    const prod = pRows[0];
    const totalNeeded = qty * boxQty;
    if (Number(prod.stock) < totalNeeded) {
      throw new AppError(409, `Sản phẩm "${prod.name}" chỉ còn ${prod.stock} sản phẩm trong kho.`);
    }
    usedCapacity += Number(prod.capacity_units) * qty;
    itemsSubtotal += Number(prod.price) * qty;
    resolvedItems.push({
      product_id: prod.id,
      sku: prod.sku,
      name: prod.name,
      price: Number(prod.price),
      image_url: prod.image_url || '',
      ...(includeCost ? { cost_price: Number(prod.cost_price || 0) } : {}),
      quantity: qty,
      capacity_units: Number(prod.capacity_units),
      stock: Number(prod.stock),
    });
  }

  if (usedCapacity > Number(box.max_capacity)) {
    throw new AppError(
      400,
      `Tổng sức chứa các món (${usedCapacity} đơn vị) vượt quá sức chứa tối đa của hộp "${box.name}" (${box.max_capacity} đơn vị).`
    );
  }

  let card = null;
  let cardFee = 0;
  if (card_product_id) {
    const [cRows] = await exec.query(
      "SELECT * FROM products WHERE id = ? AND item_type = 'card' AND is_active = 1",
      [Number(card_product_id)]
    );
    if (!cRows.length) throw new AppError(404, 'Mẫu thiệp không tồn tại.');
    if (Number(cRows[0].stock) < boxQty) {
      throw new AppError(409, `Mẫu thiệp "${cRows[0].name}" chỉ còn ${cRows[0].stock} chiếc trong kho.`);
    }
    card = cRows[0];
    cardFee = Number(card.price);
  }

  let wrap = null;
  let wrapFee = 0;
  if (wrap_product_id) {
    const [wRows] = await exec.query(
      "SELECT * FROM products WHERE id = ? AND item_type = 'wrap' AND is_active = 1",
      [Number(wrap_product_id)]
    );
    if (!wRows.length) throw new AppError(404, 'Kiểu gói quà không tồn tại.');
    if (Number(wRows[0].stock) < boxQty) {
      throw new AppError(409, `Kiểu gói "${wRows[0].name}" chỉ còn ${wRows[0].stock} chiếc trong kho.`);
    }
    wrap = wRows[0];
    wrapFee = Number(wrap.price);
  }

  const totalBoxPrice = Number(box.price) + itemsSubtotal + cardFee + wrapFee;

  return {
    box: {
      id: box.id,
      sku: box.sku,
      name: box.name,
      price: Number(box.price),
      max_capacity: Number(box.max_capacity),
      dimensions: box.dimensions || '',
      image_url: box.image_url || '',
      ...(includeCost ? { cost_price: Number(box.cost_price || 0) } : {}),
    },
    items: resolvedItems,
    card: card
      ? { id: card.id, name: card.name, fee: cardFee, image_url: card.image_url || '', ...(includeCost ? { cost_price: Number(card.cost_price || 0) } : {}) }
      : null,
    card_message: msg,
    wrap: wrap
      ? { id: wrap.id, name: wrap.name, fee: wrapFee, image_url: wrap.image_url || '', ...(includeCost ? { cost_price: Number(wrap.cost_price || 0) } : {}) }
      : null,
    used_capacity: usedCapacity,
    remaining_capacity: Number(box.max_capacity) - usedCapacity,
    items_subtotal: itemsSubtotal,
    card_fee: cardFee,
    wrap_fee: wrapFee,
    total_box_price: totalBoxPrice,
  };
}

// UC07 & UC08: Public builder options (AUD-04 Fixed: omits cost_price & source_ref)
router.get('/options', async (req, res, next) => {
  try {
    const [boxes] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'box' AND is_active = 1 ORDER BY max_capacity ASC`
    );
    const [cards] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'card' AND is_active = 1 ORDER BY price ASC`
    );
    const [wraps] = await db.query(
      `SELECT ${PUBLIC_PRODUCT_COLS} FROM products WHERE item_type = 'wrap' AND is_active = 1 ORDER BY price ASC`
    );
    const [gifts] = await db.query(
      `SELECT p.id, p.sku, p.category_id, p.name, p.description, p.item_type,
              p.price, p.stock, p.dimensions, p.material, p.color, p.weight_g, p.box_suggestion,
              p.capacity_units, p.max_capacity,
              p.recipients, p.occasions, p.hobbies, p.image_url, p.is_active,
              c.name AS category_name, c.slug AS category_slug
       FROM products p JOIN categories c ON p.category_id = c.id
       WHERE p.item_type = 'gift' AND p.is_active = 1 ORDER BY p.category_id, p.id`
    );
    const [combos] = await db.query('SELECT * FROM combos WHERE is_active = 1 ORDER BY id ASC');

    res.json({ success: true, data: { boxes, cards, wraps, gifts, combos } });
  } catch (err) {
    next(err);
  }
});

// UC07 & UC08: Validate capacity, stock, <=100 char message & calculate exact price (never leaks cost_price)
router.post('/preview', async (req, res, next) => {
  try {
    const result = await validateAndPriceGiftBox(req.body, db, { includeCost: false });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// Public active combos with items (AUD-07 Fixed: filters WHERE is_active = 1!)
router.get('/combos', async (req, res, next) => {
  try {
    const [combos] = await db.query('SELECT * FROM combos WHERE is_active = 1 ORDER BY id ASC');
    const [items] = await db.query(
      `SELECT ci.combo_id, ci.product_id, ci.quantity, p.name, p.price, p.stock, p.is_active, p.image_url, p.item_type
       FROM combo_items ci JOIN products p ON ci.product_id = p.id`
    );
    const byCombo = {};
    for (const it of items) {
      if (!byCombo[it.combo_id]) byCombo[it.combo_id] = [];
      byCombo[it.combo_id].push(it);
    }
    res.json({
      success: true,
      data: combos.map((c) => ({ ...c, items: byCombo[c.id] || [] })),
    });
  } catch (err) {
    next(err);
  }
});

// UC16: Admin list ALL combos (including inactive)
router.get('/admin/combos', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [combos] = await db.query('SELECT * FROM combos ORDER BY id DESC');
    const [items] = await db.query(
      `SELECT ci.combo_id, ci.product_id, ci.quantity, p.name, p.price, p.stock, p.is_active, p.image_url, p.item_type
       FROM combo_items ci JOIN products p ON ci.product_id = p.id`
    );
    const byCombo = {};
    for (const it of items) {
      if (!byCombo[it.combo_id]) byCombo[it.combo_id] = [];
      byCombo[it.combo_id].push(it);
    }
    res.json({
      success: true,
      data: combos.map((c) => ({ ...c, items: byCombo[c.id] || [] })),
    });
  } catch (err) {
    next(err);
  }
});

// UC16: Admin create combo
router.post('/admin/combos', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const {
      code,
      name,
      description = '',
      price,
      recipients = '',
      occasions = '',
      hobbies = '',
      image_url = '/images/boxes/box-m-pink.svg',
      items = [],
    } = req.body;
    if (!code || !name || price === undefined || !Number.isFinite(Number(price)) || Number(price) < 0 || !Array.isArray(items) || !items.length) {
      throw new AppError(400, 'Vui lòng nhập mã, tên, giá combo >= 0 và ít nhất 1 sản phẩm thành phần.');
    }
    const safeImageUrl = validateSafeUrl(image_url, 'Ảnh combo');
    const created = await db.withTransaction(async (tx) => {
      const [resDb] = await tx.query(
        'INSERT INTO combos (code, name, description, price, recipients, occasions, hobbies, image_url, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
        [String(code).trim().toUpperCase(), String(name).trim(), description, Number(price), recipients, occasions, hobbies, safeImageUrl]
      );
      for (const it of items) {
        const qty = Number(it.quantity || 1);
        if (!Number.isInteger(qty) || qty < 1) throw new AppError(400, 'Số lượng thành phần combo không hợp lệ.');
        await tx.query(
          'INSERT INTO combo_items (combo_id, product_id, quantity) VALUES (?, ?, ?)',
          [resDb.insertId, Number(it.product_id), qty]
        );
      }
      return { id: resDb.insertId, code: String(code).trim().toUpperCase(), name: String(name).trim(), price: Number(price) };
    });
    res.status(201).json({ success: true, message: 'Tạo combo thành công.', data: created });
  } catch (err) {
    next(err);
  }
});

// UC16: Admin update / toggle active combo
router.patch('/admin/combos/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID combo');
    const [existing] = await db.query('SELECT * FROM combos WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Không tìm thấy combo quà tặng.');
    const cur = existing[0];
    const nextPrice = req.body.price !== undefined ? Number(req.body.price) : Number(cur.price);
    if (!Number.isFinite(nextPrice) || nextPrice < 0) throw new AppError(400, 'Giá combo không được âm.');

    await db.query(
      'UPDATE combos SET name = ?, description = ?, price = ?, occasions = ?, recipients = ?, is_active = ? WHERE id = ?',
      [
        req.body.name ?? cur.name,
        req.body.description ?? cur.description,
        nextPrice,
        req.body.occasions ?? cur.occasions,
        req.body.recipients ?? cur.recipients,
        req.body.is_active !== undefined ? Number(req.body.is_active) : Number(cur.is_active),
        id,
      ]
    );
    const [updated] = await db.query('SELECT * FROM combos WHERE id = ?', [id]);
    res.json({ success: true, message: 'Cập nhật combo thành công.', data: updated[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.validateAndPriceGiftBox = validateAndPriceGiftBox;
