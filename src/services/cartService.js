const { getOne, getAll, execute } = require('../config/database');
const { validateCoupon } = require('./couponService');

// Free shipping threshold: 500 TL (50,000 kuruş). Default shipping fee: 49.90 TL (4990 kuruş)
const FREE_SHIPPING_THRESHOLD_CENTS = 50000;
const STANDARD_SHIPPING_CENTS = 4990;

/**
 * Gets or creates a cart by session token (atomic upsert to avoid race conditions)
 */
async function getOrCreateCart(sessionToken) {
  let cart = await getOne('SELECT * FROM carts WHERE session_token = $1', [sessionToken]);
  if (!cart) {
    cart = await getOne(
      `INSERT INTO carts (session_token)
       VALUES ($1)
       ON CONFLICT (session_token) DO UPDATE SET updated_at = NOW()
       RETURNING *`,
      [sessionToken]
    );
  }
  return cart;
}

/**
 * Retrieves full cart details with server-computed prices and applied coupon
 */
async function getCartDetails(sessionToken) {
  const cart = await getOrCreateCart(sessionToken);

  const items = await getAll(
    `SELECT
      ci.id AS cart_item_id,
      ci.quantity,
      pv.id AS variant_id,
      pv.sku,
      pv.size,
      pv.color,
      pv.stock,
      pv.price_cents,
      p.id AS product_id,
      p.name AS product_name,
      p.slug AS product_slug,
      p.image AS product_image
    FROM cart_items ci
    JOIN product_variants pv ON ci.variant_id = pv.id
    JOIN products p ON pv.product_id = p.id
    WHERE ci.cart_id = $1
    ORDER BY ci.id ASC`,
    [cart.id]
  );

  let subtotalCents = 0;
  let totalItemCount = 0;

  for (const item of items) {
    item.item_total_cents = item.price_cents * item.quantity;
    subtotalCents += item.item_total_cents;
    totalItemCount += item.quantity;
    item.is_out_of_stock = item.stock <= 0;
    item.is_exceeding_stock = item.quantity > item.stock;
  }

  // Handle applied coupon
  let appliedCoupon = null;
  let discountCents = 0;

  if (cart.coupon_id) {
    const couponRow = await getOne('SELECT code FROM coupons WHERE id = $1', [cart.coupon_id]);
    if (couponRow) {
      const validation = await validateCoupon(couponRow.code, subtotalCents);
      if (validation.valid) {
        appliedCoupon = validation.coupon;
        discountCents = validation.coupon.discount_cents;
      } else {
        await execute('UPDATE carts SET coupon_id = NULL WHERE id = $1', [cart.id]);
      }
    }
  }

  // Shipping calculation
  let shippingCents = 0;
  if (subtotalCents > 0) {
    shippingCents = subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : STANDARD_SHIPPING_CENTS;
  }

  const totalCents = Math.max(0, subtotalCents - discountCents) + shippingCents;

  return {
    cart_id: cart.id,
    session_token: sessionToken,
    items,
    item_count: totalItemCount,
    subtotal_cents: subtotalCents,
    discount_cents: discountCents,
    shipping_cents: shippingCents,
    total_cents: totalCents,
    coupon: appliedCoupon
  };
}

/**
 * Adds an item (variant) to the cart with strict stock limit
 */
