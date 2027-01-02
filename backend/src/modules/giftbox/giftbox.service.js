const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, validateSafeUrl } = require('../../utils/sanitize');
const { logAdminAudit } = require('../../utils/auditLog');
const giftboxRepo = require('./giftbox.repository');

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

  const box = await giftboxRepo.findActiveProductByIdAndType(box_product_id, 'box', exec);
  if (!box) throw new AppError(404, 'Mẫu hộp quà không tồn tại hoặc đã ngừng bán.');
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
    const prod = await giftboxRepo.findActiveProductByIdAndType(pid, 'gift', exec);
    if (!prod) throw new AppError(404, `Sản phẩm ID ${pid} không tồn tại hoặc đã ngừng bán.`);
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
    const foundCard = await giftboxRepo.findActiveProductByIdAndType(card_product_id, 'card', exec);
    if (!foundCard) throw new AppError(404, 'Mẫu thiệp không tồn tại.');
    if (Number(foundCard.stock) < boxQty) {
      throw new AppError(409, `Mẫu thiệp "${foundCard.name}" chỉ còn ${foundCard.stock} chiếc trong kho.`);
    }
    card = foundCard;
    cardFee = Number(card.price);
  }

  let wrap = null;
  let wrapFee = 0;
  if (wrap_product_id) {
    const foundWrap = await giftboxRepo.findActiveProductByIdAndType(wrap_product_id, 'wrap', exec);
    if (!foundWrap) throw new AppError(404, 'Kiểu gói quà không tồn tại.');
    if (Number(foundWrap.stock) < boxQty) {
      throw new AppError(409, `Kiểu gói "${foundWrap.name}" chỉ còn ${foundWrap.stock} chiếc trong kho.`);
    }
    wrap = foundWrap;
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
      ? {
          id: card.id,
          name: card.name,
          fee: cardFee,
          image_url: card.image_url || '',
          ...(includeCost ? { cost_price: Number(card.cost_price || 0) } : {}),
        }
      : null,
    card_message: msg,
    wrap: wrap
      ? {
          id: wrap.id,
          name: wrap.name,
          fee: wrapFee,
          image_url: wrap.image_url || '',
          ...(includeCost ? { cost_price: Number(wrap.cost_price || 0) } : {}),
        }
      : null,
    used_capacity: usedCapacity,
    remaining_capacity: Number(box.max_capacity) - usedCapacity,
    items_subtotal: itemsSubtotal,
    card_fee: cardFee,
    wrap_fee: wrapFee,
    total_box_price: totalBoxPrice,
  };
}

/** FIX-47: the free card for a combo message. The combo's own model first, otherwise the cheapest one in stock. */
async function resolveComboCard(exec, combo, quantity) {
  const card = await giftboxRepo.findComboFreeCard(combo.card_product_id, quantity, exec);
  if (!card) {
    throw new AppError(409, `Thiệp tặng kèm tạm hết hàng. Vui lòng xóa lời chúc của "${combo.name}" hoặc liên hệ cửa hàng.`);
  }
  return card;
}

async function parseComboCard(value, exec = db) {
  if (!value) return null;
  const id = parsePositiveInt(value, 'Mẫu thiệp tặng kèm');
  const found = await giftboxRepo.findCardProductById(id, exec);
  if (!found) throw new AppError(404, 'Mẫu thiệp tặng kèm không tồn tại.');
  return id;
}

function enrichCombo(combo, comboItems, { includeCost = false } = {}) {
  const items = comboItems || [];
  const comboPrice = Number(combo.price || 0);
  const retailTotal = items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1), 0);
  const savingsAmount = Math.max(0, retailTotal - comboPrice);
  const savingsPercent =
    retailTotal > comboPrice && retailTotal > 0 ? Math.round((savingsAmount / retailTotal) * 100) : 0;

  let maxAvailableQty = 0;
  if (items.length > 0 && items.every((it) => Number(it.is_active) === 1 && Number(it.quantity) > 0)) {
    maxAvailableQty = Math.min(
      ...items.map((it) => Math.floor(Math.max(0, Number(it.stock || 0)) / Number(it.quantity || 1)))
    );
  }

  const enriched = {
    ...combo,
    price: comboPrice,
    items,
    retail_total: retailTotal,
    savings_amount: savingsAmount,
    savings_percent: savingsPercent,
    max_available_qty: maxAvailableQty,
  };

  if (includeCost) {
    const costTotal = items.reduce((sum, it) => sum + Number(it.cost_price || 0) * Number(it.quantity || 1), 0);
    enriched.cost_total = costTotal;
    enriched.is_below_cost = comboPrice < costTotal;
  }

  return enriched;
}

