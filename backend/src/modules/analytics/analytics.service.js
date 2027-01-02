const { escapeCsvCell, vnDayToSqlUtc, dbTimeToMs } = require('../../utils/sanitize');
const analyticsRepository = require('./analytics.repository');

/**
 * COGS per COMPLETED order, from the purchase-time cost snapshots (current cost_price only as a fallback for legacy rows).
 * Each source is queried on its own so joining boxes with their inner items can never multiply the shell cost.
 */
async function loadCogsByOrder(filter) {
  const sourceRowSets = await analyticsRepository.getCogsRowsBySource(filter);
  const byOrder = new Map();
  for (const rows of sourceRowSets) {
    for (const r of rows) {
      byOrder.set(Number(r.order_id), (byOrder.get(Number(r.order_id)) || 0) + Number(r.cogs || 0));
    }
  }
  // Intact items put back on the shelf after a partial refund are not a cost of that sale
  const returned = await analyticsRepository.getRestockedReturnedOrders(filter);
  if (returned.length) {
    const products = await analyticsRepository.getAllProductCostPrices();
    const costOf = new Map(products.map((p) => [Number(p.id), Number(p.cost_price || 0)]));
    for (const r of returned) {
      const value = JSON.parse(r.restocked_items_json).reduce(
        (sum, it) => sum + (costOf.get(Number(it.product_id)) || 0) * Number(it.quantity),
        0
      );
      const id = Number(r.order_id);
      byOrder.set(id, Math.max(0, (byOrder.get(id) || 0) - value));
    }
  }
  return byOrder;
}

// Daily completed orders / net revenue in Vietnam calendar days, zero-filled, capped at the latest 92 days
function buildDailyTrend(rows, { from, to }) {
  const vnDay = (ms) => new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const byDay = new Map();
  for (const r of rows) {
    const day = vnDay(dbTimeToMs(r.basis_at));
    const entry = byDay.get(day) || { orders: 0, net_revenue: 0 };
    entry.orders += 1;
    entry.net_revenue += Number(r.net_revenue || 0);
    byDay.set(day, entry);
  }
  const today = vnDay(Date.now());
  const isDay = (v) => vnDayToSqlUtc(v) !== null;
  const end = isDay(to) && to < today ? to : today;
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const startMs = isDay(from) ? Date.parse(`${from}T00:00:00Z`) : endMs - 29 * 86400000;
  const trend = [];
  for (let ms = Math.max(startMs, endMs - 91 * 86400000); ms <= endMs; ms += 86400000) {
    const date = new Date(ms).toISOString().slice(0, 10);
    trend.push({ date, ...(byDay.get(date) || { orders: 0, net_revenue: 0 }) });
  }
  return trend;
}

function normalizeFilter(query = {}) {
  const { from, to } = query;
  const includeSimulated = String(query.include_simulated || '0') === '1';
  const dateBasis = String(query.date_basis || 'completed') === 'created' ? 'created' : 'completed';
  return { from, to, includeSimulated, dateBasis };
}

