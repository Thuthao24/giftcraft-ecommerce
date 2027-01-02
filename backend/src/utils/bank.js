const { AppError } = require('../middlewares/error.middleware');
const { sanitizePlainText } = require('./sanitize');

/** Bank details for a refund. All three parts or none; `required` refuses an empty form. */
function parseBankDetails(body, { required = false } = {}) {
  const bank_name = sanitizePlainText(body?.bank_name || '', { maxLength: 120 });
  const bank_holder = sanitizePlainText(body?.bank_holder || '', { maxLength: 120 });
  const bank_account = String(body?.bank_account || '').replace(/[\s.-]/g, '');
  if (bank_account && !/^\d{6,20}$/.test(bank_account)) {
    throw new AppError(400, 'Số tài khoản ngân hàng phải gồm 6–20 chữ số.');
  }
  const filled = [bank_name, bank_account, bank_holder].filter(Boolean).length;
  if (required && !filled) {
    throw new AppError(400, 'Vui lòng nhập tên ngân hàng, số tài khoản và chủ tài khoản để nhận tiền hoàn.');
  }
  if (filled > 0 && filled < 3) {
    throw new AppError(400, 'Vui lòng nhập đủ tên ngân hàng, số tài khoản và chủ tài khoản.');
  }
  return { bank_name, bank_account, bank_holder };
}

module.exports = { parseBankDetails };