async function normalizeAndValidateComboItems(items, exec = db) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(400, 'Combo phải có ít nhất 1 sản phẩm thành phần.');
  }
  const merged = new Map();
  for (const it of items) {
    const pid = parsePositiveInt(it && it.product_id, 'ID sản phẩm thành phần combo');
    const qty = Number(it.quantity ?? 1);
    if (!Number.isInteger(qty) || qty < 1) {
      throw new AppError(400, 'Số lượng thành phần combo không hợp lệ.');
    }
    merged.set(pid, (merged.get(pid) || 0) + qty);
  }

  const productIds = Array.from(merged.keys());
  const existingProds = await giftboxRepo.findExistingProductIds(productIds, exec);
  if (existingProds.length !== productIds.length) {
    const foundSet = new Set(existingProds.map((r) => Number(r.id)));
    const missing = productIds.find((pid) => !foundSet.has(pid));
    throw new AppError(404, `Sản phẩm thành phần ID ${missing} không tồn tại.`);
  }

  return Array.from(merged.entries()).map(([product_id, quantity]) => ({ product_id, quantity }));
}

async function getBuilderOptions() {
  const boxes = await giftboxRepo.listPublicBoxes();
  const cards = await giftboxRepo.listPublicCards();
  const wraps = await giftboxRepo.listPublicWraps();
  const gifts = await giftboxRepo.listPublicGiftsWithCategory();
  const combos = await giftboxRepo.listActiveCombos();
  return { boxes, cards, wraps, gifts, combos };
}

async function previewGiftBox(body) {
  return validateAndPriceGiftBox(body, db, { includeCost: false });
}

async function listPublicCombos() {
  const combos = await giftboxRepo.listActiveCombos();
  const items = await giftboxRepo.listAllComboItemsPublic();
  const byCombo = {};
  for (const it of items) {
    if (!byCombo[it.combo_id]) byCombo[it.combo_id] = [];
    byCombo[it.combo_id].push(it);
  }
  return combos.map((c) => enrichCombo(c, byCombo[c.id] || [], { includeCost: false }));
}

async function getPublicComboDetail(rawId) {
  const id = parsePositiveInt(rawId, 'ID combo');
  const combo = await giftboxRepo.findActiveComboById(id);
  if (!combo) throw new AppError(404, 'Không tìm thấy combo hoặc combo đã ngừng bán.');
  const items = await giftboxRepo.listComboItemsDetailed(id);
  const reviews = await giftboxRepo.listVisibleComboReviews(id);
  const avg = reviews.length ? reviews.reduce((s, r) => s + Number(r.rating), 0) / reviews.length : 0;
  return {
    ...enrichCombo(combo, items),
    reviews,
    review_count: reviews.length,
    avg_rating: Math.round(avg * 10) / 10,
  };
}

async function listAdminCombos() {
  const combos = await giftboxRepo.listAllCombosDesc();
  const items = await giftboxRepo.listAllComboItemsAdmin();
  const byCombo = {};
  for (const it of items) {
    if (!byCombo[it.combo_id]) byCombo[it.combo_id] = [];
    byCombo[it.combo_id].push(it);
  }
  return combos.map((c) => enrichCombo(c, byCombo[c.id] || [], { includeCost: true }));
}

