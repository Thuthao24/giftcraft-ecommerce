const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const {
  parsePositiveInt,
  parseOptionalFiniteNumber,
  validateSafeUrl,
  escapeCsvCell,
  vnDayToSqlUtc,
} = require('../../utils/sanitize');
const logger = require('../../utils/logger');
const { sendBackInStockEmail } = require('../../utils/mailer');
const { logAdminAudit } = require('../../utils/auditLog');
const catalogRepo = require('./catalog.repository');

const VALID_ITEM_TYPES = new Set(['gift', 'box', 'card', 'wrap']);
const PACKAGING_ITEM_TYPES = new Set(['box', 'card', 'wrap']);

// Best-effort: call without awaiting after stock goes 0 -> positive. Unsent alerts stay pending for the next restock.
async function notifyBackInStock(productId) {
  try {
    const product = await catalogRepo.findProductForStockAlert(productId);
    if (!product || !Number(product.is_active) || Number(product.stock) < 1) return;
    const alerts = await catalogRepo.findPendingStockAlerts(productId, 200);
    for (const alert of alerts) {
      const sent = await sendBackInStockEmail({ to: alert.email, product });
      if (sent.delivered || sent.mode === 'test_outbox') {
        await catalogRepo.markStockAlertNotified(alert.id);
      }
    }
  } catch (err) {
    logger.warn('Không gửi được thông báo có hàng lại.', { productId, error: err.message });
  }
}

function parseLowStockThreshold(value, fallbackValue) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallbackValue;
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0 || num > 100000) {
    throw new AppError(400, 'Ngưỡng cảnh báo tồn kho thấp (low_stock_threshold) phải là số nguyên >= 0.');
  }
  return num;
}

function normalizeGalleryImagesJson(input) {
  if (input === null || input === '') return null;
  let arr = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    try {
      arr = JSON.parse(trimmed);
    } catch (_) {
      throw new AppError(400, 'gallery_images_json phải là mảng JSON các đường dẫn ảnh hợp lệ.');
    }
  }
  if (!Array.isArray(arr)) {
    throw new AppError(400, 'gallery_images_json phải là danh sách (mảng) đường dẫn ảnh.');
  }
  const cleaned = [];
  for (const url of arr.slice(0, 12)) {
    const safe = validateSafeUrl(url, 'Ảnh thư viện sản phẩm');
    if (safe) cleaned.push(safe);
  }
  return cleaned.length ? JSON.stringify(cleaned) : null;
}

function parseInventoryLogFilter(query = {}) {
  let productId = null;
  if (query.product_id !== undefined && String(query.product_id).trim() !== '') {
    productId = parsePositiveInt(query.product_id, 'ID sản phẩm');
  }

  const direction = String(query.direction || '').trim().toLowerCase();
  if (direction !== '' && direction !== 'in' && direction !== 'out') {
    throw new AppError(400, 'Bộ lọc direction chỉ nhận in hoặc out.');
  }

  const fromUtc = vnDayToSqlUtc(query.from);
  const toUtc = vnDayToSqlUtc(query.to, true);

  return { productId, direction, fromUtc, toUtc };
}

async function listCategories() {
  return catalogRepo.listCategoriesWithActiveCount();
}

async function listPublicProducts(query = {}) {
  const {
    q,
    category,
    item_type,
    min_price,
    max_price,
    occasion,
    recipient,
    hobby,
    sort = 'newest',
    page = 1,
    limit = 24,
  } = query;

  const hasIdsFilter = query.ids !== undefined;
  const ids = hasIdsFilter
    ? String(query.ids)
        .split(',')
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 100)
    : [];

  const minPrice = parseOptionalFiniteNumber(min_price, { min: 0, fieldLabel: 'Giá tối thiểu' });
  const maxPrice = parseOptionalFiniteNumber(max_price, { min: 0, fieldLabel: 'Giá tối đa' });

  const lim = Math.min(Math.max(Math.trunc(Number(limit) || 24), 1), 100);
  const pg = Math.max(Math.trunc(Number(page) || 1), 1);
  const offset = (pg - 1) * lim;

  const { total, rows } = await catalogRepo.queryPublicProducts(
    {
      hasIdsFilter,
      ids,
      q: q ? String(q).trim().toLowerCase() : '',
      category: category ? String(category) : '',
      itemType: item_type ? String(item_type) : '',
      minPrice,
      maxPrice,
      occasion: occasion ? String(occasion).toLowerCase() : '',
      recipient: recipient ? String(recipient).toLowerCase() : '',
      hobby: hobby ? String(hobby).toLowerCase() : '',
    },
    { sort, limit: lim, offset }
  );

  return {
    data: rows,
    pagination: {
      total,
      page: pg,
      limit: lim,
      total_pages: Math.ceil(total / lim),
    },
  };
}

