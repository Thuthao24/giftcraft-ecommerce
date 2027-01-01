const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { escapeCsvCell, vnDayToSqlUtc, dbTimeToMs } = require('../../utils/sanitize');

const router = express.Router();

function buildOrderFilter({ from, to, dateExpr = 'o.created_at', includeSimulated = false } = {}) {
  const conds = [];
  const params = [];
  if (!includeSimulated) {
    conds.push('o.is_simulated = 0');
  }
  // Admin picks calendar days in Vietnam time; the database stores UTC
  const fromUtc = vnDayToSqlUtc(from);
  const toUtc = vnDayToSqlUtc(to, true);
  if (fromUtc) {
    conds.push(`${dateExpr} >= ?`);
    params.push(fromUtc);
  }
  if (toUtc) {
    conds.push(`${dateExpr} <= ?`);
    params.push(toUtc);
  }
  return {
    whereSql: conds.length ? `WHERE ${conds.join(' AND ')}` : '',
    andSql: conds.length ? `AND ${conds.join(' AND ')}` : '',
    params,
  };
}

/**
 * COGS per COMPLETED order, from the purchase-time cost snapshots (current cost_price only as a fallback for legacy rows).
 * Each source is queried on its own so joining boxes with their inner items can never multiply the shell cost.
 */