async function createAdminCombo(actor, body) {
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
  } = body;
  if (
    !code ||
    !name ||
    price === undefined ||
    !Number.isFinite(Number(price)) ||
    Number(price) < 0 ||
    !Array.isArray(items) ||
    !items.length
  ) {
    throw new AppError(400, 'Vui lòng nhập mã, tên, giá combo >= 0 và ít nhất 1 sản phẩm thành phần.');
  }
  const safeImageUrl = validateSafeUrl(image_url, 'Ảnh combo');
  const created = await db.withTransaction(async (tx) => {
    const normalizedItems = await normalizeAndValidateComboItems(items, tx);
    const cardProductId = await parseComboCard(body.card_product_id, tx);
    const comboId = await giftboxRepo.insertCombo(
      {
        code: String(code).trim().toUpperCase(),
        name: String(name).trim(),
        description,
        price: Number(price),
        recipients,
        occasions,
        hobbies,
        imageUrl: safeImageUrl,
        cardProductId,
      },
      tx
    );
    for (const it of normalizedItems) {
      await giftboxRepo.insertComboItem(comboId, it.product_id, it.quantity, tx);
    }
    const comboRow = await giftboxRepo.findComboById(comboId, tx);
    const itemRows = await giftboxRepo.listComboItemsAdminByComboId(comboId, tx);
    return enrichCombo(comboRow, itemRows, { includeCost: true });
  });

  await logAdminAudit({
    actor,
    action: 'COMBO_CREATE',
    entityType: 'combo',
    entityId: created.id,
    summary: `Tạo combo ${created.name} (giá ${Number(created.price).toLocaleString('vi-VN')}đ)`,
    after: { name: created.name, price: Number(created.price), is_active: Number(created.is_active) },
  });
  return created;
}

async function updateAdminCombo(actor, rawId, body) {
  const id = parsePositiveInt(rawId, 'ID combo');
  const cur = await giftboxRepo.findComboById(id);
  if (!cur) throw new AppError(404, 'Không tìm thấy combo quà tặng.');

  const nextPrice = body.price !== undefined ? Number(body.price) : Number(cur.price);
  if (!Number.isFinite(nextPrice) || nextPrice < 0) throw new AppError(400, 'Giá combo không được âm.');
  const nextImageUrl = body.image_url !== undefined ? validateSafeUrl(body.image_url, 'Ảnh combo') : cur.image_url;

  const updated = await db.withTransaction(async (tx) => {
    let normalizedItems = null;
    if (body.items !== undefined) {
      normalizedItems = await normalizeAndValidateComboItems(body.items, tx);
    }

    const cardProductId =
      body.card_product_id !== undefined ? await parseComboCard(body.card_product_id, tx) : cur.card_product_id;

    await giftboxRepo.updateCombo(
      id,
      {
        name: body.name ?? cur.name,
        description: body.description ?? cur.description,
        price: nextPrice,
        occasions: body.occasions ?? cur.occasions,
        recipients: body.recipients ?? cur.recipients,
        hobbies: body.hobbies ?? cur.hobbies ?? '',
        imageUrl: nextImageUrl,
        cardProductId,
        isActive: body.is_active !== undefined ? Number(body.is_active) : Number(cur.is_active),
      },
      tx
    );

    if (normalizedItems !== null) {
      await giftboxRepo.deleteComboItemsByComboId(id, tx);
      for (const it of normalizedItems) {
        await giftboxRepo.insertComboItem(id, it.product_id, it.quantity, tx);
      }
    }

    const comboRow = await giftboxRepo.findComboById(id, tx);
    const itemRows = await giftboxRepo.listComboItemsAdminByComboId(id, tx);
    return enrichCombo(comboRow, itemRows, { includeCost: true });
  });

  const priceNote =
    Number(cur.price) !== nextPrice
      ? ` (giá ${Number(cur.price).toLocaleString('vi-VN')}đ → ${nextPrice.toLocaleString('vi-VN')}đ)`
      : '';
  await logAdminAudit({
    actor,
    action: 'COMBO_UPDATE',
    entityType: 'combo',
    entityId: id,
    summary: `Cập nhật combo ${updated.name}${priceNote}`,
    before: { name: cur.name, price: Number(cur.price), is_active: Number(cur.is_active) },
    after: {
      name: updated.name,
      price: nextPrice,
      is_active: Number(updated.is_active),
      ...(body.items !== undefined ? { items_changed: true } : {}),
    },
  });
  return updated;
}

module.exports = {
  validateAndPriceGiftBox,
  resolveComboCard,
  getBuilderOptions,
  previewGiftBox,
  listPublicCombos,
  getPublicComboDetail,
  listAdminCombos,
  createAdminCombo,
  updateAdminCombo,
};