async function getPublicProductDetail(rawId) {
  const id = parsePositiveInt(rawId, 'ID sản phẩm');
  const product = await catalogRepo.findPublicProductById(id);
  if (!product) {
    throw new AppError(404, 'Không tìm thấy sản phẩm hoặc sản phẩm đã ngừng kinh doanh.');
  }
  const reviews = await catalogRepo.listVisibleProductReviews(id);
  const related = await catalogRepo.listRelatedActiveProducts(product.category_id, product.item_type, id);
  const paired = await catalogRepo.listFrequentlyPairedProducts(id);
  return { ...product, reviews, related_products: related, frequently_paired: paired };
}

async function listTestimonials() {
  const rows = await catalogRepo.listLatestTestimonials();
  return rows.map(({ full_name, ...r }) => {
    const parts = String(full_name || 'Khách hàng').trim().split(/\s+/);
    return { ...r, customer_name: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] };
  });
}

async function subscribeStockAlert(rawId, rawEmail) {
  const id = parsePositiveInt(rawId, 'ID sản phẩm');
  const email = String(rawEmail || '').trim().toLowerCase();
  if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new AppError(400, 'Địa chỉ email không hợp lệ.');
  }
  const product = await catalogRepo.findActiveProductStock(id);
  if (!product) throw new AppError(404, 'Không tìm thấy sản phẩm.');
  if (Number(product.stock) > 0) throw new AppError(400, 'Sản phẩm này đang còn hàng, bạn có thể đặt mua ngay.');
  await catalogRepo.upsertStockAlert(id, email);
}

async function listAdminProducts(user, query = {}) {
  const { q, item_type, category, page = 1, limit = 100 } = query;
  const lim = Math.min(Math.max(Math.trunc(Number(limit) || 100), 1), 200);
  const pg = Math.max(Math.trunc(Number(page) || 1), 1);
  const offset = (pg - 1) * lim;

  const { total, rows } = await catalogRepo.queryAdminProducts(
    {
      q: q ? String(q).trim().toLowerCase() : '',
      itemType: item_type ? String(item_type) : '',
      category: category ? String(category) : '',
    },
    { limit: lim, offset }
  );

  return {
    data: user.role === 'admin' ? rows : rows.map(({ cost_price, source_ref, ...safe }) => safe),
    pagination: { total, page: pg, limit: lim, total_pages: Math.ceil(total / lim) },
  };
}

async function listInventoryLogs(query = {}) {
  const filters = parseInventoryLogFilter(query);
  const lim = Math.min(Math.max(Math.trunc(Number(query.limit) || 50), 1), 200);
  const pg = Math.max(Math.trunc(Number(query.page) || 1), 1);
  const offset = (pg - 1) * lim;

  const { total, rows } = await catalogRepo.queryInventoryLogs(filters, { limit: lim, offset });
  return {
    data: rows,
    pagination: {
      total,
      page: pg,
      limit: lim,
      total_pages: Math.ceil(total / lim),
    },
  };
}

async function exportInventoryLogsCsv(query = {}) {
  const filters = parseInventoryLogFilter(query);
  const rows = await catalogRepo.listInventoryLogsForExport(filters);
  const header = 'LogID,CreatedAt,SKU,ProductName,Direction,ChangeQty,Reason,RefOrderCode,ActorName';
  const lines = rows.map((r) =>
    [
      r.id,
      r.created_at || '',
      r.sku || '',
      r.product_name || '',
      Number(r.change_qty) >= 0 ? 'IN' : 'OUT',
      r.change_qty,
      r.reason || '',
      r.ref_order_code || '',
      r.actor_name || 'Hệ thống',
    ]
      .map((v) => escapeCsvCell(v))
      .join(',')
  );
  return '\uFEFF' + [header, ...lines].join('\n');
}

