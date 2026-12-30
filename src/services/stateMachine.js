const { getOne, getAll, execute, transaction } = require('../config/database');

const STATUSES = {
  SEPET: 'SEPET',
  ODEME_BEKLIYOR: 'ODEME_BEKLIYOR',
  ODEME_BASARISIZ: 'ODEME_BASARISIZ',
  ODENDI: 'ODENDI',
  HAZIRLANIYOR: 'HAZIRLANIYOR',
  KARGOLANDI: 'KARGOLANDI',
  TESLIM_EDILDI: 'TESLIM_EDILDI',
  IPTAL: 'IPTAL',
  IADE: 'IADE'
};

// 10 Permitted transitions defined in specifications (Şekil 02.1)
const PERMITTED_TRANSITIONS = {
  [STATUSES.SEPET]: [STATUSES.ODEME_BEKLIYOR],
  [STATUSES.ODEME_BEKLIYOR]: [STATUSES.ODENDI, STATUSES.ODEME_BASARISIZ, STATUSES.IPTAL],
  [STATUSES.ODEME_BASARISIZ]: [STATUSES.ODEME_BEKLIYOR, STATUSES.IPTAL],
  [STATUSES.ODENDI]: [STATUSES.HAZIRLANIYOR, STATUSES.IPTAL],
  [STATUSES.HAZIRLANIYOR]: [STATUSES.KARGOLANDI, STATUSES.IPTAL],
  [STATUSES.KARGOLANDI]: [STATUSES.TESLIM_EDILDI],
  [STATUSES.TESLIM_EDILDI]: [STATUSES.IADE],
  [STATUSES.IPTAL]: [], // Terminal state
  [STATUSES.IADE]: []   // Terminal state
};

/**
 * Checks if a transition from fromStatus to toStatus is valid
 */
function canTransition(fromStatus, toStatus) {
  const allowed = PERMITTED_TRANSITIONS[fromStatus];
  return !!(allowed && allowed.includes(toStatus));
}

function getForwardPipelinePath(fromStatus, toStatus) {
  const pipeline = [
    STATUSES.ODENDI,
    STATUSES.HAZIRLANIYOR,
    STATUSES.KARGOLANDI,
    STATUSES.TESLIM_EDILDI,
    STATUSES.IADE
  ];
  const fromIdx = pipeline.indexOf(fromStatus);
  const toIdx = pipeline.indexOf(toStatus);
  if (fromIdx !== -1 && toIdx !== -1 && toIdx > fromIdx) {
    return pipeline.slice(fromIdx + 1, toIdx + 1);
  }
  return null;
}

