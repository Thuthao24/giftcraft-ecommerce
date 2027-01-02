const paymentService = require('./payment.service');

async function vnpayReturn(req, res, next) {
  try {
    const outcome = await paymentService.processVnpayCallback(req.query);
    res.json({ success: true, data: outcome });
  } catch (err) {
    next(err);
  }
}

async function vnpayIpn(req, res) {
  const result = await paymentService.handleVnpayIpn(req.query);
  res.json(result);
}

function getVnpayMode(req, res) {
  const data = paymentService.getVnpayMode();
  res.json({ success: true, data });
}

async function getVnpaySession(req, res, next) {
  try {
    const data = await paymentService.getVnpaySession(req.params.txnRef, req.user);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function sandboxComplete(req, res, next) {
  try {
    const data = await paymentService.sandboxCompleteVnpay(req.body, req.user);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  vnpayReturn,
  vnpayIpn,
  getVnpayMode,
  getVnpaySession,
  sandboxComplete,
};