async function loadCogsByOrder(df) {
  const completed = `o.status = 'COMPLETED' ${df.andSql}`;
  const cost = (snapshot, current) => `COALESCE(NULLIF(${snapshot}, 0), ${current}, 0)`;
  const sources = [
    `SELECT oi.order_id, SUM(oi.quantity * ${cost('oi.unit_cost_price', 'p.cost_price')}) AS cogs
     FROM order_items oi JOIN orders o ON oi.order_id = o.id LEFT JOIN products p ON oi.product_id = p.id
     WHERE ${completed} GROUP BY oi.order_id`,
    `SELECT ogb.order_id, SUM(ogb.quantity * (
         ${cost('ogb.box_cost_price', 'pb.cost_price')} +
         CASE WHEN ogb.card_product_id IS NOT NULL THEN ${cost('ogb.card_cost_price', 'pc.cost_price')} ELSE 0 END +
         CASE WHEN ogb.wrap_product_id IS NOT NULL THEN ${cost('ogb.wrap_cost_price', 'pw.cost_price')} ELSE 0 END)) AS cogs
     FROM order_gift_boxes ogb JOIN orders o ON ogb.order_id = o.id
     LEFT JOIN products pb ON ogb.box_product_id = pb.id
     LEFT JOIN products pc ON ogb.card_product_id = pc.id
     LEFT JOIN products pw ON ogb.wrap_product_id = pw.id
     WHERE ${completed} GROUP BY ogb.order_id`,
    `SELECT ogb.order_id, SUM(ogbi.quantity * ogb.quantity * ${cost('ogbi.unit_cost_price', 'p.cost_price')}) AS cogs
     FROM order_gift_box_items ogbi JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
     JOIN orders o ON ogb.order_id = o.id LEFT JOIN products p ON ogbi.product_id = p.id
     WHERE ${completed} GROUP BY ogb.order_id`,
    `SELECT oc.order_id, SUM(oci.quantity * oc.quantity * ${cost('oci.unit_cost_price', 'p.cost_price')}) AS cogs
     FROM order_combo_items oci JOIN order_combos oc ON oci.order_combo_id = oc.id
     JOIN orders o ON oc.order_id = o.id LEFT JOIN products p ON oci.product_id = p.id
     WHERE ${completed} GROUP BY oc.order_id`,
    // Legacy combos sold before component snapshots existed
    `SELECT oc.order_id, SUM(ci.quantity * oc.quantity * p.cost_price) AS cogs
     FROM order_combos oc JOIN orders o ON oc.order_id = o.id
     JOIN combo_items ci ON oc.combo_id = ci.combo_id JOIN products p ON ci.product_id = p.id
     WHERE ${completed} AND NOT EXISTS (SELECT 1 FROM order_combo_items oci WHERE oci.order_combo_id = oc.id)
     GROUP BY oc.order_id`,
  ];
  const byOrder = new Map();
  for (const sql of sources) {
    const [rows] = await db.query(sql, df.params);
    for (const r of rows) byOrder.set(Number(r.order_id), (byOrder.get(Number(r.order_id)) || 0) + Number(r.cogs || 0));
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

// UC15 & UC24: Dashboard Analytics (FIX-01 real-data isolation, FIX-10 unified date basis, shipping subsidy, actual & pending refunds, per-product low-stock threshold)
router.get('/dashboard', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const includeSimulated = String(req.query.include_simulated || '0') === '1';
    const dateBasis = String(req.query.date_basis || 'completed') === 'created' ? 'created' : 'completed';
    const dateExpr =
      dateBasis === 'created'
        ? 'o.created_at'
        : 'COALESCE(o.completed_at, o.updated_at, o.created_at)';

    const df = buildOrderFilter({ from, to, dateExpr, includeSimulated });

    const [overallRows] = await db.query(
      `SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' AND o.status NOT IN ('CANCELLED','PAYMENT_FAILED','REFUNDED','DELIVERY_FAILED') AND COALESCE(o.refund_status, 'NONE') = 'NONE' THEN o.total_amount ELSE 0 END), 0) AS paid_amount,
        COALESCE(SUM(CASE WHEN o.refund_status = 'REFUNDED' OR o.status = 'REFUNDED' THEN COALESCE(NULLIF(o.refund_amount_actual, 0), o.total_amount) ELSE 0 END), 0) AS actual_refunded_amount,
        COUNT(CASE WHEN o.refund_status = 'PENDING_REFUND' THEN 1 END) AS pending_refund_count,
        COALESCE(SUM(CASE WHEN o.refund_status = 'PENDING_REFUND' THEN o.total_amount ELSE 0 END), 0) AS pending_refund_amount,
        COUNT(CASE WHEN o.status IN ('PENDING_CONFIRMATION','PENDING_PAYMENT') THEN 1 END) AS pending_orders,
        COUNT(CASE WHEN o.status = 'CANCELLED' THEN 1 END) AS cancelled_orders,
        COUNT(CASE WHEN o.status IN ('RETURN_REQUESTED','REFUNDING','REFUNDED') THEN 1 END) AS returned_orders
       FROM orders o ${df.whereSql}`,
      df.params
    );

    const [completedRows] = await db.query(
      `SELECT
        COUNT(*) AS completed_orders,
        COALESCE(SUM(o.total_amount), 0) AS realized_revenue,
        COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS net_product_revenue,
        COALESCE(SUM(o.shipping_fee), 0) AS shipping_collected,
        COALESCE(SUM(COALESCE(o.shipping_subsidy, 0)), 0) AS shipping_subsidy_total
       FROM orders o
       WHERE o.status = 'COMPLETED' ${df.andSql}`,
      df.params
    );

    const cogsByOrder = await loadCogsByOrder(df);
    const totalCogs = [...cogsByOrder.values()].reduce((sum, cogs) => sum + cogs, 0);
    const netProductRev = Number(completedRows[0].net_product_revenue || 0);
    const shippingCollected = Number(completedRows[0].shipping_collected || 0);
    const shippingSubsidyTotal = Number(completedRows[0].shipping_subsidy_total || 0);
    const actualRefundedAmount = Number(overallRows[0].actual_refunded_amount || 0);
    const pendingRefundCount = Number(overallRows[0].pending_refund_count || 0);
    const pendingRefundAmount = Number(overallRows[0].pending_refund_amount || 0);
    // Honest signed gross profit deducting COGS and seller shipping subsidy (never clamped to 0!)
    const grossProfit = netProductRev - totalCogs - shippingSubsidyTotal;

    const [byStatus] = await db.query(
      `SELECT o.status, COUNT(*) AS count, COALESCE(SUM(o.total_amount), 0) AS total_value
       FROM orders o ${df.whereSql} GROUP BY o.status`,
      df.params
    );

    // Unified Top Products across single items, gift box items, and combo item snapshots
    const [topProducts] = await db.query(
      `SELECT product_id, product_name, SUM(qty) AS total_sold, SUM(rev) AS revenue FROM (
         SELECT oi.product_id, oi.product_name, oi.quantity AS qty, oi.line_total AS rev
         FROM order_items oi JOIN orders o ON oi.order_id = o.id
         WHERE o.status = 'COMPLETED' ${df.andSql}
         UNION ALL
         SELECT ogbi.product_id, ogbi.product_name, (ogbi.quantity * ogb.quantity) AS qty, (ogbi.unit_price * ogbi.quantity * ogb.quantity) AS rev
         FROM order_gift_box_items ogbi
         JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
         JOIN orders o ON ogb.order_id = o.id
         WHERE o.status = 'COMPLETED' ${df.andSql}
         UNION ALL
         SELECT oci.product_id, oci.product_name, (oci.quantity * oc.quantity) AS qty, (oci.unit_price * oci.quantity * oc.quantity) AS rev
         FROM order_combo_items oci
         JOIN order_combos oc ON oci.order_combo_id = oc.id
         JOIN orders o ON oc.order_id = o.id
         WHERE o.status = 'COMPLETED' ${df.andSql}
       ) AS combined
       GROUP BY product_id, product_name
       ORDER BY total_sold DESC
       LIMIT 8`,
      [...df.params, ...df.params, ...df.params]
    );

    const [trendRows] = await db.query(
      `SELECT ${dateExpr} AS basis_at, (o.subtotal - o.discount_amount) AS net_revenue
       FROM orders o WHERE o.status = 'COMPLETED' ${df.andSql}`,
      df.params
    );
    const channel = async (sql) => {
      const [rows] = await db.query(`${sql} WHERE o.status = 'COMPLETED' ${df.andSql}`, df.params);
      return { quantity: Number(rows[0].qty || 0), revenue: Number(rows[0].revenue || 0) };
    };
    const channelMix = {
      single: await channel('SELECT SUM(x.quantity) AS qty, SUM(x.line_total) AS revenue FROM order_items x JOIN orders o ON x.order_id = o.id'),
      custom_box: await channel(
        'SELECT SUM(x.quantity) AS qty, SUM(x.total_box_price * x.quantity) AS revenue FROM order_gift_boxes x JOIN orders o ON x.order_id = o.id'
      ),
      combo: await channel('SELECT SUM(x.quantity) AS qty, SUM(x.line_total) AS revenue FROM order_combos x JOIN orders o ON x.order_id = o.id'),
    };
    const totalOrders = Number(overallRows[0].total_orders || 0);
    const completedOrders = Number(completedRows[0].completed_orders || 0);
    const returnedOrders = Number(overallRows[0].returned_orders || 0);
    const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

    const [lowStock] = await db.query(
      `SELECT id, sku, name, stock, COALESCE(low_stock_threshold, 5) AS low_stock_threshold, item_type, price
       FROM products
       WHERE is_active = 1 AND stock <= COALESCE(low_stock_threshold, 5)
       ORDER BY stock ASC`
    );

    res.json({
      success: true,
      data: {
        filter: {
          from: from || null,
          to: to || null,
          date_basis: dateBasis,
          include_simulated: includeSimulated ? 1 : 0,
        },
        summary: {
          total_orders: Number(overallRows[0].total_orders || 0),
          paid_amount: Number(overallRows[0].paid_amount || 0),
          refunded_amount: actualRefundedAmount,
          actual_refunded_amount: actualRefundedAmount,
          pending_refund_count: pendingRefundCount,
          pending_refund_amount: pendingRefundAmount,
          pending_orders: Number(overallRows[0].pending_orders || 0),
          cancelled_orders: Number(overallRows[0].cancelled_orders || 0),
          completed_orders: Number(completedRows[0].completed_orders || 0),
          realized_revenue: Number(completedRows[0].realized_revenue || 0),
          net_product_revenue: netProductRev,
          shipping_collected: shippingCollected,
          shipping_subsidy_total: shippingSubsidyTotal,
          estimated_cogs: totalCogs,
          gross_profit: grossProfit,
          aov: completedOrders > 0 ? Math.round(netProductRev / completedOrders) : 0,
          cancel_rate: percent(Number(overallRows[0].cancelled_orders || 0), totalOrders),
          return_rate: percent(returnedOrders, completedOrders + returnedOrders),
        },
        daily_trend: buildDailyTrend(trendRows, { from, to }),
        channel_mix: channelMix,
        orders_by_status: byStatus,
        top_products: topProducts,
        low_stock_count: lowStock.length,
        low_stock_products: lowStock,
      },
    });
  } catch (err) {
    next(err);
  }
});

