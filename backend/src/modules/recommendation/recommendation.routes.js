const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt, parseOptionalFiniteNumber } = require('../../utils/sanitize');

const router = express.Router();

function containsTag(csv, target) {
  if (!target) return false;
  const list = String(csv || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim());
  return list.includes(String(target).trim().toLowerCase());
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
       WHERE p.item_type = 'gift' AND p.is_active = 1 AND p.stock > 0 AND p.price <= ? AND p.price >= ?`,
      [budgetMax, budgetMin]
    );
    const [combos] = await db.query(
      `SELECT cb.* FROM combos cb
       WHERE cb.is_active = 1 AND cb.price <= ? AND cb.price >= ?
         AND EXISTS (SELECT 1 FROM combo_items ci0 WHERE ci0.combo_id = cb.id)
         AND NOT EXISTS (
           SELECT 1 FROM combo_items ci
           JOIN products p ON ci.product_id = p.id
           WHERE ci.combo_id = cb.id AND (p.is_active = 0 OR p.stock < ci.quantity)
         )`,
      [budgetMax, budgetMin]
    );

    const scoreItem = (item, kind) => {
      let score = 10;
      const reasons = [];
      if (containsTag(item.recipients, recipient)) {
        score += 30;
        reasons.push(`Phù hợp tặng ${recipient}`);
      }
      if (containsTag(item.occasions, occasion)) {
        score += 30;
        reasons.push(`Hợp dịp ${occasion}`);
      }
      if (containsTag(item.hobbies, hobby)) {
        score += 25;
        reasons.push(`Đúng phong cách ${hobby}`);
      }
      for (const rule of rules) {
        const occMatch = !rule.occasion_tag || containsTag(item.occasions, rule.occasion_tag);
        const recMatch = !rule.recipient_tag || containsTag(item.recipients, rule.recipient_tag);
        const hobMatch = !rule.hobby_tag || containsTag(item.hobbies, rule.hobby_tag);
        if (occMatch && recMatch && hobMatch) {
          score += Number(rule.boost_score || 0);
        }
      }
      if (Number(item.price) >= budgetMax * 0.45 && Number(item.price) <= budgetMax) {
        score += 15;
      }
      return {
        kind,
        id: item.id,
        code: item.code || undefined,
        name: item.name,
        price: Number(item.price),
        image_url: item.image_url,
        category_name: item.category_name || 'Combo Quà Tặng',
        stock: item.stock !== undefined ? Number(item.stock) : 20,
        capacity_units: item.capacity_units || 0,
        score,
        match_reasons: reasons.length ? reasons : ['Trong mức ngân sách đã chọn'],
      };
    };

    const scored = [
      ...products.map((p) => scoreItem(p, 'product')),
      ...combos.map((c) => scoreItem(c, 'combo')),
    ].sort((a, b) => b.score - a.score || a.price - b.price);

    res.json({
      success: true,
      data: {
        criteria: { recipient, occasion, hobby, budget_min: budgetMin, budget_max: budgetMax },
        suggestions: scored.slice(0, 12),
        total_matched: scored.length,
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
    const { name, occasion_tag = '', recipient_tag = '', hobby_tag = '', boost_score = 20 } = req.body;
    if (!name || !String(name).trim()) throw new AppError(400, 'Tên quy tắc gợi ý là bắt buộc.');
    const [resDb] = await db.query(
      'INSERT INTO recommendation_rules (name, occasion_tag, recipient_tag, hobby_tag, boost_score, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      [String(name).trim(), occasion_tag, recipient_tag, hobby_tag, Number(boost_score)]
    );
    res.status(201).json({ success: true, data: { id: resDb.insertId, name: String(name).trim(), boost_score: Number(boost_score) } });
  } catch (err) {
    next(err);
  }
});

// UC23: Admin toggle rule active status (with 404 verification)
router.patch('/admin/rules/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id, 'ID quy tắc gợi ý');
    const isActive = req.body.is_active !== undefined ? Number(req.body.is_active) : 1;
    const [resDb] = await db.query('UPDATE recommendation_rules SET is_active = ? WHERE id = ?', [isActive, id]);
    if (!resDb.affectedRows) throw new AppError(404, 'Không tìm thấy quy tắc gợi ý.');
    res.json({ success: true, message: isActive ? 'Đã bật quy tắc gợi ý.' : 'Đã tắt quy tắc gợi ý.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
