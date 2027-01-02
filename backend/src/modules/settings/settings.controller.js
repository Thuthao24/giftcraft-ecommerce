const settingsService = require('./settings.service');

async function getSettings(req, res, next) {
  try {
    const data = await settingsService.getSettings();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function updateSettings(req, res, next) {
  try {
    const saved = await settingsService.updateSettings(req.body, req.user);
    res.json({ success: true, message: 'Đã lưu cài đặt giao hàng.', data: saved });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getSettings,
  updateSettings,
};
