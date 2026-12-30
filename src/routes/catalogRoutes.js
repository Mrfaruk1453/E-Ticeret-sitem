const express = require('express');
const router = express.Router();
const catalogService = require('../services/catalogService');
const { getOne, execute } = require('../config/database');

// Get categories
router.get('/categories', async (req, res) => {
  try {
    const categories = await catalogService.getCategories();
    res.json({ success: true, data: categories });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get products list with filters, search, price range, variants, sorting, pagination
router.get('/products', async (req, res) => {
  try {
    const {
      category,
      search,
      min_price,
      max_price,
      color,
      size,
      sort,
      page,
      limit
    } = req.query;

    const minPriceCents = min_price ? Math.round(parseFloat(min_price) * 100) : undefined;
    const maxPriceCents = max_price ? Math.round(parseFloat(max_price) * 100) : undefined;

    const result = await catalogService.getProducts({
      category,
      search,
      minPriceCents,
      maxPriceCents,
      color,
      size,
      sort,
      page,
      limit
    });

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get single product by ID or Slug
router.get('/products/:identifier', async (req, res) => {
  try {
    const product = await catalogService.getProductBySlugOrId(req.params.identifier);
    if (!product) {
      return res.status(404).json({ success: false, error: 'Ürün bulunamadı.' });
    }
    res.json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get home featured and recent products
router.get('/home', async (req, res) => {
  try {
    const data = await catalogService.getHomeProducts();
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Newsletter subscription endpoint
router.post('/newsletter', async (req, res) => {
  try {
    const { email } = req.body || {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
      return res.status(400).json({ success: false, error: 'Lütfen geçerli bir e-posta adresi girin.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existing = await getOne('SELECT id FROM subscribers WHERE email = $1', [cleanEmail]);
    if (existing) {
      return res.json({ success: true, message: 'Bu e-posta adresi zaten bültenimize kayıtlı. İlginiz için teşekkürler!' });
    }

    await execute('INSERT INTO subscribers (email) VALUES ($1) ON CONFLICT (email) DO NOTHING', [cleanEmail]);
    return res.json({
      success: true,
      message: 'Tebrikler! Kruvane bültenine başarıyla abone oldunuz. İlk siparişinize özel %20 indirim kuponunuz: OGRENCI20'
    });
  } catch (err) {
    console.error('Newsletter error:', err);
    res.status(500).json({ success: false, error: 'Bülten kaydı sırasında bir hata oluştu.' });
  }
});

module.exports = router;
