require('dotenv').config();
const { getOne, getAll, execute, transaction, closePool } = require('../src/config/database');
const { initSchema } = require('../src/db/schema');
const { checkoutOrder } = require('../src/services/orderService');
const { addToCart } = require('../src/services/cartService');

async function runConcurrencyTest() {
  console.log('================================================================');
  console.log('  EŞZAMANLILIK (CONCURRENCY / RACE CONDITION) STOK YARIŞI TESTİ ');
  console.log('  Osmaniye Korkut Ata Üniversitesi - Bilgisayar Programcılığı   ');
  console.log('================================================================\n');

  await initSchema();

  // 1. Create a dedicated test product and a variant with EXACTLY 1 stock
  console.log('1. Test Ürünü Hazırlanıyor:');
  const testSku = `CONCURRENCY-TEST-${Date.now()}`;
  let testVariantId = null;
  let testProductId = null;
  const sessionUserA = `session-user-a-${Date.now()}`;
  const sessionUserB = `session-user-b-${Date.now()}`;

  await transaction(async (client) => {
    const cat = await getOne('SELECT id FROM categories LIMIT 1', [], client);
    const catId = cat ? cat.id : null;

    const prodRes = await getOne(
      `INSERT INTO products (category_id, name, slug, description, base_price_cents, is_featured, is_recent)
       VALUES ($1, $2, $3, $4, $5, 0, 0)
       RETURNING id`,
      [catId, 'Kritik Stok Yarış Testi Ürünü', `kritik-stok-${Date.now()}`, 'Eşzamanlılık testi için özel stok', 10000],
      client
    );

    const varRes = await getOne(
      `INSERT INTO product_variants (product_id, sku, size, color, stock, price_cents)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [prodRes.id, testSku, 'M', 'Siyah', 1, 10000],
      client
    );

    testVariantId = varRes.id;
    testProductId = prodRes.id;
  });

  try {
    const initialRow = await getOne('SELECT stock FROM product_variants WHERE id = $1', [testVariantId]);
    console.log(`   - Ürün varyantı oluşturuldu. SKU: ${testSku}`);
    console.log(`   - Başlangıç Stok Adedi: ${initialRow.stock} (Yalnızca 1 adet son ürün!)`);

    await addToCart(sessionUserA, testVariantId, 1);
    await addToCart(sessionUserB, testVariantId, 1);
    console.log('   - İki farklı müşteri (Müşteri A ve Müşteri B) son 1 ürünü sepetine ekledi.\n');

    console.log('2. Eşzamanlı İstekler Başlatılıyor:');
    console.log('   - Her iki kullanıcı AYNI ANDA ödeme tamamlama isteği gönderiyor...');

    const checkoutPayloadA = {
      customerName: 'Müşteri A (Ali Yılmaz)',
      customerEmail: 'ali@example.com',
      customerPhone: '05551112233',
      shippingAddress: 'Atatürk Cad. No:1',
      shippingCity: 'Osmaniye',
      cardNumber: '4242424242424242',
      cardExpiry: '12/28',
      cardCvv: '123'
    };

    const checkoutPayloadB = {
      customerName: 'Müşteri B (Ayşe Demir)',
      customerEmail: 'ayse@example.com',
      customerPhone: '05554445566',
      shippingAddress: 'Cumhuriyet Mah. No:2',
      shippingCity: 'Osmaniye',
      cardNumber: '4242424242424242',
      cardExpiry: '12/28',
      cardCvv: '123'
    };

    const startTime = Date.now();
    const results = await Promise.allSettled([
      checkoutOrder(sessionUserA, checkoutPayloadA),
      checkoutOrder(sessionUserB, checkoutPayloadB)
    ]);
    const duration = Date.now() - startTime;

    console.log(`   - İstekler tamamlandı (${duration} ms).\n`);

    console.log('3. Test Sonuçlarının İncelenmesi:');
    let successCount = 0;
    let failCount = 0;

    results.forEach((res, index) => {
      const userLabel = index === 0 ? 'Müşteri A' : 'Müşteri B';
      if (res.status === 'fulfilled') {
        if (res.value.success) {
          successCount++;
          console.log(`   ✅ ${userLabel}: BAŞARILI! Sipariş No: ${res.value.order.order_number}`);
        } else {
          failCount++;
          console.log(`   ❌ ${userLabel}: BAŞARISIZ! Hata: ${res.value.errorMessage}`);
        }
      } else {
        failCount++;
        console.log(`   ❌ ${userLabel}: REDDEDİLDİ! Hata Mesajı: ${res.reason.message}`);
      }
    });

    const finalVariant = await getOne('SELECT stock FROM product_variants WHERE id = $1', [testVariantId]);
    console.log('\n4. Veritabanı ve Stok Sağlama Denetimi:');
    console.log(`   - Son Stok Değeri: ${finalVariant.stock}`);

    if (successCount === 1 && failCount === 1 && finalVariant.stock === 0) {
      console.log('\n================================================================');
      console.log('  TEST BAŞARILI! (PASSED)');
      console.log('  1. Tek bir sipariş onaylandı, diğeri stok yetersizliği nedeniyle güvenle engellendi.');
      console.log('  2. Stok eksiye düşmedi (Son Stok: 0).');
      console.log('  3. PostgreSQL FOR UPDATE satır kilitleme kuralı tam olarak sağlandı.');
      console.log('================================================================\n');
    } else {
      console.error('\n⚠️ TEST BAŞARISIZ: Stok bütünlüğü bozuldu!');
      process.exitCode = 1;
    }
  } finally {
    try {
      if (testProductId) {
        const orders = await getAll('SELECT DISTINCT order_id FROM order_items WHERE product_id = $1', [testProductId]);
        for (const o of orders) {
          await execute('DELETE FROM orders WHERE id = $1', [o.order_id]);
        }
        await execute('DELETE FROM carts WHERE session_token IN ($1, $2)', [sessionUserA, sessionUserB]);
        await execute('DELETE FROM products WHERE id = $1', [testProductId]);
      }
    } catch (cleanErr) {
      console.warn('Test temizleme uyarısı:', cleanErr.message);
    }
    await closePool();
  }
}

if (require.main === module) {
  runConcurrencyTest().catch((err) => {
    console.error('Test hatası:', err);
    process.exit(1);
  });
}

module.exports = { runConcurrencyTest };
