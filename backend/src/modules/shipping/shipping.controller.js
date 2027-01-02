const shippingService = require('./shipping.service');

async function listPublicMethods(req, res, next) {
  try {
    const data = await shippingService.listPublicMethods(req.query.hub);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function calculateShipping(req, res, next) {
  try {
    const data = await shippingService.previewShippingFee(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listAdminMethods(req, res, next) {
  try {
    const data = await shippingService.listAdminMethods();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createMethod(req, res, next) {
  try {
    const data = await shippingService.createMethod(req.body, req.user);
    res.status(201).json({ success: true, message: 'Thêm phương thức vận chuyển thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function updateMethod(req, res, next) {
  try {
    const data = await shippingService.updateMethod(req.params.id, req.body, req.user);
    res.json({ success: true, message: 'Cập nhật biểu phí vận chuyển thành công.', data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPublicMethods,
  calculateShipping,
  listAdminMethods,
  createMethod,
  updateMethod,
};
