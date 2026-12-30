const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const orderService = require('../services/orderService');
const { transitionOrder, STATUSES, PERMITTED_TRANSITIONS } = require('../services/stateMachine');
const { getOne, getAll, execute } = require('../config/database');

// Admin Credentials requested by the user
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'Mrfaruk46';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '966171154Uzer.';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'multishop_admin_secret_key_oku_2026_super_secure';

// Stateless signed HMAC-SHA256 token helper for Serverless & Multi-instance compatibility
function generateAdminToken(username) {
  const timestamp = Date.now();
  const payload = `${username}:${timestamp}`;
  const hmac = crypto.createHmac('sha256', ADMIN_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}:${hmac}`).toString('base64url');
}

function verifyAdminToken(token) {
  if (!token) return false;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 3) return false;
    const [username, timestampStr, signature] = parts;
    const timestamp = parseInt(timestampStr, 10);

    // Check age (24 hours validity)
    if (isNaN(timestamp) || Date.now() - timestamp > 24 * 60 * 60 * 1000) {
      return false;
    }

    // Check username
    if (username !== ADMIN_USERNAME) {
      return false;
    }

    // Check HMAC signature
    const expectedPayload = `${username}:${timestamp}`;
    const expectedSignature = crypto.createHmac('sha256', ADMIN_SECRET).update(expectedPayload).digest('hex');

    if (signature.length !== expectedSignature.length) return false;
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
  } catch (e) {
    return false;
  }
}

function getAdminToken(req) {
  return (
    (req.cookies && req.cookies['admin_session']) ||
    req.headers['x-admin-token'] ||
    (req.headers['authorization'] && req.headers['authorization'].replace(/^Bearer\s+/i, ''))
  );
}

/**
 * Authentication Middleware for Admin routes
 */
function requireAdminAuth(req, res, next) {
  const token = getAdminToken(req);
  if (!verifyAdminToken(token)) {
    return res.status(401).json({
      success: false,
      error: 'Yetkisiz erişim. Lütfen yönetici girişi yapınız.'
    });
  }
  next();
}

// 1. Admin Login Endpoint
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    const sessionToken = generateAdminToken(username);

    res.cookie('admin_session', sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https',
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    });

    return res.json({
      success: true,
      message: 'Yönetici girişi başarılı.',
      username: ADMIN_USERNAME,
      token: sessionToken
    });
  }

  return res.status(401).json({
    success: false,
    error: 'Hatalı kullanıcı adı veya şifre!'
  });
});

// 2. Admin Logout Endpoint
router.post('/logout', (req, res) => {
  res.clearCookie('admin_session');
  res.json({ success: true, message: 'Çıkış yapıldı.' });
});

// 3. Admin Auth Status Check
router.get('/auth-status', (req, res) => {
  const token = getAdminToken(req);
  const authenticated = verifyAdminToken(token);
  res.json({ success: true, authenticated, username: authenticated ? ADMIN_USERNAME : null });
});

// Protected routes below
router.use(requireAdminAuth);

// Combined fast dashboard endpoint (orders + stats + inventory in 1 request, parallelized)
router.get('/dashboard', async (req, res) => {
  try {
    const [orders, inventory, orderStats, revenueRow, productRow, variantRow, lowStockRow] = await Promise.all([
      orderService.getAllOrders(),
      orderService.getInventoryStatus(),
      getAll('SELECT status, COUNT(*) AS count FROM orders GROUP BY status'),
      getOne(`
        SELECT COALESCE(SUM(total_cents), 0) AS total_revenue_cents
        FROM orders
        WHERE status IN ('ODENDI', 'HAZIRLANIYOR', 'KARGOLANDI', 'TESLIM_EDILDI')
      `),
      getOne('SELECT COUNT(*) AS count FROM products'),
      getOne('SELECT COUNT(*) AS count FROM product_variants'),
      getOne('SELECT COUNT(*) AS count FROM product_variants WHERE stock <= 2')
    ]);

    res.json({
      success: true,
      orders,
      statuses: STATUSES,
      transitions: PERMITTED_TRANSITIONS,
      inventory,
      stats: {
        orderStats,
        totalRevenueCents: revenueRow ? revenueRow.total_revenue_cents || 0 : 0,
        productCount: productRow ? productRow.count : 0,
        variantCount: variantRow ? variantRow.count : 0,
        lowStockCount: lowStockRow ? lowStockRow.count : 0
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// List all orders
router.get('/orders', async (req, res) => {
  try {
    const orders = await orderService.getAllOrders();
    res.json({ success: true, orders, statuses: STATUSES, transitions: PERMITTED_TRANSITIONS });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin orders sync (kept for backward compatibility with admin UI; PostgreSQL is shared across all devices)
router.post('/orders/sync', async (req, res) => {
  try {
    const { orders } = req.body;
    if (Array.isArray(orders)) {
      for (const order of orders) {
        if (!order || !order.order_number) continue;
        const existing = await getOne('SELECT id, status FROM orders WHERE order_number = $1', [order.order_number]);
        if (!existing) {
          const inserted = await getOne(
            `INSERT INTO orders (
              order_number, session_token, status, tracking_number,
              customer_name, customer_email, customer_phone, shipping_address, shipping_city,
              subtotal_cents, discount_cents, shipping_cents, total_cents, coupon_code,
              idempotency_key, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
            ON CONFLICT (order_number) DO NOTHING
            RETURNING id`,
            [
              order.order_number,
              order.session_token || 'serverless-sync',
              order.status || 'ODENDI',
              order.tracking_number || null,
              order.customer_name || 'Ömer Faruk Üzer',
              order.customer_email || 'farukuzer1453@gmail.com',
              order.customer_phone || '-',
              order.shipping_address || 'Adres',
              order.shipping_city || 'Kahramanmaraş',
              order.subtotal_cents || order.total_cents || 0,
              order.discount_cents || 0,
              order.shipping_cents || 0,
              order.total_cents || 0,
              order.coupon_code || null,
              order.idempotency_key || `SYNC-${order.order_number}`,
              order.created_at || new Date().toISOString(),
              order.updated_at || new Date().toISOString()
            ]
          );

          if (inserted && Array.isArray(order.items)) {
            const insertedOrderId = inserted.id;
            for (const it of order.items) {
              try {
                let resolvedVariantId = it.variant_id || null;
                let resolvedProductId = it.product_id || null;

                if (!resolvedVariantId && it.variant_info && it.variant_info.includes('SKU:')) {
                  const m = it.variant_info.match(/SKU:\s*([^)]+)/);
                  if (m && m[1]) {
                    const row = await getOne('SELECT id, product_id FROM product_variants WHERE sku = $1', [m[1].trim()]);
                    if (row) {
                      resolvedVariantId = row.id;
                      resolvedProductId = row.product_id;
                    }
                  }
                }

                await execute(
                  `INSERT INTO order_items (
                    order_id, product_id, variant_id, product_name, variant_info, price_cents, quantity, total_cents
                  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                  [
                    insertedOrderId,
                    resolvedProductId || null,
                    resolvedVariantId || null,
                    it.product_name || 'Ürün',
                    it.variant_info || '',
                    it.price_cents || 0,
                    it.quantity || 1,
                    it.total_cents || (it.price_cents * (it.quantity || 1)) || 0
                  ]
                );
              } catch (e) {}
            }

            if (['ODENDI', 'HAZIRLANIYOR', 'KARGOLANDI', 'TESLIM_EDILDI'].includes(order.status)) {
              for (const it of order.items) {
                let resolvedVariantId = it.variant_id || null;
                if (!resolvedVariantId && it.variant_info && it.variant_info.includes('SKU:')) {
                  const m = it.variant_info.match(/SKU:\s*([^)]+)/);
                  if (m && m[1]) {
                    const row = await getOne('SELECT id FROM product_variants WHERE sku = $1', [m[1].trim()]);
                    if (row) resolvedVariantId = row.id;
                  }
                }

                const qty = parseInt(it.quantity, 10) || 1;
                if (resolvedVariantId) {
                  await execute(
                    'UPDATE product_variants SET stock = GREATEST(0, stock - $1) WHERE id = $2',
                    [qty, resolvedVariantId]
                  );
                }
              }
            }
          }
        }
      }
    }
    const all = await orderService.getAllOrders();
    res.json({ success: true, orders: all });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Transition an order status
