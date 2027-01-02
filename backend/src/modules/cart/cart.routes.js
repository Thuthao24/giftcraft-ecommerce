const express = require('express');
const { requireAuth } = require('../../middlewares/auth.middleware');
const { releaseExpiredOrders } = require('../../middlewares/expiredOrders.middleware');
const cartController = require('./cart.controller');

const router = express.Router();

// UC10: Get live DB cart
router.get('/', requireAuth, releaseExpiredOrders, cartController.getCart);

// FIX-15: Guest cart live preview
router.post('/preview', releaseExpiredOrders, cartController.previewGuestCart);

// UC10: Sync guest/frontend cart with authenticated user's DB cart
router.post('/sync', requireAuth, releaseExpiredOrders, cartController.syncCart);

// UC10: Add item (single product, curated combo, or custom gift box)
router.post('/items', requireAuth, cartController.addItem);

// UC10: Update quantity
router.put('/items/:id', requireAuth, cartController.updateItemQuantity);

// FIX-13: Update combo card_message/upgrades or custom_box configuration in place
router.put('/items/:id/config', requireAuth, cartController.updateItemConfig);

// UC10: Delete cart item & clear cart
router.delete('/items/:id', requireAuth, cartController.deleteItem);
router.delete('/', requireAuth, cartController.clearCart);

module.exports = router;
