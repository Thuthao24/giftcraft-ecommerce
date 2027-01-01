const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, parseOptionalFiniteNumber, sanitizePlainText } = require('../../utils/sanitize');

const router = express.Router();

function containsTag(csv, target) {
  if (!target) return false;
  const list = String(csv || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim());
  return list.includes(String(target).trim().toLowerCase());
}

// FIX-20: one ready-made box (2-3 best matching gifts) that fits both capacity and budget
async function buildSuggestedBox(scoredProducts, budgetMax) {
  const [boxes] = await db.query(
    `SELECT id, name, price, max_capacity, image_url FROM products
     WHERE item_type = 'box' AND is_active = 1 AND stock > 0 AND price < ? ORDER BY price ASC`,
    [budgetMax]
  );
  const ranked = [...scoredProducts].sort(
    (a, b) => b.match_percent - a.match_percent || b.score - a.score || a.price - b.price
  );
  let best = null;
  for (const box of boxes) {
    const picked = [];
    let price = Number(box.price);
    let used = 0;
    for (const item of ranked) {
      if (picked.length === 3) break;
      if (used + item.capacity_units > Number(box.max_capacity) || price + item.price > budgetMax) continue;
      picked.push(item);
      used += item.capacity_units;
      price += item.price;
    }
    if (picked.length < 2) continue;
    const quality = picked.reduce((sum, item) => sum + item.match_percent, 0);
    if (!best || quality > best.quality) {
      best = {
        quality,
        box: { id: box.id, name: box.name, price: Number(box.price), max_capacity: Number(box.max_capacity), image_url: box.image_url },
        items: picked.map((i) => ({ product_id: i.id, name: i.name, price: i.price, image_url: i.image_url, capacity_units: i.capacity_units, quantity: 1 })),
        used_capacity: used,
        total_price: price,
      };
    }
  }
  if (!best) return null;
  const { quality, ...suggestedBox } = best;
  return suggestedBox;
}

function parseRulePayload(body, cur = {}) {
  const text = (key, max) => sanitizePlainText(body[key] ?? cur[key] ?? '', { maxLength: max });
  const rule = {
    name: text('name', 120),
    occasion_tag: text('occasion_tag', 80),
    recipient_tag: text('recipient_tag', 80),
    hobby_tag: text('hobby_tag', 80),
    boost_score: Number(body.boost_score ?? cur.boost_score ?? 20),
    is_active: Number(body.is_active ?? cur.is_active ?? 1) ? 1 : 0,
  };
  if (!rule.name) throw new AppError(400, 'Tên quy tắc gợi ý là bắt buộc.');
  if (!rule.occasion_tag && !rule.recipient_tag && !rule.hobby_tag) {
    throw new AppError(400, 'Quy tắc cần ít nhất một tiêu chí: dịp tặng, người nhận hoặc sở thích.');
  }
  if (!Number.isInteger(rule.boost_score) || rule.boost_score < 0 || rule.boost_score > 100) {
    throw new AppError(400, 'Điểm cộng phải là số nguyên từ 0 đến 100.');
  }
  return rule;
}

