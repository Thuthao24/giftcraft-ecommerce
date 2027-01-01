const db = require('../backend/src/config/db');
const env = require('../backend/src/config/env');

const CHUNK_SIZE = 200;

function chunkArray(items, size = CHUNK_SIZE) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function runChunked(tx, ids, buildSql) {
  let affected = 0;
  for (const chunk of chunkArray(ids)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const [res] = await tx.query(buildSql(placeholders), chunk);
    affected += Number(res.affectedRows || 0);
  }
  return affected;
}

async function cleanupSimulatedData({ silent = false } = {}) {
  db.initDb();

  const summary = await db.withTransaction(async (tx) => {
    const [simOrderRows] = await tx.query('SELECT id FROM orders WHERE is_simulated = 1');
    const simOrderIds = simOrderRows.map((r) => Number(r.id)).filter(Boolean);

    const counts = {
      simulated_orders_found: simOrderIds.length,
      deleted_order_gift_box_items: 0,
      deleted_order_gift_boxes: 0,
      deleted_order_combo_items: 0,
      deleted_order_combos: 0,
      deleted_order_items: 0,
      deleted_payments: 0,
      deleted_status_history: 0,
      deleted_reviews: 0,
      deleted_return_requests: 0,
      deleted_admin_notifications: 0,
      unlinked_user_vouchers: 0,
      unlinked_inventory_logs: 0,
      deleted_orders: 0,
      deleted_simulated_users: 0,
      preserved_simulated_users_with_real_orders: 0,
    };

    if (simOrderIds.length > 0) {
      // 1. Delete nested box & combo child rows first (FK ON DELETE RESTRICT)
      counts.deleted_order_gift_box_items = await runChunked(
        tx,
        simOrderIds,
        (ph) =>
          `DELETE FROM order_gift_box_items
           WHERE order_gift_box_id IN (SELECT id FROM order_gift_boxes WHERE order_id IN (${ph}))`
      );
      counts.deleted_order_gift_boxes = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM order_gift_boxes WHERE order_id IN (${ph})`
      );

      counts.deleted_order_combo_items = await runChunked(
        tx,
        simOrderIds,
        (ph) =>
          `DELETE FROM order_combo_items
           WHERE order_combo_id IN (SELECT id FROM order_combos WHERE order_id IN (${ph}))`
      );
      counts.deleted_order_combos = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM order_combos WHERE order_id IN (${ph})`
      );

      // 2. Delete direct order child rows
      counts.deleted_order_items = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM order_items WHERE order_id IN (${ph})`
      );
      counts.deleted_payments = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM payments WHERE order_id IN (${ph})`
      );
      counts.deleted_status_history = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM order_status_history WHERE order_id IN (${ph})`
      );
      counts.deleted_reviews = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM reviews WHERE order_id IN (${ph})`
      );
      counts.deleted_return_requests = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM return_requests WHERE order_id IN (${ph})`
      );
      counts.deleted_admin_notifications = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM admin_notifications WHERE order_id IN (${ph})`
      );

      // 3. Unlink nullable order references before deleting orders
      counts.unlinked_user_vouchers = await runChunked(
        tx,
        simOrderIds,
        (ph) => `UPDATE user_vouchers SET used_order_id = NULL WHERE used_order_id IN (${ph})`
      );
      counts.unlinked_inventory_logs = await runChunked(
        tx,
        simOrderIds,
        (ph) => `UPDATE inventory_logs SET ref_order_id = NULL WHERE ref_order_id IN (${ph})`
      );

      // 4. Delete simulated orders
      counts.deleted_orders = await runChunked(
        tx,
        simOrderIds,
        (ph) => `DELETE FROM orders WHERE id IN (${ph})`
      );
    }

    // 5. Find simulated users (never touch admin/staff or anyone with remaining real orders)
    const [allSimUsers] = await tx.query(
      `SELECT u.id,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS remaining_orders
       FROM users u
       WHERE u.email LIKE 'sim_user_%@giftcraft.demo' AND u.role = 'customer'`
    );

    const removableUserIds = [];
    for (const row of allSimUsers) {
      if (Number(row.remaining_orders || 0) === 0) {
        removableUserIds.push(Number(row.id));
      } else {
        counts.preserved_simulated_users_with_real_orders += 1;
      }
    }

    if (removableUserIds.length > 0) {
      counts.deleted_reviews += await runChunked(
        tx,
        removableUserIds,
        (ph) => `DELETE FROM reviews WHERE user_id IN (${ph})`
      );
      counts.deleted_return_requests += await runChunked(
        tx,
        removableUserIds,
        (ph) => `DELETE FROM return_requests WHERE user_id IN (${ph})`
      );
      await runChunked(
        tx,
        removableUserIds,
        (ph) => `UPDATE order_status_history SET changed_by = NULL WHERE changed_by IN (${ph})`
      );
      await runChunked(
        tx,
        removableUserIds,
        (ph) => `UPDATE inventory_logs SET actor_id = NULL WHERE actor_id IN (${ph})`
      );
      await runChunked(
        tx,
        removableUserIds,
        (ph) => `DELETE FROM carts WHERE user_id IN (${ph})`
      );
      await runChunked(
        tx,
        removableUserIds,
        (ph) => `DELETE FROM user_vouchers WHERE user_id IN (${ph})`
      );
      counts.deleted_simulated_users = await runChunked(
        tx,
        removableUserIds,
        (ph) => `DELETE FROM users WHERE id IN (${ph})`
      );
    }

    return counts;
  });

  if (!silent) {
    console.log(
      `Simulated data cleanup complete (${env.dbClient}${env.dbClient === 'mysql' ? `:${env.db.database}` : ''}):`,
      JSON.stringify(summary, null, 2)
    );
  }
  return summary;
}

if (require.main === module) {
  cleanupSimulatedData()
    .then(() => db.closeDb())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Simulated data cleanup failed:', err);
      process.exit(1);
    });
}

module.exports = { cleanupSimulatedData };