// UC24: Low stock alerts (uses per-product low_stock_threshold by default, or explicit ?threshold=)
router.get('/low-stock', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (req.query.threshold !== undefined && String(req.query.threshold).trim() !== '') {
      const threshold = Math.max(1, Number(req.query.threshold || 5));
      const [rows] = await db.query(
        'SELECT id, sku, name, item_type, stock, COALESCE(low_stock_threshold, 5) AS low_stock_threshold, price FROM products WHERE is_active = 1 AND stock < ? ORDER BY stock ASC',
        [threshold]
      );
      return res.json({ success: true, data: rows });
    }
    const [rows] = await db.query(
      'SELECT id, sku, name, item_type, stock, COALESCE(low_stock_threshold, 5) AS low_stock_threshold, price FROM products WHERE is_active = 1 AND stock <= COALESCE(low_stock_threshold, 5) ORDER BY stock ASC'
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC24: Export revenue & profit report as CSV (respects include_simulated=0 default, date_basis & from/to)
router.get('/export-csv', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const includeSimulated = String(req.query.include_simulated || '0') === '1';
    const dateBasis = String(req.query.date_basis || 'completed') === 'created' ? 'created' : 'completed';
    const dateExpr =
      dateBasis === 'created'
        ? 'o.created_at'
        : 'COALESCE(o.completed_at, o.updated_at, o.created_at)';
    const df = buildOrderFilter({ from, to, dateExpr, includeSimulated });

    const [rows] = await db.query(
      `SELECT o.id, o.order_code, o.status, o.delivery_hub, o.payment_method, o.payment_status,
              o.subtotal, o.discount_amount, o.shipping_fee, COALESCE(o.shipping_subsidy, 0) AS shipping_subsidy, o.total_amount,
              CASE WHEN o.status = 'COMPLETED' THEN (o.subtotal - o.discount_amount) ELSE 0 END AS realized_net_revenue,
              COALESCE(o.refund_status, 'NONE') AS refund_status,
              CASE WHEN o.refund_status = 'REFUNDED' OR o.status = 'REFUNDED' THEN COALESCE(NULLIF(o.refund_amount_actual, 0), o.total_amount) ELSE 0 END AS actual_refund_amount,
              o.is_simulated, o.completed_at, o.created_at
       FROM orders o ${df.whereSql} ORDER BY o.id DESC`,
      df.params
    );
    const cogsByOrder = await loadCogsByOrder(df);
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
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="giftcraft-revenue-report.csv"');
    res.send('\uFEFF' + [header, ...lines].join('\n'));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
