const returnService = require('./return.service');

async function createReturnRequest(req, res, next) {
  try {
    const created = await returnService.createReturnRequest({ body: req.body, user: req.user });
    res.status(201).json({
      success: true,
      message: 'Đã tiếp nhận yêu cầu đổi trả/khiếu nại. Quản trị viên sẽ kiểm tra và phản hồi.',
      data: created,
    });
  } catch (err) {
    next(err);
  }
}

async function listMyReturnRequests(req, res, next) {
  try {
    const rows = await returnService.listMyReturnRequests(req.user.id);
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
}

async function updateReturnBank(req, res, next) {
  try {
    await returnService.updateReturnBank({ rawId: req.params.id, body: req.body, user: req.user });
    res.json({ success: true, message: 'Đã lưu tài khoản nhận tiền hoàn.' });
  } catch (err) {
    next(err);
  }
}

async function listAdminReturnRequests(req, res, next) {
  try {
    const rows = await returnService.listAdminReturnRequests({ includeSimulated: req.query.include_simulated });
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
}

async function createReplacementOrder(req, res, next) {
  try {
    const created = await returnService.createReplacementOrder({
      rawId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.status(201).json({
      success: true,
      message: `Đã tạo đơn gửi bù ${created.replacement_order_code}.`,
      data: created,
    });
  } catch (err) {
    next(err);
  }
}

async function processAdminReturnRequest(req, res, next) {
  try {
    const resultData = await returnService.processAdminReturnRequest({
      rawId: req.params.id,
      body: req.body,
      user: req.user,
    });
    res.json({ success: true, message: 'Đã cập nhật xử lý khiếu nại/đổi trả.', data: resultData });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createReturnRequest,
  listMyReturnRequests,
  updateReturnBank,
  listAdminReturnRequests,
  createReplacementOrder,
  processAdminReturnRequest,
};
