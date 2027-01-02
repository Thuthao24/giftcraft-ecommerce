const recommendationService = require('./recommendation.service');

async function suggest(req, res, next) {
  try {
    const data = await recommendationService.suggestGifts(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listRules(req, res, next) {
  try {
    const data = await recommendationService.listRules();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createRule(req, res, next) {
  try {
    const data = await recommendationService.createRule(req.body);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function updateRule(req, res, next) {
  try {
    const data = await recommendationService.updateRule(req.params.id, req.body);
    res.json({ success: true, message: 'Đã cập nhật quy tắc gợi ý.', data });
  } catch (err) {
    next(err);
  }
}

async function deleteRule(req, res, next) {
  try {
    await recommendationService.deleteRule(req.params.id);
    res.json({ success: true, message: 'Đã xóa quy tắc gợi ý.' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  suggest,
  listRules,
  createRule,
  updateRule,
  deleteRule,
};
