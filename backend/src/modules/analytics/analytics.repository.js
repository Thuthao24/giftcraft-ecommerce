const db = require('../../config/db');
const { vnDayToSqlUtc } = require('../../utils/sanitize');

// FIX-36: a partial refund lowers the sale by exactly that amount; anything above the goods' value comes off the delivery fee
const GOODS_VALUE = '(o.subtotal - o.discount_amount)';
const GOODS_REFUND = `(CASE WHEN o.partial_refund_amount > ${GOODS_VALUE} THEN ${GOODS_VALUE} ELSE o.partial_refund_amount END)`;
const NET_GOODS = `(${GOODS_VALUE} - ${GOODS_REFUND})`;

function resolveDateExpr(dateBasis) {
  return dateBasis === 'created'
    ? 'o.created_at'
    : 'COALESCE(o.completed_at, o.updated_at, o.created_at)';
}

function buildOrderFilter({ from, to, dateBasis = 'completed', includeSimulated = false } = {}) {
  const dateExpr = resolveDateExpr(dateBasis);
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
    dateExpr,
    whereSql: conds.length ? `WHERE ${conds.join(' AND ')}` : '',
    andSql: conds.length ? `AND ${conds.join(' AND ')}` : '',
    params,
  };
}

async function getCogsRowsBySource(filter, exec = db) {
  const df = buildOrderFilter(filter);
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
    `SELECT oc.order_id, SUM(oc.quantity * ${cost('oc.card_cost_price', 'p.cost_price')}) AS cogs
     FROM order_combos oc JOIN orders o ON oc.order_id = o.id JOIN products p ON oc.card_product_id = p.id
     WHERE ${completed} GROUP BY oc.order_id`,
    // Legacy combos sold before component snapshots existed
    `SELECT oc.order_id, SUM(ci.quantity * oc.quantity * p.cost_price) AS cogs
     FROM order_combos oc JOIN orders o ON oc.order_id = o.id
     JOIN combo_items ci ON oc.combo_id = ci.combo_id JOIN products p ON ci.product_id = p.id
     WHERE ${completed} AND NOT EXISTS (SELECT 1 FROM order_combo_items oci WHERE oci.order_combo_id = oc.id)
     GROUP BY oc.order_id`,
  ];
  const results = [];
  for (const sql of sources) {
    const [rows] = await exec.query(sql, df.params);
    results.push(rows);
  }
  return results;
}

async function getRestockedReturnedOrders(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const completed = `o.status = 'COMPLETED' ${df.andSql}`;
  const [rows] = await exec.query(
    `SELECT rr.order_id, rr.restocked_items_json FROM return_requests rr JOIN orders o ON rr.order_id = o.id
     WHERE ${completed} AND rr.restocked = 1 AND rr.restocked_items_json IS NOT NULL`,
    df.params
  );
  return rows;
}

async function getAllProductCostPrices(exec = db) {
  const [rows] = await exec.query('SELECT id, cost_price FROM products');
  return rows;
}

async function getOverallOrderStats(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT
      COUNT(*) AS total_orders,
      COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' AND o.status NOT IN ('CANCELLED','PAYMENT_FAILED','REFUNDED','DELIVERY_FAILED') THEN o.total_amount - o.partial_refund_amount ELSE 0 END), 0) AS paid_amount,
      COALESCE(SUM(CASE WHEN o.refund_status = 'REFUNDED' OR o.status = 'REFUNDED' THEN COALESCE(NULLIF(o.refund_amount_actual, 0), o.total_amount) ELSE o.refund_amount_actual END), 0) + COALESCE(SUM(o.partial_refund_amount), 0) AS actual_refunded_amount,
      COALESCE(SUM(o.partial_refund_amount), 0) AS partial_refunded_amount,
      COUNT(CASE WHEN o.refund_status = 'PENDING_REFUND' THEN 1 END) AS pending_refund_count,
      COALESCE(SUM(CASE WHEN o.refund_status = 'PENDING_REFUND' THEN o.total_amount ELSE 0 END), 0) AS pending_refund_amount,
      COUNT(CASE WHEN o.status IN ('PENDING_CONFIRMATION','PENDING_PAYMENT') THEN 1 END) AS pending_orders,
      COUNT(CASE WHEN o.status = 'CANCELLED' THEN 1 END) AS cancelled_orders,
      COUNT(CASE WHEN o.status IN ('RETURN_REQUESTED','REFUNDING','REFUNDED') THEN 1 END) AS returned_orders
     FROM orders o ${df.whereSql}`,
    df.params
  );
  return rows[0];
}

async function getCompletedOrderStats(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT
      COUNT(CASE WHEN o.replacement_for_order_id IS NULL THEN 1 END) AS completed_orders,
      COALESCE(SUM(o.total_amount - o.partial_refund_amount), 0) AS realized_revenue,
      COALESCE(SUM(${NET_GOODS}), 0) AS net_product_revenue,
      COALESCE(SUM(o.shipping_fee - (o.partial_refund_amount - ${GOODS_REFUND})), 0) AS shipping_collected,
      COALESCE(SUM(COALESCE(o.shipping_subsidy, 0)), 0) AS shipping_subsidy_total
     FROM orders o
     WHERE o.status = 'COMPLETED' ${df.andSql}`,
    df.params
  );
  return rows[0];
}

