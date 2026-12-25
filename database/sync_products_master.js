const fs = require('fs');
const path = require('path');
const db = require('../backend/src/config/db');
const env = require('../backend/src/config/env');

const MANIFEST_PATH = path.join(__dirname, 'products_master_data.json');

const PACKAGING_IMAGES_BY_SKU = {
  SP061: '/images/boxes/box-s-kraft.svg',
  SP062: '/images/boxes/box-m-pink.svg',
  SP063: '/images/boxes/box-m-navy.svg',
  SP064: '/images/boxes/box-m-pearl.svg',
  SP065: '/images/boxes/box-m-velvet.svg',
  SP066: '/images/boxes/box-l-kraft.svg',
  SP067: '/images/boxes/box-l-royal.svg',
  SP068: '/images/boxes/box-l-moss.svg',
  SP069: '/images/boxes/box-l-black.svg',
  SP070: '/images/boxes/box-xl-pine.svg',
  SP071: '/images/accessories/card-minimal.svg',
  SP072: '/images/accessories/card-rose.svg',
  SP073: '/images/accessories/card-popup.svg',
  SP074: '/images/accessories/card-vintage.svg',
  SP075: '/images/accessories/card-festive.svg',
  SP076: '/images/accessories/wrap-kraft.svg',
  SP077: '/images/accessories/wrap-pink.svg',
  SP078: '/images/accessories/wrap-gold.svg',
  SP079: '/images/accessories/wrap-navy.svg',
  SP080: '/images/accessories/wrap-led.svg',
};

const REQUIRED_CATEGORIES = [
  { slug: 'gau-bong', name: 'Gấu bông', description: 'Gấu bông mềm mại, đáng yêu làm quà tặng' },
  { slug: 'nen-thom', name: 'Nến thơm', description: 'Nến thơm thư giãn hương tự nhiên' },
  { slug: 'hoa-kho', name: 'Hoa khô', description: 'Hoa khô nghệ thuật lưu giữ kỷ niệm lâu dài' },
  { slug: 'so-tay-but', name: 'Sổ tay & Bút', description: 'Sổ tay bìa da, bút ký tinh tế' },
  { slug: 'moc-khoa', name: 'Móc khóa', description: 'Móc khóa lưu niệm tinh tế, nhỏ gọn dễ thương' },
  { slug: 'ly-coc', name: 'Ly, cốc', description: 'Ly sứ, cốc giữ nhiệt và cốc quà tặng thanh lịch' },
  { slug: 'hop-qua', name: 'Hộp quà', description: 'Các mẫu hộp quà cứng cao cấp với nhiều sức chứa' },
  { slug: 'thiep-phu-kien', name: 'Thiệp & Phụ kiện', description: 'Thiệp chúc mừng, giấy gói và ruy băng cao cấp' },
];

