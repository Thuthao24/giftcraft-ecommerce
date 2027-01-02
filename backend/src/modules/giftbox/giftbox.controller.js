const giftboxService = require('./giftbox.service');

async function getOptions(req, res, next) {
  try {
    const data = await giftboxService.getBuilderOptions();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function preview(req, res, next) {
  try {
    const data = await giftboxService.previewGiftBox(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listCombos(req, res, next) {
  try {
    const data = await giftboxService.listPublicCombos();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getComboDetail(req, res, next) {
  try {
    const data = await giftboxService.getPublicComboDetail(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listAdminCombos(req, res, next) {
  try {
    const data = await giftboxService.listAdminCombos();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createAdminCombo(req, res, next) {
  try {
    const data = await giftboxService.createAdminCombo(req.user, req.body);
    res.status(201).json({ success: true, message: 'Tạo combo thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function updateAdminCombo(req, res, next) {
  try {
    const data = await giftboxService.updateAdminCombo(req.user, req.params.id, req.body);
    res.json({ success: true, message: 'Cập nhật combo thành công.', data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getOptions,
  preview,
  listCombos,
  getComboDetail,
  listAdminCombos,
  createAdminCombo,
  updateAdminCombo,
};