async function getKeptShippingOnReturns(filter, exec = db) {
  const df = buildOrderFilter(filter);
  // FIX-73: when all goods come back but the delivery fee is kept, the sale is gone and only that fee stays with the shop
  const [rows] = await exec.query(
    `SELECT COALESCE(SUM(o.total_amount - rr.refund_amount), 0) AS kept_shipping
     FROM orders o JOIN return_requests rr ON rr.order_id = o.id AND rr.status = 'REFUNDED'
     WHERE o.status = 'REFUNDED' AND rr.refund_amount > 0 AND rr.refund_amount < o.total_amount ${df.andSql}`,
    df.params
  );
  return Number(rows[0].kept_shipping || 0);
}

async function getOrdersByStatus(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT o.status, COUNT(*) AS count, COALESCE(SUM(o.total_amount), 0) AS total_value
     FROM orders o ${df.whereSql} GROUP BY o.status`,
    df.params
  );
  return rows;
}

async function getTopProducts(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT product_id, product_name, SUM(qty) AS total_sold, SUM(rev) AS revenue FROM (
       SELECT oi.product_id, oi.product_name, oi.quantity AS qty, oi.line_total AS rev
       FROM order_items oi JOIN orders o ON oi.order_id = o.id
       WHERE o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL ${df.andSql}
       UNION ALL
       SELECT ogbi.product_id, ogbi.product_name, (ogbi.quantity * ogb.quantity) AS qty, (ogbi.unit_price * ogbi.quantity * ogb.quantity) AS rev
       FROM order_gift_box_items ogbi
       JOIN order_gift_boxes ogb ON ogbi.order_gift_box_id = ogb.id
       JOIN orders o ON ogb.order_id = o.id
       WHERE o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL ${df.andSql}
       UNION ALL
       SELECT oci.product_id, oci.product_name, (oci.quantity * oc.quantity) AS qty, (oci.unit_price * oci.quantity * oc.quantity) AS rev
       FROM order_combo_items oci
       JOIN order_combos oc ON oci.order_combo_id = oc.id
       JOIN orders o ON oc.order_id = o.id
       WHERE o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL ${df.andSql}
     ) AS combined
     GROUP BY product_id, product_name
     ORDER BY total_sold DESC
     LIMIT 8`,
    [...df.params, ...df.params, ...df.params]
  );
  return rows;
}

async function getCompletedTrendRows(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT ${df.dateExpr} AS basis_at, ${NET_GOODS} AS net_revenue
     FROM orders o WHERE o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL ${df.andSql}`,
    df.params
  );
  return rows;
}

async function getChannelMixStats(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const queryChannel = async (sql) => {
    const [rows] = await exec.query(
      `${sql} WHERE o.status = 'COMPLETED' AND o.replacement_for_order_id IS NULL ${df.andSql}`,
      df.params
    );
    return { quantity: Number(rows[0].qty || 0), revenue: Number(rows[0].revenue || 0) };
  };
  return {
    single: await queryChannel('SELECT SUM(x.quantity) AS qty, SUM(x.line_total) AS revenue FROM order_items x JOIN orders o ON x.order_id = o.id'),
    custom_box: await queryChannel(
      'SELECT SUM(x.quantity) AS qty, SUM(x.total_box_price * x.quantity) AS revenue FROM order_gift_boxes x JOIN orders o ON x.order_id = o.id'
    ),
    combo: await queryChannel('SELECT SUM(x.quantity) AS qty, SUM(x.line_total) AS revenue FROM order_combos x JOIN orders o ON x.order_id = o.id'),
  };
}

async function getLowStockProducts(threshold = null, exec = db) {
  if (threshold !== null) {
    const [rows] = await exec.query(
      'SELECT id, sku, name, item_type, stock, COALESCE(low_stock_threshold, 5) AS low_stock_threshold, price FROM products WHERE is_active = 1 AND stock < ? ORDER BY stock ASC',
      [threshold]
    );
    return rows;
  }
  const [rows] = await exec.query(
    `SELECT id, sku, name, stock, COALESCE(low_stock_threshold, 5) AS low_stock_threshold, item_type, price
     FROM products
     WHERE is_active = 1 AND stock <= COALESCE(low_stock_threshold, 5)
     ORDER BY stock ASC`
  );
  return rows;
}

async function getOrdersForCsvExport(filter, exec = db) {
  const df = buildOrderFilter(filter);
  const [rows] = await exec.query(
    `SELECT o.id, o.order_code, o.status, o.delivery_hub, o.payment_method, o.payment_status,
            o.subtotal, o.discount_amount, o.shipping_fee, COALESCE(o.shipping_subsidy, 0) AS shipping_subsidy, o.total_amount,
            CASE WHEN o.status = 'COMPLETED' THEN ${NET_GOODS} ELSE 0 END AS realized_net_revenue,
            COALESCE(o.refund_status, 'NONE') AS refund_status,
            CASE WHEN o.refund_status = 'REFUNDED' OR o.status = 'REFUNDED' THEN COALESCE(NULLIF(o.refund_amount_actual, 0), o.total_amount) ELSE o.refund_amount_actual END + o.partial_refund_amount AS actual_refund_amount,
            o.is_simulated, o.completed_at, o.created_at
     FROM orders o ${df.whereSql} ORDER BY o.id DESC`,
    df.params
  );
  return rows;
}

module.exports = {
  getCogsRowsBySource,
  getRestockedReturnedOrders,
  getAllProductCostPrices,
  getOverallOrderStats,
  getCompletedOrderStats,
  getKeptShippingOnReturns,
  getOrdersByStatus,
  getTopProducts,
  getCompletedTrendRows,
  getChannelMixStats,
  getLowStockProducts,
  getOrdersForCsvExport,
};
