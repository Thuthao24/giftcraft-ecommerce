const catalogService = require('./catalog.service');

async function listCategories(req, res, next) {
  try {
    const data = await catalogService.listCategories();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listPublicProducts(req, res, next) {
  try {
    const result = await catalogService.listPublicProducts(req.query);
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (err) {
    next(err);
  }
}

async function getPublicProductDetail(req, res, next) {
  try {
    const data = await catalogService.getPublicProductDetail(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listTestimonials(req, res, next) {
  try {
    const data = await catalogService.listTestimonials();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function subscribeStockAlert(req, res, next) {
  try {
    await catalogService.subscribeStockAlert(req.params.id, req.body.email);
    res.status(201).json({ success: true, message: 'GiftCraft sẽ gửi email cho bạn khi món này có hàng trở lại.' });
  } catch (err) {
    next(err);
  }
}

async function listAdminProducts(req, res, next) {
  try {
    const result = await catalogService.listAdminProducts(req.user, req.query);
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (err) {
    next(err);
  }
}

async function listInventoryLogs(req, res, next) {
  try {
    const result = await catalogService.listInventoryLogs(req.query);
    res.json({ success: true, data: result.data, pagination: result.pagination });
  } catch (err) {
    next(err);
  }
}

async function exportInventoryLogsCsv(req, res, next) {
  try {
    const csv = await catalogService.exportInventoryLogsCsv(req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="giftcraft-inventory-logs.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

async function createAdminCategory(req, res, next) {
  try {
    const data = await catalogService.createAdminCategory(req.body);
    res.status(201).json({ success: true, message: 'Tạo danh mục thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function createAdminProduct(req, res, next) {
  try {
    const data = await catalogService.createAdminProduct(req.user, req.body);
    res.status(201).json({ success: true, message: 'Thêm sản phẩm thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function updateAdminProduct(req, res, next) {
  try {
    const data = await catalogService.updateAdminProduct(req.user, req.params.id, req.body);
    res.json({ success: true, message: 'Cập nhật sản phẩm thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function restockAdminProduct(req, res, next) {
  try {
    const data = await catalogService.restockAdminProduct(req.user, req.params.id, req.body);
    res.json({ success: true, message: 'Cập nhật tồn kho thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function deleteAdminProduct(req, res, next) {
  try {
    await catalogService.deleteAdminProduct(req.user, req.params.id);
    res.json({ success: true, message: 'Đã ngừng kinh doanh sản phẩm.' });
  } catch (err) {
    next(err);
  }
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
