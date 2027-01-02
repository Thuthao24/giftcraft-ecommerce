export const comboTitle = (name) => (/^combo\b/i.test(String(name || '').trim()) ? name : `Combo ${name}`);

export function resolveItemSku(item, productsById) {
  return item?.sku || item?.product_sku || productsById?.[item?.product_id]?.sku || '';
}

export function resolveBoxPartSku(box, skuKey, idKey, productsById) {
  return box?.[skuKey] || productsById?.[box?.[idKey]]?.sku || '';
}

/**
 * Extract deduplicated physical restockable product lines from an order detail payload
 * (covers single items, custom gift box shells/cards/wraps/inner items, and combos with their free card and add-ons).
 */
export function extractOrderRestockableItems(detail, productsById = {}) {
  const byProductId = new Map();
  const addLine = (productId, name, sku, qty, sourceLabel) => {
    const pid = Number(productId);
    const q = Number(qty || 0);
    if (!pid || q <= 0) return;
    if (byProductId.has(pid)) {
      const existing = byProductId.get(pid);
      existing.maxQty += q;
      existing.quantity += q;
      if (sourceLabel && !existing.sources.includes(sourceLabel)) {
        existing.sources.push(sourceLabel);
      }
    } else {
      byProductId.set(pid, {
        product_id: pid,
        name: name || productsById?.[pid]?.name || `Sản phẩm #${pid}`,
        sku: sku || productsById?.[pid]?.sku || '',
        maxQty: q,
        quantity: q,
        selected: true,
        sources: sourceLabel ? [sourceLabel] : [],
      });
    }
  };

  for (const it of detail?.items || []) {
    addLine(it.product_id, it.product_name, resolveItemSku(it, productsById), it.quantity, 'SP lẻ');
  }

  for (const b of detail?.gift_boxes || []) {
    const bQty = Number(b.quantity || 1);
    addLine(b.box_product_id, b.box_name, resolveBoxPartSku(b, 'box_sku', 'box_product_id', productsById), bQty, 'Vỏ hộp');
    if (b.card_product_id) {
      addLine(b.card_product_id, b.card_name, resolveBoxPartSku(b, 'card_sku', 'card_product_id', productsById), bQty, 'Thiệp');
    }
    if (b.wrap_product_id) {
      addLine(b.wrap_product_id, b.wrap_name, resolveBoxPartSku(b, 'wrap_sku', 'wrap_product_id', productsById), bQty, 'Gói quà');
    }
    for (const bi of b.items || []) {
      addLine(
        bi.product_id,
        bi.product_name,
        resolveItemSku(bi, productsById),
        Number(bi.quantity || 1) * bQty,
        'Trong hộp'
      );
    }
  }

  for (const c of detail?.combos || []) {
    const cQty = Number(c.quantity || 1);
    for (const ci of c.items || []) {
      addLine(
        ci.product_id,
        ci.product_name,
        resolveItemSku(ci, productsById),
        Number(ci.quantity || 1) * cQty,
        comboTitle(c.combo_name)
      );
    }
    if (c.card_product_id) addLine(c.card_product_id, c.card_name, '', cQty, 'Thiệp tặng kèm');
    for (const u of c.upgrades || []) addLine(u.product_id, u.product_name, resolveItemSku(u, productsById), u.quantity, 'Nâng cấp combo');
  }

  return Array.from(byProductId.values());
}

/** What the server needs to put the checked items back in stock. */
export const restockPayload = (items) =>
  items
    .filter((it) => it.selected && Number(it.quantity) > 0)
    .map((it) => ({ product_id: it.product_id, quantity: Math.min(it.maxQty, Math.max(1, Math.trunc(Number(it.quantity)))) }));
