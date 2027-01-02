const voucherService = require('./voucher.service');

async function listPublic(req, res, next) {
  try {
    const { data, active, upcoming } = await voucherService.listPublicVouchers();
    res.json({ success: true, data, active, upcoming });
  } catch (err) {
    next(err);
  }
}

async function getMyWallet(req, res, next) {
  try {
    const data = await voucherService.getMyWallet(req.user.id, req.query.subtotal);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function claim(req, res, next) {
  try {
    const claimed = await voucherService.claimVoucher(req.user.id, req.params.id);
    res.status(201).json({
      success: true,
      message: `Đã lưu mã "${claimed.code}" vào Ví Voucher!`,
      data: claimed,
    });
  } catch (err) {
    next(err);
  }
}

async function validate(req, res, next) {
  try {
    const data = await voucherService.validateVoucher(req.user.id, req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listAdmin(req, res, next) {
  try {
    const data = await voucherService.listAdminVouchers();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createAdmin(req, res, next) {
  try {
    const data = await voucherService.createAdminVoucher(req.body, req.user);
    res.status(201).json({ success: true, message: 'Tạo mã voucher thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function updateAdmin(req, res, next) {
  try {
    const result = await voucherService.updateAdminVoucher(req.params.id, req.body, req.user);
    res.json({ success: true, message: result.message });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPublic,
  getMyWallet,
  claim,
  validate,
  listAdmin,
  createAdmin,
  updateAdmin,
};
