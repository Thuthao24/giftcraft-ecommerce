const analyticsService = require('./analytics.service');

async function getDashboard(req, res, next) {
  try {
    const data = await analyticsService.getDashboard(req.query);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getLowStock(req, res, next) {
  try {
    const data = await analyticsService.getLowStock(req.query.threshold);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function exportCsv(req, res, next) {
  try {
    const csv = await analyticsService.exportRevenueCsv(req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="giftcraft-revenue-report.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getDashboard,
  getLowStock,
  exportCsv,
};
