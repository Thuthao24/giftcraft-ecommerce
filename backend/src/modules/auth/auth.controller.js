const authService = require('./auth.service');

function getEmailConfigStatus(req, res) {
  res.json({
    success: true,
    data: authService.getEmailConfigStatus(),
  });
}

async function testSmtp(req, res, next) {
  try {
    const result = await authService.testSmtpConnection({ testEmailRaw: req.body?.test_email });
    res.json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function requestRegisterOtp(req, res, next) {
  try {
    const result = await authService.requestRegistrationOtp(req.body);
    res.status(200).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function resendRegisterOtp(req, res, next) {
  try {
    const result = await authService.resendRegistrationOtp(req.body);
    res.status(200).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function verifyRegisterOtp(req, res, next) {
  try {
    const outcome = await authService.verifyOtpAndCreateUser({
      email: req.body.email,
      otpCode: req.body.otp_code,
    });
    res.status(201).json({
      success: true,
      message: 'Xác thực Gmail và đăng ký tài khoản thành công.',
      data: {
        user: outcome.user,
        token: outcome.token,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function register(req, res, next) {
  try {
    const outcome = await authService.registerWithOtp({
      email: req.body.email,
      otpCode: req.body.otp_code,
    });
    res.status(201).json({
      success: true,
      message: 'Xác thực Gmail và đăng ký tài khoản thành công.',
      data: {
        user: outcome.user,
        token: outcome.token,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const data = await authService.login({
      email: req.body.email,
      password: req.body.password,
    });
    res.json({
      success: true,
      message: 'Đăng nhập thành công.',
      data,
    });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    await authService.logout(req.user.id);
    res.json({ success: true, message: 'Đăng xuất thành công và đã thu hồi phiên đăng nhập.' });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    const data = await authService.getCurrentProfile(req.user);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function listAddresses(req, res, next) {
  try {
    const data = await authService.listAddresses(req.user.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createAddress(req, res, next) {
  try {
    const data = await authService.createAddress(req.user.id, req.body);
    res.status(201).json({ success: true, message: 'Đã lưu địa chỉ.', data });
  } catch (err) {
    next(err);
  }
}

async function updateAddress(req, res, next) {
  try {
    const data = await authService.updateAddress(req.user.id, req.params.id, req.body);
    res.json({ success: true, message: 'Đã cập nhật địa chỉ.', data });
  } catch (err) {
    next(err);
  }
}

async function deleteAddress(req, res, next) {
  try {
    const data = await authService.deleteAddress(req.user.id, req.params.id);
    res.json({ success: true, message: 'Đã xóa địa chỉ.', data });
  } catch (err) {
    next(err);
  }
}

async function updateProfile(req, res, next) {
  try {
    const data = await authService.updateProfile(req.user, req.body);
    res.json({
      success: true,
      message: 'Cập nhật hồ sơ thành công.',
      data,
    });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const data = await authService.changePassword(req.user, {
      current_password: req.body.current_password,
      new_password: req.body.new_password,
    });
    res.json({
      success: true,
      message: 'Đổi mật khẩu thành công. Các phiên đăng nhập cũ đã được thu hồi.',
      data,
    });
  } catch (err) {
    next(err);
  }
}

async function requestForgotPasswordOtp(req, res, next) {
  try {
    const result = await authService.requestForgotPasswordOtp(req.body);
    res.status(200).json({
      success: true,
      message: result.message,
      data: result.data,
    });
  } catch (err) {
    next(err);
  }
}

async function resetForgotPassword(req, res, next) {
  try {
    await authService.resetPasswordWithOtp({
      email: req.body.email,
      otp_code: req.body.otp_code,
      new_password: req.body.new_password,
    });
    res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công. Các phiên đăng nhập cũ đã được thu hồi, vui lòng đăng nhập lại.',
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getEmailConfigStatus,
  testSmtp,
  requestRegisterOtp,
  resendRegisterOtp,
  verifyRegisterOtp,
  register,
  login,
  logout,
  getMe,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  updateProfile,
  changePassword,
  requestForgotPasswordOtp,
  resetForgotPassword,
};
