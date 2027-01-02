const crmService = require('./crm.service');

async function listCustomers(req, res, next) {
  try {
    const { data, pagination } = await crmService.listCustomers(req.query);
    res.json({ success: true, data, pagination });
  } catch (err) {
    next(err);
  }
}

async function listCustomerOrders(req, res, next) {
  try {
    const data = await crmService.listCustomerOrders(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function setCustomerLock(req, res, next) {
  try {
    const result = await crmService.setCustomerLock(req.params.id, req.body.is_locked, req.user);
    res.json({ success: true, message: result.message });
  } catch (err) {
    next(err);
  }
}

async function listStaff(req, res, next) {
  try {
    const data = await crmService.listStaff();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function updateStaffRole(req, res, next) {
  try {
    const result = await crmService.updateStaffRole(req.body, req.user);
    res.json({ success: true, message: result.message });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listCustomers,
  listCustomerOrders,
  setCustomerLock,
  listStaff,
  updateStaffRole,
};
