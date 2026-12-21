const express = require('express');
const db = require('../../config/db');
const { requireAuth, requireRole } = require('../../middlewares/auth.middleware');
const { escapeCsvCell } = require('../../utils/sanitize');

const router = express.Router();

function buildDateFilter(from, to, dateExpr = 'o.created_at') {
  const conds = [];
  const params = [];
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(String(from))) {
    conds.push(`${dateExpr} >= ?`);
    params.push(`${from} 00:00:00`);
  }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(to))) {
    conds.push(`${dateExpr} <= ?`);
    params.push(`${to} 23:59:59`);
  }
  return {
    whereSql: conds.length ? `WHERE ${conds.join(' AND ')}` : '',
    andSql: conds.length ? `AND ${conds.join(' AND ')}` : '',
    params,
  };
}

// UC15 & UC24: Dashboard Analytics (AUD-01 Fixed: No Cartesian COGS multiplication, includes card/wrap COGS, signed gross profit, completion-date filtering)
router.get('/dashboard', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const dfCreated = buildDateFilter(from, to, 'o.created_at');
    const dfCompleted = buildDateFilter(from, to, 'COALESCE(o.completed_at, o.updated_at, o.created_at)');

    const [overallRows] = await db.query(
      `SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' AND o.status NOT IN ('CANCELLED','PAYMENT_FAILED','REFUNDED') THEN o.total_amount ELSE 0 END), 0) AS paid_amount,
        COALESCE(SUM(CASE WHEN o.status = 'REFUNDED' THEN o.total_amount ELSE 0 END), 0) AS refunded_amount,
        COUNT(CASE WHEN o.status IN ('PENDING_CONFIRMATION','PENDING_PAYMENT') THEN 1 END) AS pending_orders,
        COUNT(CASE WHEN o.status = 'CANCELLED' THEN 1 END) AS cancelled_orders
       FROM orders o ${dfCreated.whereSql}`,
      dfCreated.params
    );

    const [completedRows] = await db.query(
      `SELECT
        COUNT(*) AS completed_orders,
        COALESCE(SUM(o.total_amount), 0) AS realized_revenue,
        COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS net_product_revenue
       FROM orders o
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}`,
      dfCompleted.params
    );

    // 1. Single items COGS (prefers immutable purchase-time snapshot unit_cost_price)
    const [singleCogs] = await db.query(
      `SELECT COALESCE(SUM(oi.quantity * COALESCE(NULLIF(oi.unit_cost_price, 0), p.cost_price, 0)), 0) AS cogs
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}`,
      dfCompleted.params
    );

    // 2a. Custom gift box shell + card + wrap COGS (NO 1-to-N join with inner items -> eliminates Cartesian multiplication!)
    const [boxShellCogs] = await db.query(
      `SELECT COALESCE(SUM(
         ogb.quantity * (
           COALESCE(NULLIF(ogb.box_cost_price, 0), pb.cost_price, 0) +
           CASE WHEN ogb.card_product_id IS NOT NULL THEN COALESCE(NULLIF(ogb.card_cost_price, 0), pc.cost_price, 0) ELSE 0 END +
           CASE WHEN ogb.wrap_product_id IS NOT NULL THEN COALESCE(NULLIF(ogb.wrap_cost_price, 0), pw.cost_price, 0) ELSE 0 END
         )
       ), 0) AS cogs
       FROM order_gift_boxes ogb
       JOIN orders o ON ogb.order_id = o.id
       LEFT JOIN products pb ON ogb.box_product_id = pb.id
       LEFT JOIN products pc ON ogb.card_product_id = pc.id
       LEFT JOIN products pw ON ogb.wrap_product_id = pw.id
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}`,
      dfCompleted.params
    );

    // 2b. Custom gift box inner items COGS (independent query)
    const [boxInnerCogs] = await db.query(
      `SELECT COALESCE(SUM(ogbi.quantity * ogb.quantity * COALESCE(NULLIF(ogbi.unit_cost_price, 0), p.cost_price, 0)), 0) AS cogs
       FROM order_gift_box_items ogbi
       JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
       JOIN orders o ON ogb.order_id = o.id
       LEFT JOIN products p ON ogbi.product_id = p.id
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}`,
      dfCompleted.params
    );

    // 3. Curated combos COGS (prefers immutable snapshot order_combo_items, fallback to combo_items for legacy rows)
    const [comboSnapshotCogs] = await db.query(
      `SELECT COALESCE(SUM(oci.quantity * oc.quantity * COALESCE(NULLIF(oci.unit_cost_price, 0), p.cost_price, 0)), 0) AS cogs
       FROM order_combo_items oci
       JOIN order_combos oc ON oci.order_combo_id = oc.id
       JOIN orders o ON oc.order_id = o.id
       LEFT JOIN products p ON oci.product_id = p.id
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}`,
      dfCompleted.params
    );
    const [comboLegacyCogs] = await db.query(
      `SELECT COALESCE(SUM(ci.quantity * oc.quantity * p.cost_price), 0) AS cogs
       FROM order_combos oc
       JOIN orders o ON oc.order_id = o.id
       JOIN combo_items ci ON oc.combo_id = ci.combo_id
       JOIN products p ON ci.product_id = p.id
       WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}
         AND NOT EXISTS (SELECT 1 FROM order_combo_items oci WHERE oci.order_combo_id = oc.id)`,
      dfCompleted.params
    );

    const totalCogs =
      Number(singleCogs[0].cogs || 0) +
      Number(boxShellCogs[0].cogs || 0) +
      Number(boxInnerCogs[0].cogs || 0) +
      Number(comboSnapshotCogs[0].cogs || 0) +
      Number(comboLegacyCogs[0].cogs || 0);
    const netProductRev = Number(completedRows[0].net_product_revenue || 0);
    // Honest signed gross profit (negative values preserved so losses are never masked!)
    const grossProfit = netProductRev - totalCogs;

    const [byStatus] = await db.query(
      `SELECT o.status, COUNT(*) AS count, COALESCE(SUM(o.total_amount), 0) AS total_value
       FROM orders o ${dfCreated.whereSql} GROUP BY o.status`,
      dfCreated.params
    );

    // Unified Top Products across single items, gift box items, and combo item snapshots
    const [topProducts] = await db.query(
      `SELECT product_id, product_name, SUM(qty) AS total_sold, SUM(rev) AS revenue FROM (
         SELECT oi.product_id, oi.product_name, oi.quantity AS qty, oi.line_total AS rev
         FROM order_items oi JOIN orders o ON oi.order_id = o.id
         WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}
         UNION ALL
         SELECT ogbi.product_id, ogbi.product_name, (ogbi.quantity * ogb.quantity) AS qty, (ogbi.unit_price * ogbi.quantity * ogb.quantity) AS rev
         FROM order_gift_box_items ogbi
         JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
         JOIN orders o ON ogb.order_id = o.id
         WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}
         UNION ALL
         SELECT oci.product_id, oci.product_name, (oci.quantity * oc.quantity) AS qty, (oci.unit_price * oci.quantity * oc.quantity) AS rev
         FROM order_combo_items oci
         JOIN order_combos oc ON oci.order_combo_id = oc.id
         JOIN orders o ON oc.order_id = o.id
         WHERE o.status = 'COMPLETED' ${dfCompleted.andSql}
       ) AS combined
       GROUP BY product_id, product_name
       ORDER BY total_sold DESC
       LIMIT 8`,
      [...dfCompleted.params, ...dfCompleted.params, ...dfCompleted.params]
    );

    const [lowStock] = await db.query(
      'SELECT id, sku, name, stock, item_type, price FROM products WHERE is_active = 1 AND stock < 5 ORDER BY stock ASC'
    );

    res.json({
      success: true,
      data: {
        filter: { from: from || null, to: to || null },
        summary: {
          ...overallRows[0],
          completed_orders: Number(completedRows[0].completed_orders || 0),
          realized_revenue: Number(completedRows[0].realized_revenue || 0),
          net_product_revenue: netProductRev,
          estimated_cogs: totalCogs,
          gross_profit: grossProfit,
        },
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

// UC24: Low stock alerts (< threshold, default 5)
router.get('/low-stock', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const threshold = Math.max(1, Number(req.query.threshold || 5));
    const [rows] = await db.query(
      'SELECT id, sku, name, item_type, stock, price FROM products WHERE is_active = 1 AND stock < ? ORDER BY stock ASC',
      [threshold]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

// UC24: Export revenue & profit report as CSV (with optional ?from=&to= date range)
router.get('/export-csv', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const df = buildDateFilter(from, to, 'COALESCE(o.completed_at, o.created_at)');
    const [rows] = await db.query(
      `SELECT o.order_code, o.status, o.delivery_hub, o.payment_method, o.payment_status,
              o.subtotal, o.discount_amount, o.shipping_fee, o.total_amount,
              CASE WHEN o.status = 'COMPLETED' THEN (o.subtotal - o.discount_amount) ELSE 0 END AS realized_net_revenue,
              o.is_simulated, o.completed_at, o.created_at
       FROM orders o ${df.whereSql} ORDER BY o.id DESC`,
      df.params
    );
    const header =
      'OrderCode,Status,DeliveryHub,PaymentMethod,PaymentStatus,Subtotal,Discount,ShippingFee,TotalAmount,RealizedNetRevenue,IsSimulated,CompletedAt,CreatedAt';
    const lines = rows.map((r) =>
      [
        r.order_code,
        r.status,
        r.delivery_hub || 'Ho Chi Minh',
        r.payment_method,
        r.payment_status,
        r.subtotal,
        r.discount_amount,
        r.shipping_fee,
        r.total_amount,
        r.realized_net_revenue,
        r.is_simulated,
        r.completed_at || '',
        r.created_at,
      ]
        .map((v) => escapeCsvCell(v))
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="giftcraft-revenue-report.csv"');
    res.send('\uFEFF' + [header, ...lines].join('\n'));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