async function getDashboard(query) {
  const filter = normalizeFilter(query);
  const overall = await analyticsRepository.getOverallOrderStats(filter);
  const completed = await analyticsRepository.getCompletedOrderStats(filter);
  const keptShipping = await analyticsRepository.getKeptShippingOnReturns(filter);

  const cogsByOrder = await loadCogsByOrder(filter);
  const totalCogs = [...cogsByOrder.values()].reduce((sum, cogs) => sum + cogs, 0);
  const netProductRev = Number(completed.net_product_revenue || 0);
  const shippingCollected = Number(completed.shipping_collected || 0) + keptShipping;
  const shippingSubsidyTotal = Number(completed.shipping_subsidy_total || 0);
  const actualRefundedAmount = Number(overall.actual_refunded_amount || 0);
  const pendingRefundCount = Number(overall.pending_refund_count || 0);
  const pendingRefundAmount = Number(overall.pending_refund_amount || 0);
  // Honest signed gross profit deducting COGS and seller shipping subsidy (never clamped to 0!)
  const grossProfit = netProductRev - totalCogs - shippingSubsidyTotal;

  const byStatus = await analyticsRepository.getOrdersByStatus(filter);
  const topProducts = await analyticsRepository.getTopProducts(filter);
  const trendRows = await analyticsRepository.getCompletedTrendRows(filter);
  const channelMix = await analyticsRepository.getChannelMixStats(filter);

  const totalOrders = Number(overall.total_orders || 0);
  const completedOrders = Number(completed.completed_orders || 0);
  const returnedOrders = Number(overall.returned_orders || 0);
  const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

  const lowStock = await analyticsRepository.getLowStockProducts(null);

  return {
    filter: {
      from: filter.from || null,
      to: filter.to || null,
      date_basis: filter.dateBasis,
      include_simulated: filter.includeSimulated ? 1 : 0,
    },
    summary: {
      total_orders: totalOrders,
      paid_amount: Number(overall.paid_amount || 0) + keptShipping,
      refunded_amount: actualRefundedAmount,
      actual_refunded_amount: actualRefundedAmount,
      partial_refunded_amount: Number(overall.partial_refunded_amount || 0),
      pending_refund_count: pendingRefundCount,
      pending_refund_amount: pendingRefundAmount,
      pending_orders: Number(overall.pending_orders || 0),
      cancelled_orders: Number(overall.cancelled_orders || 0),
      completed_orders: completedOrders,
      realized_revenue: Number(completed.realized_revenue || 0) + keptShipping,
      kept_shipping_on_returns: keptShipping,
      net_product_revenue: netProductRev,
      shipping_collected: shippingCollected,
      shipping_subsidy_total: shippingSubsidyTotal,
      estimated_cogs: totalCogs,
      gross_profit: grossProfit,
      aov: completedOrders > 0 ? Math.round(netProductRev / completedOrders) : 0,
      cancel_rate: percent(Number(overall.cancelled_orders || 0), totalOrders),
      return_rate: percent(returnedOrders, completedOrders + returnedOrders),
    },
    daily_trend: buildDailyTrend(trendRows, { from: filter.from, to: filter.to }),
    channel_mix: channelMix,
    orders_by_status: byStatus,
    top_products: topProducts,
    low_stock_count: lowStock.length,
    low_stock_products: lowStock,
  };
}

async function getLowStock(thresholdParam) {
  if (thresholdParam !== undefined && String(thresholdParam).trim() !== '') {
    const threshold = Math.max(1, Number(thresholdParam || 5));
    return analyticsRepository.getLowStockProducts(threshold);
  }
  return analyticsRepository.getLowStockProducts(null);
}

async function exportRevenueCsv(query) {
  const filter = normalizeFilter(query);
  const rows = await analyticsRepository.getOrdersForCsvExport(filter);
  const cogsByOrder = await loadCogsByOrder(filter);
  const header =
    'OrderCode,Status,DeliveryHub,PaymentMethod,PaymentStatus,Subtotal,Discount,ShippingFee,ShippingSubsidy,TotalAmount,RealizedNetRevenue,Cogs,GrossProfit,RefundStatus,ActualRefundAmount,IsSimulated,CompletedAt,CreatedAt';
  const lines = rows.map((r) => {
    const cogs = cogsByOrder.get(Number(r.id)) || 0;
    const grossProfit = r.status === 'COMPLETED' ? Number(r.realized_net_revenue) - cogs - Number(r.shipping_subsidy) : 0;
    return [
      r.order_code,
      r.status,
      r.delivery_hub || 'Ho Chi Minh',
      r.payment_method,
      r.payment_status,
      r.subtotal,
      r.discount_amount,
      r.shipping_fee,
      r.shipping_subsidy,
      r.total_amount,
      r.realized_net_revenue,
      cogs,
      grossProfit,
      r.refund_status,
      r.actual_refund_amount,
      r.is_simulated,
      r.completed_at || '',
      r.created_at,
    ]
      .map((v) => escapeCsvCell(v))
      .join(',');
  });
  return '\uFEFF' + [header, ...lines].join('\n');
}

module.exports = {
  getDashboard,
  getLowStock,
  exportRevenueCsv,
};
