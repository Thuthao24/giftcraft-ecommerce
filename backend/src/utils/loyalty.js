// Single source of truth for membership tiers (CRM + customer profile)
const VIP = { spent: 1000000, orders: 5 };
const LOYAL = { spent: 300000, orders: 2 };

function resolveTier(totalSpent, completedOrders) {
  if (totalSpent >= VIP.spent || completedOrders >= VIP.orders) return 'VIP';
  if (totalSpent >= LOYAL.spent || completedOrders >= LOYAL.orders) return 'Thân thiết';
  return 'Khách mới';
}

function buildLoyaltyStats(totalSpent, completedOrders) {
  const tier = resolveTier(totalSpent, completedOrders);
  const target = tier === 'VIP' ? null : tier === 'Thân thiết' ? VIP : LOYAL;
  return {
    completed_orders: completedOrders,
    total_spent: totalSpent,
    tier,
    next_tier: tier === 'VIP' ? null : tier === 'Thân thiết' ? 'VIP' : 'Thân thiết',
    amount_to_next_tier: target ? Math.max(0, target.spent - totalSpent) : 0,
    orders_to_next_tier: target ? Math.max(0, target.orders - completedOrders) : 0,
    progress_percent: target
      ? Math.min(100, Math.round(Math.max(totalSpent / target.spent, completedOrders / target.orders) * 100))
      : 100,
  };
}

module.exports = { VIP, LOYAL, resolveTier, buildLoyaltyStats };