router.post('/orders/:id/transition', async (req, res) => {
  try {
    const { to_status, tracking_number, note, order_number } = req.body;
    let orderId = parseInt(req.params.id, 10);

    if (!to_status) {
      return res.status(400).json({ success: false, error: 'Hedef durum (to_status) belirtilmelidir.' });
    }

    let existing = isNaN(orderId)
      ? null
      : await getOne('SELECT id FROM orders WHERE id = $1', [orderId]);
    if (!existing && order_number) {
      existing = await getOne('SELECT id FROM orders WHERE order_number = $1', [order_number]);
      if (existing) orderId = existing.id;
    }

    if (!existing) {
      return res.status(404).json({ success: false, error: `Sipariş bulunamadı (ID: ${req.params.id})` });
    }

    const result = await transitionOrder(orderId, to_status, {
      tracking_number,
      note
    });

    const updatedRow = await getOne('SELECT order_number FROM orders WHERE id = $1', [orderId]);
    const updatedOrder = updatedRow
      ? await orderService.getOrderByNumber(updatedRow.order_number)
      : { id: orderId, status: to_status, tracking_number };

    res.json({
      success: true,
      message: `Sipariş durumu başarıyla güncellendi: ${result.fromStatus} -> ${result.toStatus}`,
      order: updatedOrder
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Inventory levels for monitoring stock changes
router.get('/inventory', async (req, res) => {
  try {
    const inventory = await orderService.getInventoryStatus();
    res.json({ success: true, inventory });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin stats
router.get('/stats', async (req, res) => {
  try {
    const [orderStats, revenueRow, productRow, variantRow, lowStockRow] = await Promise.all([
      getAll('SELECT status, COUNT(*) AS count FROM orders GROUP BY status'),
      getOne(`
        SELECT COALESCE(SUM(total_cents), 0) AS total_revenue_cents
        FROM orders
        WHERE status IN ('ODENDI', 'HAZIRLANIYOR', 'KARGOLANDI', 'TESLIM_EDILDI')
      `),
      getOne('SELECT COUNT(*) AS count FROM products'),
      getOne('SELECT COUNT(*) AS count FROM product_variants'),
      getOne('SELECT COUNT(*) AS count FROM product_variants WHERE stock <= 2')
    ]);

    res.json({
      success: true,
      stats: {
        orderStats,
        totalRevenueCents: revenueRow ? revenueRow.total_revenue_cents || 0 : 0,
        productCount: productRow ? productRow.count : 0,
        variantCount: variantRow ? variantRow.count : 0,
        lowStockCount: lowStockRow ? lowStockRow.count : 0
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