async function createAdminCategory(body) {
  const name = String(body.name || '').trim();
  const slug = String(body.slug || '').trim().toLowerCase();
  const description = String(body.description || '').trim();
  if (!name || !slug) throw new AppError(400, 'Tên và slug danh mục là bắt buộc.');
  const id = await catalogRepo.insertCategory({ slug, name, description });
  return { id, slug, name, description };
}

async function createAdminProduct(actor, body) {
  const {
    sku,
    category_id,
    name,
    description = '',
    item_type = 'gift',
    cost_price = 0,
    price,
    stock = 0,
    low_stock_threshold,
    dimensions = '',
    material = '',
    color = '',
    weight_g = 0,
    box_suggestion = '',
    capacity_units = 1,
    max_capacity = 0,
    recipients = '',
    occasions = '',
    hobbies = '',
    image_url = '',
    gallery_images_json,
  } = body;

  if (
    !sku ||
    !category_id ||
    !name ||
    price === undefined ||
    !Number.isFinite(Number(price)) ||
    Number(price) < 0 ||
    !Number.isFinite(Number(stock)) ||
    Number(stock) < 0
  ) {
    throw new AppError(400, 'Thông tin sản phẩm (SKU, danh mục, tên, giá >= 0, tồn kho >= 0) không hợp lệ.');
  }
  const categoryIdNum = parsePositiveInt(category_id, 'Danh mục sản phẩm');
  if (!VALID_ITEM_TYPES.has(String(item_type))) {
    throw new AppError(400, 'Loại sản phẩm (item_type) chỉ nhận: gift, box, card, wrap.');
  }
  if (
    !Number.isFinite(Number(cost_price)) ||
    Number(cost_price) < 0 ||
    !Number.isFinite(Number(capacity_units)) ||
    Number(capacity_units) < 0 ||
    !Number.isFinite(Number(max_capacity)) ||
    Number(max_capacity) < 0 ||
    !Number.isFinite(Number(weight_g)) ||
    Number(weight_g) < 0
  ) {
    throw new AppError(400, 'Giá vốn, trọng lượng, đơn vị sức chứa và sức chứa tối đa không được âm.');
  }
  const defaultThreshold = PACKAGING_ITEM_TYPES.has(String(item_type)) ? 15 : 5;
  const lowStockThresholdNum = parseLowStockThreshold(low_stock_threshold, defaultThreshold);
  const safeImageUrl = validateSafeUrl(image_url, 'Ảnh sản phẩm');
  const safeGalleryJson = gallery_images_json !== undefined ? normalizeGalleryImagesJson(gallery_images_json) : null;

  const insertId = await catalogRepo.insertProduct({
    sku: String(sku).trim(),
    category_id: categoryIdNum,
    name: String(name).trim(),
    description,
    item_type,
    cost_price: Number(cost_price),
    price: Number(price),
    stock: Number(stock),
    low_stock_threshold: lowStockThresholdNum,
    dimensions,
    material,
    color,
    weight_g: Number(weight_g || 0),
    box_suggestion,
    capacity_units: Number(capacity_units),
    max_capacity: Number(max_capacity),
    recipients,
    occasions,
    hobbies,
    image_url: safeImageUrl,
    gallery_images_json: safeGalleryJson,
  });

  const created = await catalogRepo.findProductById(insertId);
  await logAdminAudit({
    actor,
    action: 'PRODUCT_CREATE',
    entityType: 'product',
    entityId: created.id,
    summary: `Thêm sản phẩm ${created.sku} — ${created.name} (giá ${Number(created.price).toLocaleString('vi-VN')}đ)`,
    after: {
      sku: created.sku,
      name: created.name,
      item_type: created.item_type,
      price: Number(created.price),
      cost_price: Number(created.cost_price || 0),
      stock: Number(created.stock),
      is_active: Number(created.is_active),
    },
  });
  return created;
}

