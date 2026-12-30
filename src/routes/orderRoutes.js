const express = require('express');
const router = express.Router();
const orderService = require('../services/orderService');
const { getOne, execute } = require('../config/database');

// Sync order endpoint (kept for client compatibility; PostgreSQL is the single source of truth)
router.post('/sync', async (req, res) => {
  try {
    const { order } = req.body;
    if (!order || !order.order_number) {
      return res.status(400).json({ success: false, error: 'Geçersiz sipariş verisi.' });
    }

    const existing = await orderService.getOrderByNumber(order.order_number);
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
          order.shipping_city || 'Şehir',
          order.subtotal_cents || 0,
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

    const current = await orderService.getOrderByNumber(order.order_number);
    res.json({ success: true, order: current });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get order details by order number
router.get('/:orderNumber', async (req, res) => {
  try {
    const order = await orderService.getOrderByNumber(req.params.orderNumber);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Sipariş bulunamadı.' });
    }
    res.json({ success: true, order });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
