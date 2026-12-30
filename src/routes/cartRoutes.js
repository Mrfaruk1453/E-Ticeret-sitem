const express = require('express');
const router = express.Router();
const cartService = require('../services/cartService');

// Get cart details
router.get('/', async (req, res) => {
  try {
    const cart = await cartService.getCartDetails(req.sessionToken);
    res.json({ success: true, cart });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Sync cart from client cache
// Idempotent: only restores when server cart is empty so quantities never duplicate/multiply
router.post('/sync', async (req, res) => {
  try {
    const { items, couponCode } = req.body;
    const currentCart = await cartService.getCartDetails(req.sessionToken);

    if (currentCart.items.length === 0 && Array.isArray(items) && items.length > 0) {
      for (const it of items) {
        const variantId = it.variant_id || it.id;
        const qty = parseInt(it.quantity, 10) || 1;
        if (variantId && qty > 0) {
          try {
            await cartService.addToCart(req.sessionToken, variantId, qty);
          } catch (e) {}
        }
      }
      if (couponCode) {
        try {
          await cartService.applyCouponToCart(req.sessionToken, couponCode);
        } catch (e) {}
      }
    }

    const cart = await cartService.getCartDetails(req.sessionToken);
    res.json({ success: true, cart, message: 'Sepet eşitlendi.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Clear entire cart
router.post('/clear', async (req, res) => {
  try {
    await cartService.clearCart(req.sessionToken);
    const cart = await cartService.getCartDetails(req.sessionToken);
    res.json({ success: true, cart, message: 'Sepetiniz temizlendi.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Add item to cart
router.post('/add', async (req, res) => {
  try {
    const { variant_id, quantity } = req.body;
    if (!variant_id) {
      return res.status(400).json({ success: false, error: 'Lütfen ürün beden/renk varyantı seçiniz.' });
    }
    const cart = await cartService.addToCart(req.sessionToken, variant_id, quantity);
    res.json({ success: true, cart, message: 'Ürün sepete eklendi.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Update cart item quantity
router.post('/update', async (req, res) => {
  try {
    const { cart_item_id, quantity } = req.body;
    if (!cart_item_id || quantity === undefined) {
      return res.status(400).json({ success: false, error: 'Geçersiz parametreler.' });
    }
    const cart = await cartService.updateCartItem(req.sessionToken, cart_item_id, quantity);
    res.json({ success: true, cart });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Remove item from cart
router.post('/remove', async (req, res) => {
  try {
    const { cart_item_id } = req.body;
    if (!cart_item_id) {
      return res.status(400).json({ success: false, error: 'Geçersiz öğe ID.' });
    }
    const cart = await cartService.removeFromCart(req.sessionToken, cart_item_id);
    res.json({ success: true, cart, message: 'Ürün sepetten çıkarıldı.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Apply coupon code
router.post('/coupon', async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, error: 'Lütfen bir kupon kodu giriniz.' });
    }
    const cart = await cartService.applyCouponToCart(req.sessionToken, code);
    res.json({ success: true, cart, message: 'Kupon uygulandı!' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Remove coupon code
router.post('/coupon/remove', async (req, res) => {
  try {
    const cart = await cartService.removeCouponFromCart(req.sessionToken);
    res.json({ success: true, cart, message: 'Kupon kaldırıldı.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

module.exports = router;