async function ensureProductMetadataColumns() {
  if (env.dbClient === 'sqlite') return;
  const colsToAdd = [
    { name: 'material', ddl: "VARCHAR(255) DEFAULT '' AFTER dimensions" },
    { name: 'color', ddl: "VARCHAR(200) DEFAULT '' AFTER material" },
    { name: 'weight_g', ddl: 'INT NOT NULL DEFAULT 0 AFTER color' },
    { name: 'box_suggestion', ddl: "VARCHAR(350) DEFAULT '' AFTER weight_g" },
  ];
  const [existing] = await db.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'products'`,
    [env.db.database]
  );
  const existingSet = new Set(existing.map((r) => String(r.COLUMN_NAME).toLowerCase()));
  for (const col of colsToAdd) {
    if (!existingSet.has(col.name)) {
      await db.query(`ALTER TABLE products ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

async function syncProductsMaster({ silent = false } = {}) {
  db.initDb();
  await ensureProductMetadataColumns();

  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Không tìm thấy file nguồn dữ liệu đồng bộ: ${MANIFEST_PATH}`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const products = manifest.products || [];
  if (!products.length) {
    throw new Error('Danh sách sản phẩm trong products_master_data.json đang trống.');
  }

  // Verify every local image referenced by manifest actually exists on disk
  const publicDir = path.resolve(__dirname, '../frontend/public');
  for (const p of products) {
    const absImg = path.join(publicDir, p.image_url.replace(/^\//, ''));
    if (!fs.existsSync(absImg)) {
      throw new Error(`Thiếu file hình ảnh sản phẩm ${p.sku}: ${absImg}`);
    }
  }

  const summary = await db.withTransaction(async (tx) => {
    // 1. Ensure categories exist
    const catMap = {};
    for (const c of REQUIRED_CATEGORIES) {
      const [rows] = await tx.query('SELECT id FROM categories WHERE slug = ?', [c.slug]);
      if (rows.length) {
        catMap[c.slug] = rows[0].id;
      } else {
        const [ins] = await tx.query(
          'INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)',
          [c.slug, c.name, c.description]
        );
        catMap[c.slug] = ins.insertId;
      }
    }

    // 2. Idempotent UPSERT by SKU for all 40 products from Google Sheet products_master
    let updatedCount = 0;
    let insertedCount = 0;
    const syncedSkus = [];

    for (const p of products) {
      const catId = catMap[p.category_slug];
      if (!catId) throw new Error(`Không ánh xạ được danh mục ${p.category_slug} cho ${p.sku}`);
      const costPrice = Math.round(Number(p.price) * 0.55);
      syncedSkus.push(p.sku);

      const [existing] = await tx.query('SELECT id FROM products WHERE sku = ?', [p.sku]);
      if (existing.length) {
        await tx.query(
          `UPDATE products SET
            category_id = ?,
            name = ?,
            description = ?,
            item_type = 'gift',
            cost_price = ?,
            price = ?,
            stock = ?,
            dimensions = ?,
            material = ?,
            color = ?,
            weight_g = ?,
            box_suggestion = ?,
            capacity_units = ?,
            max_capacity = 0,
            recipients = ?,
            occasions = ?,
            hobbies = ?,
            image_url = ?,
            source_ref = ?,
            is_active = 1
           WHERE sku = ?`,
          [
            catId,
            p.name,
            p.description,
            costPrice,
            Number(p.price),
            Number(p.stock),
            p.dimensions || '',
            p.material || '',
            p.color || '',
            Number(p.weight_g || 0),
            p.box_suggestion || '',
            Number(p.capacity_units || 2),
            p.recipients || '',
            p.occasions || '',
            p.hobbies || '',
            p.image_url,
            p.source_ref || '',
            p.sku,
          ]
        );
        updatedCount += 1;
      } else {
        await tx.query(
          `INSERT INTO products (
            sku, category_id, name, description, item_type, cost_price, price, stock,
            dimensions, material, color, weight_g, box_suggestion,
            capacity_units, max_capacity, recipients, occasions, hobbies, image_url, source_ref, is_active
          ) VALUES (?, ?, ?, ?, 'gift', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 1)`,
          [
            p.sku,
            catId,
            p.name,
            p.description,
            costPrice,
            Number(p.price),
            Number(p.stock),
            p.dimensions || '',
            p.material || '',
            p.color || '',
            Number(p.weight_g || 0),
            p.box_suggestion || '',
            Number(p.capacity_units || 2),
            p.recipients || '',
            p.occasions || '',
            p.hobbies || '',
            p.image_url,
            p.source_ref || '',
          ]
        );
        insertedCount += 1;
      }
    }

    // 3. Soft-deactivate legacy fake gift products NOT present in Google Sheet (preserves order/review FKs!)
    const placeholders = syncedSkus.map(() => '?').join(', ');
    const [deactRes] = await tx.query(
      `UPDATE products SET is_active = 0
       WHERE item_type = 'gift' AND sku NOT IN (${placeholders}) AND is_active = 1`,
      syncedSkus
    );
    const deactivatedLegacyGifts = Number(deactRes.affectedRows || 0);

    // 4. Update packaging boxes, cards & wraps (SP061-SP080) to local verified SVG assets (zero Unsplash links)
    let packagingImagesUpdated = 0;
    for (const [sku, imgUrl] of Object.entries(PACKAGING_IMAGES_BY_SKU)) {
      const [uRes] = await tx.query(
        'UPDATE products SET image_url = ? WHERE sku = ?',
        [imgUrl, sku]
      );
      packagingImagesUpdated += Number(uRes.affectedRows || 0);
    }

    // 5. Refresh combos (CB01-CB15) prices, descriptions & real product images from synced components
    const [allCombos] = await tx.query('SELECT id, code, name FROM combos ORDER BY id ASC');
    let combosRefreshed = 0;
    for (const cb of allCombos) {
      const [cItems] = await tx.query(
        `SELECT ci.quantity, p.name, p.price, p.item_type, p.image_url, p.is_active
         FROM combo_items ci
         JOIN products p ON ci.product_id = p.id
         WHERE ci.combo_id = ?
         ORDER BY CASE p.item_type WHEN 'box' THEN 0 ELSE 1 END, ci.id ASC`,
        [cb.id]
      );
      if (!cItems.length) continue;
      const rawSum = cItems.reduce((s, it) => s + Number(it.price) * Number(it.quantity), 0);
      const comboPrice = Math.round((rawSum * 0.9) / 1000) * 1000;
      const desc = `Gồm ${cItems.map((it) => it.name).join(', ')} (tiết kiệm 10%).`;
      const giftItem = cItems.find((it) => it.item_type === 'gift' && it.image_url) || cItems[0];
      const allActive = cItems.every((it) => Number(it.is_active) === 1);

      await tx.query(
        'UPDATE combos SET description = ?, price = ?, image_url = ?, is_active = ? WHERE id = ?',
        [desc, comboPrice, giftItem.image_url, allActive ? 1 : 0, cb.id]
      );
      combosRefreshed += 1;
    }

    return {
      source_spreadsheet_id: manifest.source_spreadsheet_id,
      total_sheet_products: products.length,
      updated: updatedCount,
      inserted: insertedCount,
      deactivated_legacy_gifts: deactivatedLegacyGifts,
      packaging_images_updated: packagingImagesUpdated,
      combos_refreshed: combosRefreshed,
    };
  });

  if (!silent) {
    console.log('Google Sheet products_master sync complete:', JSON.stringify(summary, null, 2));
  }
  return summary;
}

if (require.main === module) {
  syncProductsMaster()
    .then(() => db.closeDb())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Sync failed:', err);
      process.exit(1);
    });
}

module.exports = { syncProductsMaster, ensureProductMetadataColumns, PACKAGING_IMAGES_BY_SKU };