async function executeSingleTransition(client, orderId, toStatus, meta = {}) {
  const order = await getOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId], client);
  if (!order) {
    throw new Error(`Sipariş bulunamadı (ID: ${orderId})`);
  }

  const fromStatus = order.status;
  if (fromStatus === toStatus) {
    return {
      orderId,
      fromStatus,
      toStatus,
      trackingNumber: order.tracking_number
    };
  }

  if (!canTransition(fromStatus, toStatus)) {
    throw new Error(`Geçersiz durum geçişi: ${fromStatus} -> ${toStatus}. Bu geçiş izin tablosunda yer almamaktadır.`);
  }

  if (toStatus === STATUSES.KARGOLANDI && !meta.tracking_number && !order.tracking_number) {
    if (meta.is_catchup) {
      meta.tracking_number = `TRK-${order.order_number ? order.order_number.replace('ORD-', '') : Date.now().toString().slice(-6)}`;
    } else {
      throw new Error('Kargolandı durumuna geçerken kargo takip numarası girilmesi zorunludur.');
    }
  }

  if (toStatus === STATUSES.IADE) {
    if (order.delivered_at) {
      const deliveredDate = new Date(order.delivered_at);
      const now = new Date();
      const diffDays = (now - deliveredDate) / (1000 * 60 * 60 * 24);
      if (diffDays > 14) {
        throw new Error('Yasal 14 günlük iade süresi dolmuştur.');
      }
    }
  }

  const items = await getAll('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC', [orderId], client);

  // Atomic row-locked stock management
  if (toStatus === STATUSES.ODENDI && fromStatus !== STATUSES.ODENDI) {
    for (const item of items) {
      const variant = await getOne(
        'SELECT id, stock, sku FROM product_variants WHERE id = $1 FOR UPDATE',
        [item.variant_id],
        client
      );
      if (!variant) {
        throw new Error(`Ürün varyantı bulunamadı (ID: ${item.variant_id})`);
      }
      if (variant.stock < item.quantity) {
        throw new Error(`Yetersiz stok! Varyant: ${variant.sku}, Kalan stok: ${variant.stock}, İstenen: ${item.quantity}`);
      }
      const res = await execute(
        'UPDATE product_variants SET stock = stock - $1 WHERE id = $2 AND stock >= $1',
        [item.quantity, item.variant_id],
        client
      );
      if (res.rowCount === 0) {
        throw new Error(`Stok düşme işlemi başarısız oldu (Stok tükendi): ${variant.sku}`);
      }
    }
  }

  if (
    (toStatus === STATUSES.IPTAL || toStatus === STATUSES.IADE) &&
    (fromStatus === STATUSES.ODENDI ||
      fromStatus === STATUSES.HAZIRLANIYOR ||
      fromStatus === STATUSES.KARGOLANDI ||
      fromStatus === STATUSES.TESLIM_EDILDI)
  ) {
    for (const item of items) {
      if (item.variant_id) {
        await execute(
          'UPDATE product_variants SET stock = stock + $1 WHERE id = $2',
          [item.quantity, item.variant_id],
          client
        );
      }
    }
  }

  const params = [toStatus];
  let updateSql = 'UPDATE orders SET status = $1, updated_at = NOW()';

  if (meta.tracking_number) {
    params.push(meta.tracking_number);
    updateSql += `, tracking_number = $${params.length}`;
  }
  if (toStatus === STATUSES.TESLIM_EDILDI && !order.delivered_at) {
    updateSql += ', delivered_at = NOW()';
  }
  if (meta.idempotency_key && !order.idempotency_key) {
    params.push(meta.idempotency_key);
    updateSql += `, idempotency_key = $${params.length}`;
  }

  params.push(orderId);
  updateSql += ` WHERE id = $${params.length}`;

  await execute(updateSql, params, client);

  await execute(
    `INSERT INTO order_status_history (order_id, from_status, to_status, note)
     VALUES ($1, $2, $3, $4)`,
    [orderId, fromStatus, toStatus, meta.note || null],
    client
  );

  return {
    orderId,
    fromStatus,
    toStatus,
    trackingNumber: meta.tracking_number || order.tracking_number
  };
}

/**
 * Executes a transition on an order inside an atomic PostgreSQL transaction.
 */
async function transitionOrder(orderId, toStatus, meta = {}) {
  return transaction(async (client) => {
    const order = await getOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId], client);
    if (!order) {
      throw new Error(`Sipariş bulunamadı (ID: ${orderId})`);
    }

    const fromStatus = order.status;

    if (canTransition(fromStatus, toStatus)) {
      return executeSingleTransition(client, orderId, toStatus, meta);
    }

    const forwardPath = getForwardPipelinePath(fromStatus, toStatus);
    if (forwardPath && forwardPath.length > 0) {
      let lastResult = null;
      for (const step of forwardPath) {
        const stepMeta = Object.assign({}, meta);
        if (step !== toStatus) {
          stepMeta.is_catchup = true;
          if (!stepMeta.tracking_number && !order.tracking_number) {
            stepMeta.tracking_number = `TRK-${order.order_number ? order.order_number.replace('ORD-', '') : Date.now().toString().slice(-6)}`;
          }
        }
        lastResult = await executeSingleTransition(client, orderId, step, stepMeta);
      }
      return lastResult;
    }

    throw new Error(`Geçersiz durum geçişi: ${fromStatus} -> ${toStatus}. Bu geçiş izin tablosunda yer almamaktadır.`);
  });
}

module.exports = {
  STATUSES,
  PERMITTED_TRANSITIONS,
  canTransition,
  transitionOrder
};