// UC09: Rule-based gift recommendation (No AI; AUD-07 Fixed: excludes combos with out-of-stock/inactive components)
router.post('/suggest', async (req, res, next) => {
  try {
    const recipient = String(req.body.recipient || '').trim();
    const occasion = String(req.body.occasion || '').trim();
    const hobby = String(req.body.hobby || '').trim();
    const budgetMax = parseOptionalFiniteNumber(req.body.budget_max, { min: 1, fieldLabel: 'Ngân sách tối đa' });
    const budgetMin = parseOptionalFiniteNumber(req.body.budget_min, { min: 0, fieldLabel: 'Ngân sách tối thiểu' }) ?? 0;

    if (!budgetMax || budgetMax <= 0) {
      throw new AppError(400, 'Vui lòng nhập ngân sách tối đa hợp lệ (> 0).');
    }
    if (budgetMin > budgetMax) {
      throw new AppError(400, 'Ngân sách tối thiểu không thể lớn hơn ngân sách tối đa.');
    }

    const [rules] = await db.query('SELECT * FROM recommendation_rules WHERE is_active = 1');
    const [products] = await db.query(
      `SELECT p.id, p.sku, p.name, p.price, p.stock, p.capacity_units, p.recipients, p.occasions, p.hobbies, p.image_url,
              c.name AS category_name
       FROM products p JOIN categories c ON p.category_id = c.id
       WHERE p.item_type = 'gift' AND p.is_active = 1 AND p.stock > 0 AND p.price <= ?`,
      [budgetMax]
    );
    const [combos] = await db.query(
      `SELECT cb.*, (SELECT MIN(px.stock / cx.quantity) FROM combo_items cx JOIN products px ON cx.product_id = px.id WHERE cx.combo_id = cb.id) AS stock
       FROM combos cb
       WHERE cb.is_active = 1 AND cb.price <= ? AND cb.price >= ?
         AND EXISTS (SELECT 1 FROM combo_items ci0 WHERE ci0.combo_id = cb.id)
         AND NOT EXISTS (
           SELECT 1 FROM combo_items ci
           JOIN products p ON ci.product_id = p.id
           WHERE ci.combo_id = cb.id AND (p.is_active = 0 OR p.stock < ci.quantity)
         )`,
      [budgetMax, budgetMin]
    );

    const activeCriteriaCount =
      (recipient ? 1 : 0) + (occasion ? 1 : 0) + (hobby ? 1 : 0);

    const scoreItem = (item, kind) => {
      let score = 10;
      let matchedCriteriaCount = 0;
      const reasons = [];
      const matchedRules = [];

      if (recipient && containsTag(item.recipients, recipient)) {
        score += 30;
        matchedCriteriaCount += 1;
        reasons.push(`Phù hợp tặng ${recipient}`);
      }
      if (occasion && containsTag(item.occasions, occasion)) {
        score += 30;
        matchedCriteriaCount += 1;
        reasons.push(`Hợp dịp ${occasion}`);
      }
      if (hobby && containsTag(item.hobbies, hobby)) {
        score += 25;
        matchedCriteriaCount += 1;
        reasons.push(`Đúng phong cách ${hobby}`);
      }

      // FIX-14: Apply rule.boost_score ONLY when user's submitted criteria match EVERY non-empty tag on that rule AND item carries those tags
      for (const rule of rules) {
        const rOcc = String(rule.occasion_tag || '').trim();
        const rRec = String(rule.recipient_tag || '').trim();
        const rHob = String(rule.hobby_tag || '').trim();
        if (!rOcc && !rRec && !rHob) continue;

        const occMatch = !rOcc || (Boolean(occasion) && containsTag(rOcc, occasion) && containsTag(item.occasions, occasion));
        const recMatch = !rRec || (Boolean(recipient) && containsTag(rRec, recipient) && containsTag(item.recipients, recipient));
        const hobMatch = !rHob || (Boolean(hobby) && containsTag(rHob, hobby) && containsTag(item.hobbies, hobby));

        if (occMatch && recMatch && hobMatch) {
          score += Number(rule.boost_score || 0);
          matchedRules.push(rule.name);
        }
      }

      if (Number(item.price) >= budgetMax * 0.45 && Number(item.price) <= budgetMax) {
        score += 15;
      }

      // Honest 0..100 match_percent based strictly on active selected criteria matched (NO forced 60% floor!)
      const matchPercent =
        activeCriteriaCount > 0
          ? Math.round((matchedCriteriaCount / activeCriteriaCount) * 100)
          : 100;
      const isExactMatch =
        activeCriteriaCount > 0 ? matchedCriteriaCount === activeCriteriaCount : true;

      return {
        kind,
        id: item.id,
        code: item.code || undefined,
        name: item.name,
        price: Number(item.price),
        image_url: item.image_url,
        category_name: item.category_name || 'Combo Quà Tặng',
        stock: Math.floor(Number(item.stock || 0)),
        capacity_units: item.capacity_units || 0,
        score,
        match_percent: matchPercent,
        matched_criteria_count: matchedCriteriaCount,
        active_criteria_count: activeCriteriaCount,
        is_exact_match: isExactMatch,
        matched_rules: matchedRules,
        match_reasons: reasons.length ? reasons : ['Trong mức ngân sách đã chọn'],
      };
    };

    const scoredProducts = products.map((p) => scoreItem(p, 'product'));
    const scored = [
      ...scoredProducts.filter((p) => p.price >= budgetMin),
      ...combos.map((c) => scoreItem(c, 'combo')),
    ].sort((a, b) => b.score - a.score || b.match_percent - a.match_percent || a.price - b.price);

    const exactMatchCount = scored.filter((item) => item.is_exact_match).length;

    res.json({
      success: true,
      data: {
        criteria: { recipient, occasion, hobby, budget_min: budgetMin, budget_max: budgetMax },
        suggestions: scored.slice(0, 12),
        suggested_box: await buildSuggestedBox(scoredProducts, budgetMax),
        total_matched: scored.length,
        exact_match_count: exactMatchCount,
        has_exact_match: exactMatchCount > 0,
        hint: scored.length === 0 ? 'Không tìm thấy quà phù hợp mức ngân sách này. Bạn hãy thử tăng ngân sách hoặc bớt tiêu chí lọc.' : null,
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC23: Admin list recommendation rules
router.get('/admin/rules', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM recommendation_rules ORDER BY id DESC');
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC23: Admin create recommendation rule
router.post('/admin/rules', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const rule = parseRulePayload(req.body);
    const [resDb] = await db.query(
      'INSERT INTO recommendation_rules (name, occasion_tag, recipient_tag, hobby_tag, boost_score, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [rule.name, rule.occasion_tag, rule.recipient_tag, rule.hobby_tag, rule.boost_score, rule.is_active]
    );
    res.status(201).json({ success: true, data: { id: resDb.insertId, ...rule } });
  } catch (err) {
    next(err);
  }
});

// UC23 + FIX-29: Admin edit any rule field or toggle it
router.patch('/admin/rules/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID quy tắc gợi ý');
    const [existing] = await db.query('SELECT * FROM recommendation_rules WHERE id = ?', [id]);
    if (!existing.length) throw new AppError(404, 'Không tìm thấy quy tắc gợi ý.');
    const rule = parseRulePayload(req.body, existing[0]);
    await db.query(
      'UPDATE recommendation_rules SET name = ?, occasion_tag = ?, recipient_tag = ?, hobby_tag = ?, boost_score = ?, is_active = ? WHERE id = ?',
      [rule.name, rule.occasion_tag, rule.recipient_tag, rule.hobby_tag, rule.boost_score, rule.is_active, id]
    );
    res.json({ success: true, message: 'Đã cập nhật quy tắc gợi ý.', data: { id, ...rule } });
  } catch (err) {
    next(err);
  }
});

// FIX-29: Admin delete rule
router.delete('/admin/rules/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID quy tắc gợi ý');
    const [resDb] = await db.query('DELETE FROM recommendation_rules WHERE id = ?', [id]);
    if (!resDb.affectedRows) throw new AppError(404, 'Không tìm thấy quy tắc gợi ý.');
    res.json({ success: true, message: 'Đã xóa quy tắc gợi ý.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