async function addToCart(sessionToken, variantId, quantity = 1) {
  const cart = await getOrCreateCart(sessionToken);
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  const parsedVariantId = parseInt(variantId, 10);

  const variant = await getOne('SELECT id, stock, sku FROM product_variants WHERE id = $1', [parsedVariantId]);
  if (!variant) {
    throw new Error('Seçilen ürün varyantı bulunamadı.');
  }

  if (variant.stock <= 0) {
    throw new Error('Bu varyantın stoğu tükenmiştir.');
  }

  const existing = await getOne(
    'SELECT id, quantity FROM cart_items WHERE cart_id = $1 AND variant_id = $2',
    [cart.id, parsedVariantId]
  );

  const currentCartQty = existing ? existing.quantity : 0;
  const newTotalQty = currentCartQty + qty;

  if (newTotalQty > variant.stock) {
    throw new Error(`Stok sınırına ulaşıldı! Bu üründen en fazla ${variant.stock} adet ekleyebilirsiniz.`);
  }

  if (existing) {
    await execute('UPDATE cart_items SET quantity = $1 WHERE id = $2', [newTotalQty, existing.id]);
  } else {
    await execute(
      'INSERT INTO cart_items (cart_id, variant_id, quantity) VALUES ($1, $2, $3)',
      [cart.id, parsedVariantId, qty]
    );
  }

  await execute('UPDATE carts SET updated_at = NOW() WHERE id = $1', [cart.id]);

  return getCartDetails(sessionToken);
}

/**
 * Updates item quantity in the cart
 */
async function updateCartItem(sessionToken, cartItemId, quantity) {
  const cart = await getOrCreateCart(sessionToken);
  const qty = parseInt(quantity, 10);
  const parsedItemId = parseInt(cartItemId, 10);

  const item = await getOne(
    `SELECT ci.id, ci.variant_id, pv.stock
     FROM cart_items ci
     JOIN product_variants pv ON ci.variant_id = pv.id
     WHERE ci.id = $1 AND ci.cart_id = $2`,
    [parsedItemId, cart.id]
  );

  if (!item) {
    throw new Error('Sepet öğesi bulunamadı.');
  }

  if (qty <= 0) {
    await execute('DELETE FROM cart_items WHERE id = $1', [parsedItemId]);
  } else {
    if (qty > item.stock) {
      throw new Error(`Yetersiz stok! En fazla ${item.stock} adet seçebilirsiniz.`);
    }
    await execute('UPDATE cart_items SET quantity = $1 WHERE id = $2', [qty, parsedItemId]);
  }

  await execute('UPDATE carts SET updated_at = NOW() WHERE id = $1', [cart.id]);

  return getCartDetails(sessionToken);
}

/**
 * Removes an item from the cart
 */
async function removeFromCart(sessionToken, cartItemId) {
  const cart = await getOrCreateCart(sessionToken);
  await execute('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2', [parseInt(cartItemId, 10), cart.id]);
  await execute('UPDATE carts SET updated_at = NOW() WHERE id = $1', [cart.id]);
  return getCartDetails(sessionToken);
}

/**
 * Applies a coupon to the cart
 */
async function applyCouponToCart(sessionToken, couponCode) {
  const cart = await getOrCreateCart(sessionToken);
  const cartDetails = await getCartDetails(sessionToken);

  if (cartDetails.subtotal_cents === 0) {
    throw new Error('Sepetiniz boşken kupon uygulayamazsınız.');
  }

  const result = await validateCoupon(couponCode, cartDetails.subtotal_cents);
  if (!result.valid) {
    throw new Error(result.message);
  }

  await execute('UPDATE carts SET coupon_id = $1, updated_at = NOW() WHERE id = $2', [
    result.coupon.id,
    cart.id
  ]);

  return getCartDetails(sessionToken);
}

/**
 * Removes applied coupon from the cart
 */
async function removeCouponFromCart(sessionToken) {
  const cart = await getOrCreateCart(sessionToken);
  await execute('UPDATE carts SET coupon_id = NULL, updated_at = NOW() WHERE id = $1', [cart.id]);
  return getCartDetails(sessionToken);
}

/**
 * Clears the cart after successful order
 */
async function clearCart(sessionToken) {
  const cart = await getOrCreateCart(sessionToken);
  await execute('DELETE FROM cart_items WHERE cart_id = $1', [cart.id]);
  await execute('UPDATE carts SET coupon_id = NULL, updated_at = NOW() WHERE id = $1', [cart.id]);
}

module.exports = {
  getOrCreateCart,
  getCartDetails,
  addToCart,
  updateCartItem,
  removeFromCart,
  applyCouponToCart,
  removeCouponFromCart,
  clearCart
};
