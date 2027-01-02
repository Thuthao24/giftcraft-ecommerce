const cartService = require('./cart.service');

async function getCart(req, res, next) {
  try {
    const payload = await cartService.getCart(req.user.id);
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
}

async function previewGuestCart(req, res, next) {
  try {
    const data = await cartService.previewGuestCart(req.body);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function syncCart(req, res, next) {
  try {
    const payload = await cartService.syncCart(req.user.id, req.body);
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
}

async function addItem(req, res, next) {
  try {
    const result = await cartService.addCartItem(req.user.id, req.body);
    const body = { success: true, message: result.message };
    if (result.data !== undefined) body.data = result.data;
    res.status(result.status).json(body);
  } catch (err) {
    next(err);
  }
}

async function updateItemQuantity(req, res, next) {
  try {
    await cartService.updateCartItemQuantity(req.user.id, req.params.id, req.body.quantity);
    res.json({ success: true, message: 'Đã cập nhật số lượng.' });
  } catch (err) {
    next(err);
  }
}

async function updateItemConfig(req, res, next) {
  try {
    const result = await cartService.updateCartItemConfig(req.user.id, req.params.id, req.body);
    res.json({ success: true, message: result.message, data: result.data });
  } catch (err) {
    next(err);
  }
}

async function deleteItem(req, res, next) {
  try {
    await cartService.deleteCartItem(req.user.id, req.params.id);
    res.json({ success: true, message: 'Đã xóa khỏi giỏ hàng.' });
  } catch (err) {
    next(err);
  }
}

async function clearCart(req, res, next) {
  try {
    await cartService.clearCart(req.user.id);
    res.json({ success: true, message: 'Đã làm trống giỏ hàng.' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getCart,
  previewGuestCart,
  syncCart,
  addItem,
  updateItemQuantity,
  updateItemConfig,
  deleteItem,
  clearCart,
};