async function updateAdminProduct(actor, rawId, body) {
  const id = parsePositiveInt(rawId, 'ID sản phẩm');
  const cur = await catalogRepo.findProductById(id);
  if (!cur) throw new AppError(404, 'Sản phẩm không tồn tại.');

  const nextPrice = body.price !== undefined ? Number(body.price) : cur.price;
  const nextCost = body.cost_price !== undefined ? Number(body.cost_price) : cur.cost_price;
  const nextStock = body.stock !== undefined ? Number(body.stock) : cur.stock;
  const nextWeightG = body.weight_g !== undefined ? Number(body.weight_g) : Number(cur.weight_g || 0);
  const nextType = body.item_type ?? cur.item_type;
  const nextCapUnits = body.capacity_units !== undefined ? Number(body.capacity_units) : cur.capacity_units;
  const nextMaxCap = body.max_capacity !== undefined ? Number(body.max_capacity) : cur.max_capacity;
  const nextCategoryId =
    body.category_id !== undefined ? parsePositiveInt(body.category_id, 'Danh mục sản phẩm') : cur.category_id;
  const nextImageUrl = body.image_url !== undefined ? validateSafeUrl(body.image_url, 'Ảnh sản phẩm') : cur.image_url;
  const nextLowStockThreshold = parseLowStockThreshold(
    body.low_stock_threshold,
    Number(cur.low_stock_threshold ?? (PACKAGING_ITEM_TYPES.has(String(nextType)) ? 15 : 5))
  );
  const nextGalleryJson =
    body.gallery_images_json !== undefined
      ? normalizeGalleryImagesJson(body.gallery_images_json)
      : cur.gallery_images_json ?? null;

  if (
    !Number.isFinite(nextPrice) ||
    nextPrice < 0 ||
    !Number.isFinite(nextCost) ||
    nextCost < 0 ||
    !Number.isFinite(nextStock) ||
    nextStock < 0 ||
    !Number.isFinite(nextWeightG) ||
    nextWeightG < 0 ||
    !Number.isFinite(nextCapUnits) ||
    nextCapUnits < 0 ||
    !Number.isFinite(nextMaxCap) ||
    nextMaxCap < 0
  ) {
    throw new AppError(400, 'Giá bán, giá vốn, tồn kho, trọng lượng và sức chứa phải >= 0.');
  }
  if (!VALID_ITEM_TYPES.has(String(nextType))) {
    throw new AppError(400, 'Loại sản phẩm (item_type) không hợp lệ.');
  }

  const oldStock = await db.withTransaction(async (tx) => {
    // FIX-69: measured while the row is locked, so saving the same form twice does not add the stock twice
    const locked = await catalogRepo.findProductStockForUpdate(id, tx);
    const stockDelta = body.stock !== undefined ? nextStock - Number(locked.stock) : 0;
    await catalogRepo.updateProductWithStockDelta(
      id,
      {
        name: body.name ?? cur.name,
        description: body.description ?? cur.description,
        category_id: nextCategoryId,
        item_type: nextType,
        cost_price: nextCost,
        price: nextPrice,
        stockDelta,
        low_stock_threshold: nextLowStockThreshold,
        dimensions: body.dimensions ?? cur.dimensions,
        material: body.material ?? cur.material ?? '',
        color: body.color ?? cur.color ?? '',
        weight_g: nextWeightG,
        box_suggestion: body.box_suggestion ?? cur.box_suggestion ?? '',
        capacity_units: nextCapUnits,
        max_capacity: nextMaxCap,
        recipients: body.recipients ?? cur.recipients,
        occasions: body.occasions ?? cur.occasions,
        hobbies: body.hobbies ?? cur.hobbies,
        image_url: nextImageUrl,
        gallery_images_json: nextGalleryJson,
        is_active: body.is_active !== undefined ? Number(body.is_active) : cur.is_active,
      },
      tx
    );
    if (stockDelta !== 0) {
      await catalogRepo.insertInventoryLog(
        {
          productId: id,
          changeQty: stockDelta,
          reason: 'Sửa tồn kho trong form sản phẩm',
          actorId: actor.id,
        },
        tx
      );
    }
    return Number(locked.stock);
  });

  const savedStock = body.stock !== undefined ? nextStock : oldStock;
  if (oldStock === 0 && savedStock > 0) notifyBackInStock(id);
  const updated = await catalogRepo.findProductById(id);

  const priceChanged = Number(cur.price) !== Number(nextPrice);
  const costChanged = Number(cur.cost_price || 0) !== Number(nextCost);
  const notes = [];
  if (priceChanged) {
    notes.push(`giá bán ${Number(cur.price).toLocaleString('vi-VN')}đ → ${Number(nextPrice).toLocaleString('vi-VN')}đ`);
  }
  if (costChanged) {
    notes.push(
      `giá vốn ${Number(cur.cost_price || 0).toLocaleString('vi-VN')}đ → ${Number(nextCost).toLocaleString('vi-VN')}đ`
    );
  }
  if (savedStock !== oldStock) notes.push(`tồn kho ${oldStock} → ${savedStock}`);

  await logAdminAudit({
    actor,
    action: priceChanged || costChanged ? 'PRODUCT_PRICE_UPDATE' : 'PRODUCT_UPDATE',
    entityType: 'product',
    entityId: id,
    summary: `Cập nhật sản phẩm ${updated.sku} — ${updated.name}${notes.length ? ` (${notes.join(', ')})` : ''}`,
    before: {
      name: cur.name,
      price: Number(cur.price),
      cost_price: Number(cur.cost_price || 0),
      stock: Number(cur.stock),
      is_active: Number(cur.is_active),
    },
    after: {
      name: updated.name,
      price: Number(updated.price),
      cost_price: Number(updated.cost_price || 0),
      stock: Number(updated.stock),
      is_active: Number(updated.is_active),
    },
  });
  return updated;
}

