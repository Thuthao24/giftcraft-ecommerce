const db = require('../../config/db');

async function findAllSettings(exec = db) {
  const [rows] = await exec.query('SELECT setting_key, setting_value FROM app_settings');
  return rows;
}

async function replaceSetting(key, value, exec = db) {
  await exec.query('DELETE FROM app_settings WHERE setting_key = ?', [key]);
  await exec.query('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)', [key, value]);
}

module.exports = {
  findAllSettings,
  replaceSetting,
};
