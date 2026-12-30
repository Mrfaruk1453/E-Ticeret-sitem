const { getOne, getAll, execute, transaction } = require('../config/database');
const { getCartDetails, clearCart, addToCart, applyCouponToCart } = require('./cartService');
const { transitionOrder, STATUSES } = require('./stateMachine');
const { processSandboxPayment } = require('./paymentService');
const { sendOrderConfirmationEmail } = require('./emailService');
const crypto = require('crypto');

/**
 * Creates an order, processes sandbox payment, and runs state machine
 */
async function checkoutOrder(sessionToken, checkoutData) {
  const {
    customerName,
    customerEmail,
    customerPhone,
    shippingAddress,
    shippingCity,
    cardNumber,
    cardExpiry,
    cardCvv,
    idempotencyKey,
    cartItems,
    couponCode
  } = checkoutData;

  if (!customerName || !customerEmail || !customerAddressValidation(shippingAddress, shippingCity)) {
    throw new Error('Lütfen tüm zorunlu müşteri ve teslimat bilgilerini eksiksiz doldurunuz.');
  }

  // 1. Fetch current cart from PostgreSQL
  let cart = await getCartDetails(sessionToken);

  // Fallback rehydration if client sends items when session cart is empty
  if ((!cart.items || cart.items.length === 0) && Array.isArray(cartItems) && cartItems.length > 0) {
    for (const item of cartItems) {
      const variantId = item.variant_id || item.id;
      const qty = parseInt(item.quantity, 10) || 1;
      if (variantId && qty > 0) {
        try {
          await addToCart(sessionToken, variantId, qty);
        } catch (e) {
          console.warn('Rehydration addToCart note:', e.message);
        }
      }
    }
    if (couponCode) {
      try {
        await applyCouponToCart(sessionToken, couponCode);
      } catch (e) {
        console.warn('Rehydration applyCoupon note:', e.message);
      }
    }
    cart = await getCartDetails(sessionToken);
  }

  if (!cart.items || cart.items.length === 0) {
    throw new Error('Sepetiniz boş. Sipariş oluşturmak için sepetinize ürün ekleyin.');
  }

  // 2. Pre-check stock before initiating
  for (const item of cart.items) {
    if (item.stock < item.quantity) {
      throw new Error(`"${item.product_name} (${item.size} / ${item.color})" için yetersiz stok! Kalan stok: ${item.stock}`);
    }
  }

  const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  // 3. Step 1: Create Order in ODEME_BEKLIYOR status (Stock is not deducted yet)
  const orderId = await transaction(async (client) => {
    const inserted = await getOne(
      `INSERT INTO orders (
        order_number, session_token, status,
        customer_name, customer_email, customer_phone,
        shipping_address, shipping_city,
        subtotal_cents, discount_cents, shipping_cents, total_cents,
        coupon_code
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING id`,
      [
        orderNumber,
        sessionToken,
        STATUSES.ODEME_BEKLIYOR,
        customerName.trim(),
        customerEmail.trim(),
        (customerPhone || '').trim(),
        shippingAddress.trim(),
        shippingCity.trim(),
        cart.subtotal_cents,
        cart.discount_cents,
        cart.shipping_cents,
        cart.total_cents,
        cart.coupon ? cart.coupon.code : null
      ],
      client
    );

    const newOrderId = inserted.id;

    for (const item of cart.items) {
      await execute(
        `INSERT INTO order_items (
          order_id, product_id, variant_id, product_name, variant_info, price_cents, quantity, total_cents
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          newOrderId,
          item.product_id,
          item.variant_id,
          item.product_name,
          `Beden: ${item.size}, Renk: ${item.color} (SKU: ${item.sku})`,
          item.price_cents,
          item.quantity,
          item.item_total_cents
        ],
        client
      );
    }

    await execute(
      `INSERT INTO order_status_history (order_id, from_status, to_status, note)
       VALUES ($1, $2, $3, $4)`,
      [newOrderId, STATUSES.SEPET, STATUSES.ODEME_BEKLIYOR, 'Ödeme sayfasına yönlendirildi'],
      client
    );

    return newOrderId;
  });

  // 4. Process payment through sandbox simulator
  const paymentResult = await processSandboxPayment({
    cardNumber,
    cardExpiry,
    cardCvv,
    amountCents: cart.total_cents,
    idempotencyKey
  });

  // Record payment record
  await execute(
    `INSERT INTO payments (order_id, provider_ref, status, error_message, amount_cents, card_last4)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (provider_ref) DO NOTHING`,
    [
      orderId,
      paymentResult.providerRef,
      paymentResult.success ? 'SUCCESS' : 'FAILED',
      paymentResult.errorMessage || null,
      cart.total_cents,
      paymentResult.cardLast4
    ]
  );

  // 5. Handle payment result with State Machine
  if (paymentResult.success) {
    // ODEME_BEKLIYOR -> ODENDI (Atomic stock deduction inside FOR UPDATE transaction)
    await transitionOrder(orderId, STATUSES.ODENDI, {
      idempotency_key: paymentResult.providerRef,
      note: `Ödeme başarılı (Sağlayıcı Ref: ${paymentResult.providerRef})`
    });

    await clearCart(sessionToken);

    const [finalOrder, finalItems] = await Promise.all([
      getOne('SELECT * FROM orders WHERE id = $1', [orderId]),
      getAll('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC', [orderId])
    ]);

    sendOrderConfirmationEmail(finalOrder, finalItems).catch((err) => {
      console.error('Email gönderilemedi:', err.message);
    });

    return {
      success: true,
      order: finalOrder,
      items: finalItems,
      payment: paymentResult,
      message: 'Ödemeniz başarıyla alındı ve siparişiniz onaylandı!'
    };
  } else {
    // ODEME_BEKLIYOR -> ODEME_BASARISIZ (Stock untouched, customer can retry)
    await transitionOrder(orderId, STATUSES.ODEME_BASARISIZ, {
      note: `Ödeme başarısız: ${paymentResult.errorMessage}`
    });

    const failedOrder = await getOne('SELECT * FROM orders WHERE id = $1', [orderId]);

    return {
      success: false,
      order: failedOrder,
      payment: paymentResult,
      errorMessage: paymentResult.errorMessage || 'Ödeme sağlayıcısı işlemi reddetti.'
    };
  }
}

function customerAddressValidation(address, city) {
  return address && address.trim().length > 3 && city && city.trim().length > 1;
}

/**
 * Gets order by order number with items and history
 */
async function getOrderByNumber(orderNumber) {
  const order = await getOne('SELECT * FROM orders WHERE order_number = $1', [orderNumber]);
  if (!order) return null;

  const [items, history, payment] = await Promise.all([
    getAll('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC', [order.id]),
    getAll('SELECT * FROM order_status_history WHERE order_id = $1 ORDER BY created_at ASC, id ASC', [order.id]),
    getOne('SELECT * FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1', [order.id])
  ]);

  order.items = items;
  order.history = history;
  order.payment = payment;

  return order;
}

/**
 * Gets all orders for admin panel (batch-loads items in 1 query)
 */
async function getAllOrders() {
  const orders = await getAll(`
    SELECT o.*,
      (SELECT COUNT(*) FROM order_items WHERE order_id = o.id) AS item_count
    FROM orders o
    ORDER BY o.created_at DESC, o.id DESC
  `);

  if (orders.length > 0) {
    const orderIds = orders.map((o) => o.id);
    const allItems = await getAll(
      'SELECT * FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY id ASC',
      [orderIds]
    );
    const itemsByOrder = new Map();
    for (const item of allItems) {
      if (!itemsByOrder.has(item.order_id)) {
        itemsByOrder.set(item.order_id, []);
      }
      itemsByOrder.get(item.order_id).push(item);
    }
    for (const order of orders) {
      order.items = itemsByOrder.get(order.id) || [];
    }
  }

  return orders;
}

/**
 * Gets real-time stock levels for admin monitoring
 */
async function getInventoryStatus() {
  return getAll(`
    SELECT
      pv.id,
      pv.sku,
      pv.size,
      pv.color,
      pv.stock,
      pv.price_cents,
      p.name AS product_name,
      c.name AS category_name
    FROM product_variants pv
    JOIN products p ON pv.product_id = p.id
    LEFT JOIN categories c ON p.category_id = c.id
    ORDER BY pv.stock ASC, p.name ASC
  `);
}

module.exports = {
  checkoutOrder,
  getOrderByNumber,
  getAllOrders,
  getInventoryStatus
};
