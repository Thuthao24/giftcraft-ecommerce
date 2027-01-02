const { AppError } = require('../../middlewares/error.middleware');
const { parsePositiveInt } = require('../../utils/sanitize');
const { resolveTier } = require('../../utils/loyalty');
const { logAdminAudit } = require('../../utils/auditLog');
const crmRepository = require('./crm.repository');

const VALID_TIERS = new Set(Object.keys(crmRepository.TIER_CONDITIONS));

async function listCustomers(query = {}) {
  const includeSimulated = String(query.include_simulated || '0') === '1';
  const q = String(query.q || '').trim().toLowerCase();
  const tier = String(query.tier || '').trim();
  if (tier && !VALID_TIERS.has(tier)) {
    throw new AppError(400, 'Hạng khách hàng không hợp lệ.');
  }

  const limit = Math.min(Math.max(Math.trunc(Number(query.limit) || 20), 1), 200);
  const page = Math.max(Math.trunc(Number(query.page) || 1), 1);
  const offset = (page - 1) * limit;

  const { rows, total } = await crmRepository.findCustomers({
    includeSimulated,
    q,
    tier,
    limit,
    offset,
  });

  return {
    data: rows.map((r) => {
      const spent = Number(r.total_spent);
      const count = Number(r.completed_orders);
      return { ...r, total_spent: spent, completed_orders: count, tier: resolveTier(spent, count) };
    }),
    pagination: { total, page, limit, total_pages: Math.ceil(total / limit) },
  };
}

async function listCustomerOrders(rawCustomerId) {
  const customerId = parsePositiveInt(rawCustomerId, 'ID khách hàng');
  return crmRepository.findCustomerOrders(customerId);
}

async function setCustomerLock(rawCustomerId, rawIsLocked, actor) {
  const customerId = parsePositiveInt(rawCustomerId, 'ID khách hàng');
  const isLocked = rawIsLocked ? 1 : 0;
  const target = await crmRepository.findCustomerById(customerId);
  if (!target) throw new AppError(404, 'Không tìm thấy tài khoản khách hàng.');

  await crmRepository.updateCustomerLock(customerId, isLocked);
  await logAdminAudit({
    actor,
    action: isLocked ? 'CUSTOMER_LOCK' : 'CUSTOMER_UNLOCK',
    entityType: 'user',
    entityId: customerId,
    summary: `${isLocked ? 'Khóa' : 'Mở khóa'} tài khoản khách hàng ${target.email}`,
    before: { is_locked: Number(target.is_locked) },
    after: { is_locked: isLocked },
  });

  return {
    message: isLocked ? 'Đã khóa tài khoản khách hàng.' : 'Đã mở khóa tài khoản.',
  };
}

async function listStaff() {
  return crmRepository.findStaffList();
}

async function updateStaffRole(body = {}, actor) {
  const email = String(body.email || '').trim().toLowerCase();
  const role = body.role;
  if (!email || !['customer', 'staff'].includes(role)) {
    throw new AppError(400, 'Vui lòng nhập email tài khoản và vai trò hợp lệ (customer hoặc staff).');
  }
  const target = await crmRepository.findCustomerOrStaffByEmail(email);
  if (!target) throw new AppError(404, 'Không tìm thấy tài khoản khách/nhân viên với email này.');

  // token_version++ forces a fresh login so the new role applies everywhere at once
  await crmRepository.updateUserRole(target.id, role);
  await logAdminAudit({
    actor,
    action: role === 'staff' ? 'STAFF_ROLE_GRANT' : 'STAFF_ROLE_REVOKE',
    entityType: 'user',
    entityId: target.id,
    summary: `${role === 'staff' ? 'Cấp quyền Nhân viên' : 'Gỡ quyền Nhân viên'} cho ${target.email}`,
    before: { role: target.role },
    after: { role },
  });

  return {
    message: role === 'staff' ? 'Đã cấp quyền Nhân viên đóng gói.' : 'Đã gỡ quyền nhân viên.',
  };
}

module.exports = {
  listCustomers,
  listCustomerOrders,
  setCustomerLock,
  listStaff,
  updateStaffRole,
};