async function restockAdminProduct(actor, rawId, body) {
  const id = parsePositiveInt(rawId, 'ID sản phẩm');
  const delta = Number(body.quantity || 0);
  const reason = String(body.reason || 'Nhập kho quản trị').trim();
  if (!Number.isInteger(delta) || delta === 0) {
    throw new AppError(400, 'Số lượng nhập/điều chỉnh phải là số nguyên khác 0.');
  }

  const updated = await db.withTransaction(async (tx) => {
    const row = await catalogRepo.findProductStockForUpdate(id, tx);
    if (!row) throw new AppError(404, 'Không tìm thấy sản phẩm.');
    const newStock = Number(row.stock) + delta;
    if (newStock < 0) throw new AppError(400, 'Tồn kho sau điều chỉnh không được âm.');
    await catalogRepo.updateProductStock(id, newStock, tx);
    await catalogRepo.insertInventoryLog({ productId: id, changeQty: delta, reason, actorId: actor.id }, tx);
    return { id, name: row.name, previous_stock: row.stock, stock: newStock };
  });

  if (Number(updated.previous_stock) === 0 && updated.stock > 0) notifyBackInStock(id);
  await logAdminAudit({
    actor,
    action: 'PRODUCT_RESTOCK',
    entityType: 'product',
    entityId: id,
    summary: `Điều chỉnh tồn kho "${updated.name}" (${delta > 0 ? `+${delta}` : delta}): ${updated.previous_stock} → ${updated.stock} (${reason})`,
    before: { stock: Number(updated.previous_stock) },
    after: { stock: Number(updated.stock), delta, reason },
  });
  return updated;
}

async function deleteAdminProduct(actor, rawId) {
  const id = parsePositiveInt(rawId, 'ID sản phẩm');
  const existing = await catalogRepo.findProductSummaryById(id);
  if (!existing) throw new AppError(404, 'Sản phẩm không tồn tại.');
  await catalogRepo.deactivateProduct(id);
  await logAdminAudit({
    actor,
    action: 'PRODUCT_DELETE',
    entityType: 'product',
    entityId: id,
    summary: `Ngừng kinh doanh sản phẩm ${existing.sku} — ${existing.name}`,
    before: { is_active: Number(existing.is_active) },
    after: { is_active: 0 },
  });
}

module.exports = {
  listCategories,
  listPublicProducts,
  getPublicProductDetail,
  listTestimonials,
  subscribeStockAlert,
  listAdminProducts,
  listInventoryLogs,
  exportInventoryLogsCsv,
  createAdminCategory,
  createAdminProduct,
  updateAdminProduct,
  restockAdminProduct,
  deleteAdminProduct,
};
