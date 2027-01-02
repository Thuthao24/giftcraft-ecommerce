const db = require('../../config/db');

async function findActiveMethodById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM shipping_methods WHERE id = ? AND is_active = 1', [id]);
  return rows[0] || null;
}

async function findFirstActiveMethodForZone(zone, exec = db) {
  const [rows] = await exec.query(
    "SELECT * FROM shipping_methods WHERE is_active = 1 AND (zone = ? OR zone = 'all') ORDER BY id ASC LIMIT 1",
    [zone]
  );
  return rows[0] || null;
}

async function findActiveMethodsByZone(zone, exec = db) {
  const [rows] = await exec.query(
    "SELECT * FROM shipping_methods WHERE is_active = 1 AND (zone = ? OR zone = 'all') ORDER BY id ASC",
    [zone]
  );
  return rows;
}

async function findAllActiveMethods(exec = db) {
  const [rows] = await exec.query('SELECT * FROM shipping_methods WHERE is_active = 1 ORDER BY id ASC');
  return rows;
}

async function findAllMethods(exec = db) {
  const [rows] = await exec.query('SELECT * FROM shipping_methods ORDER BY id ASC');
  return rows;
}

async function findMethodById(id, exec = db) {
  const [rows] = await exec.query('SELECT * FROM shipping_methods WHERE id = ?', [id]);
  return rows[0] || null;
}

async function createMethod(
  { code, name, zone, fee, free_shipping_threshold, max_freeship_discount, estimated_days },
  exec = db
) {
  const [resDb] = await exec.query(
    'INSERT INTO shipping_methods (code, name, zone, fee, free_shipping_threshold, max_freeship_discount, estimated_days, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
    [code, name, zone, fee, free_shipping_threshold, max_freeship_discount, estimated_days]
  );
  return resDb.insertId;
}

async function updateMethod(
  id,
  { name, fee, free_shipping_threshold, max_freeship_discount, estimated_days, is_active },
  exec = db
) {
  await exec.query(
    'UPDATE shipping_methods SET name = ?, fee = ?, free_shipping_threshold = ?, max_freeship_discount = ?, estimated_days = ?, is_active = ? WHERE id = ?',
    [name, fee, free_shipping_threshold, max_freeship_discount, estimated_days, is_active, id]
  );
}

module.exports = {
  findActiveMethodById,
  findFirstActiveMethodForZone,
  findActiveMethodsByZone,
  findAllActiveMethods,
  findAllMethods,
  findMethodById,
  createMethod,
  updateMethod,
};
