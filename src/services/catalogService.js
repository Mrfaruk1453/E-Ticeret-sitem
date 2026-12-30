const { getAll, getOne } = require('../config/database');

/**
 * Returns all active categories with product counts
 */
async function getCategories() {
  return getAll(`
    SELECT c.*, COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.name ASC
  `);
}

/**
 * Generates search term variants to handle Turkish ASCII/UTF-8 character matching (i/ı, İ/I, ş/s, etc.).
 */
function buildSearchVariants(term) {
  const variations = new Set();
  const raw = term.trim();
  if (!raw) return [];

  variations.add(raw);
  variations.add(raw.toLowerCase());
  variations.add(raw.toUpperCase());
  variations.add(raw.toLocaleLowerCase('tr-TR'));
  variations.add(raw.toLocaleUpperCase('tr-TR'));

  const trToEn = (str) => str
    .replace(/[ıİ]/g, 'i')
    .replace(/[çÇ]/g, 'c')
    .replace(/[şŞ]/g, 's')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[öÖ]/g, 'o');

  const enLower = trToEn(raw.toLowerCase());
  variations.add(enLower);
  variations.add(enLower.toUpperCase());

  const commonPairs = [
    ['kadin', 'kadın'],
    ['erkek', 'erkek'],
    ['bebek', 'bebek'],
    ['elbise', 'elbise'],
    ['elbiseler', 'elbiseler'],
    ['gomlek', 'gömlek'],
    ['gomlekler', 'gömlekler'],
    ['ayakkabi', 'ayakkabı'],
    ['kiyafet', 'kıyafet'],
    ['kiyafetleri', 'kıyafetleri'],
    ['takim', 'takım'],
    ['tisort', 'tişört'],
    ['kazak', 'kazak'],
    ['kazaklar', 'kazaklar'],
    ['cocuk', 'çocuk'],
    ['tulum', 'tulum'],
    ['tulumlar', 'tulumlar']
  ];

  for (const [en, tr] of commonPairs) {
    if (enLower.includes(en)) {
      const replaced = enLower.replace(new RegExp(en, 'g'), tr);
      variations.add(replaced);
      variations.add(replaced.toLocaleUpperCase('tr-TR'));
      variations.add(replaced.charAt(0).toUpperCase() + replaced.slice(1));
    }
    if (raw.toLocaleLowerCase('tr-TR').includes(tr)) {
      const replaced = raw.toLocaleLowerCase('tr-TR').replace(new RegExp(tr, 'g'), en);
      variations.add(replaced);
      variations.add(replaced.toUpperCase());
      variations.add(replaced.charAt(0).toUpperCase() + replaced.slice(1));
    }
  }

  const withDotlessI = enLower.replace(/i/g, 'ı');
  variations.add(withDotlessI);
  variations.add(withDotlessI.charAt(0).toUpperCase() + withDotlessI.slice(1));
  variations.add(withDotlessI.toLocaleUpperCase('tr-TR'));

  const withDottedI = enLower.replace(/ı/g, 'i');
  variations.add(withDottedI);
  variations.add(withDottedI.charAt(0).toUpperCase() + withDottedI.slice(1));

  return Array.from(variations).filter((v) => v && v.length > 0);
}

/**
 * Filtered product catalog with search, price range, variants, sorting & pagination
 */
async function getProducts(options = {}) {
  const {
    category,
    search,
    minPriceCents,
    maxPriceCents,
    color,
    size,
    sort = 'newest',
    page = 1,
    limit = 9
  } = options;

  const whereClauses = ['1=1'];
  const params = [];
  const addParam = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (category) {
    const catStr = String(category).trim();
    if (/^\d+$/.test(catStr)) {
      const pSlug = addParam(catStr);
      const pId = addParam(parseInt(catStr, 10));
      whereClauses.push(`(c.slug = ${pSlug} OR c.id = ${pId})`);
    } else {
      const pSlug = addParam(catStr);
      whereClauses.push(`c.slug = ${pSlug}`);
    }
  }

  if (search && search.trim() !== '') {
    const variants = buildSearchVariants(search);
    const searchConditions = [];
    for (const v of variants) {
      const p = addParam(`%${v}%`);
      searchConditions.push(`(p.name ILIKE ${p} OR p.description ILIKE ${p})`);
    }
    if (searchConditions.length > 0) {
      whereClauses.push(`(${searchConditions.join(' OR ')})`);
    }
  }

  if (minPriceCents !== undefined && minPriceCents !== null && minPriceCents !== '') {
    const p = addParam(Number(minPriceCents));
    whereClauses.push(`p.base_price_cents >= ${p}`);
  }

  if (maxPriceCents !== undefined && maxPriceCents !== null && maxPriceCents !== '') {
    const p = addParam(Number(maxPriceCents));
    whereClauses.push(`p.base_price_cents <= ${p}`);
  }

  if (color && color !== 'all') {
    const p = addParam(color);
    whereClauses.push(`EXISTS (
      SELECT 1 FROM product_variants pv
      WHERE pv.product_id = p.id AND LOWER(pv.color) = LOWER(${p})
    )`);
  }

  if (size && size !== 'all') {
    const p = addParam(size);
    whereClauses.push(`EXISTS (
      SELECT 1 FROM product_variants pv
      WHERE pv.product_id = p.id AND LOWER(pv.size) = LOWER(${p})
    )`);
  }

  const whereSql = whereClauses.join(' AND ');

  // Count total matching products
  const countSql = `
    SELECT COUNT(DISTINCT p.id) AS total
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE ${whereSql}
  `;

  // Sorting
  let orderSql = 'p.created_at DESC, p.id DESC';
  if (sort === 'price-asc') {
    orderSql = 'p.base_price_cents ASC, p.id ASC';
  } else if (sort === 'price-desc') {
    orderSql = 'p.base_price_cents DESC, p.id DESC';
  } else if (sort === 'rating') {
    orderSql = 'p.rating DESC, p.review_count DESC';
  } else if (sort === 'popular') {
    orderSql = 'p.review_count DESC';
  }

  const currentPage = Math.max(1, parseInt(page, 10) || 1);
  const itemsPerPage = Math.max(1, parseInt(limit, 10) || 9);
  const offset = (currentPage - 1) * itemsPerPage;

  const dataParams = [...params, itemsPerPage, offset];
  const limitPlaceholder = `$${params.length + 1}`;
  const offsetPlaceholder = `$${params.length + 2}`;

  const dataSql = `
    SELECT
      p.*,
      c.name AS category_name,
      c.slug AS category_slug,
      COALESCE((SELECT SUM(stock) FROM product_variants WHERE product_id = p.id), 0) AS total_stock,
      (SELECT COUNT(*) FROM product_variants WHERE product_id = p.id) AS variant_count
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE ${whereSql}
    ORDER BY ${orderSql}
    LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}
  `;

  const [countRow, products] = await Promise.all([
    getOne(countSql, params),
    getAll(dataSql, dataParams)
  ]);

  const total = countRow ? countRow.total : 0;

  // Batch-load variants in 1 query (no N+1)
  if (products.length > 0) {
    const productIds = products.map((p) => p.id);
    const allVariants = await getAll(
      `SELECT id, product_id, sku, size, color, stock, price_cents
       FROM product_variants
       WHERE product_id = ANY($1::int[])
       ORDER BY id ASC`,
      [productIds]
    );

    const variantsByProduct = new Map();
    for (const v of allVariants) {
      if (!variantsByProduct.has(v.product_id)) {
        variantsByProduct.set(v.product_id, []);
      }
      variantsByProduct.get(v.product_id).push({
        id: v.id,
        sku: v.sku,
        size: v.size,
        color: v.color,
        stock: v.stock,
        price_cents: v.price_cents
      });
    }

    for (const product of products) {
      product.variants = variantsByProduct.get(product.id) || [];
    }
  }

  return {
    products,
    pagination: {
      total,
      page: currentPage,
      limit: itemsPerPage,
      totalPages: Math.ceil(total / itemsPerPage)
    }
  };
}

/**
 * Gets a single product by ID or Slug with all variants
 */
async function getProductBySlugOrId(identifier) {
  const idStr = String(identifier).trim();
  const isNumeric = /^\d+$/.test(idStr);
  const sql = isNumeric
    ? 'SELECT p.*, c.name AS category_name, c.slug AS category_slug FROM products p LEFT JOIN categories c ON p.category_id = c.id WHERE p.id = $1'
    : 'SELECT p.*, c.name AS category_name, c.slug AS category_slug FROM products p LEFT JOIN categories c ON p.category_id = c.id WHERE p.slug = $1';

  const product = await getOne(sql, [isNumeric ? parseInt(idStr, 10) : idStr]);
  if (!product) return null;

  const [variants, relatedProducts] = await Promise.all([
    getAll(
      `SELECT id, sku, size, color, stock, price_cents
       FROM product_variants
       WHERE product_id = $1
       ORDER BY id ASC`,
      [product.id]
    ),
    getAll(
      `SELECT id, name, slug, base_price_cents, image, rating, review_count
       FROM products
       WHERE category_id = $1 AND id != $2
       LIMIT 4`,
      [product.category_id, product.id]
    )
  ]);

  product.variants = variants;
  product.available_sizes = [...new Set(variants.map((v) => v.size))];
  product.available_colors = [...new Set(variants.map((v) => v.color))];
  product.total_stock = variants.reduce((acc, v) => acc + v.stock, 0);
  product.related_products = relatedProducts;

  return product;
}

/**
 * Returns featured and recent products for homepage
 */
async function getHomeProducts() {
  const [featured, recent] = await Promise.all([
    getAll(`
      SELECT p.*, c.name AS category_name,
        COALESCE((SELECT SUM(stock) FROM product_variants WHERE product_id = p.id), 0) AS total_stock,
        (SELECT id FROM product_variants WHERE product_id = p.id AND stock > 0 ORDER BY id ASC LIMIT 1) AS default_variant_id,
        (SELECT COUNT(DISTINCT color) FROM product_variants WHERE product_id = p.id) AS color_count
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.is_featured = 1
      ORDER BY p.id ASC
      LIMIT 8
    `),
    getAll(`
      SELECT p.*, c.name AS category_name,
        COALESCE((SELECT SUM(stock) FROM product_variants WHERE product_id = p.id), 0) AS total_stock,
        (SELECT id FROM product_variants WHERE product_id = p.id AND stock > 0 ORDER BY id ASC LIMIT 1) AS default_variant_id,
        (SELECT COUNT(DISTINCT color) FROM product_variants WHERE product_id = p.id) AS color_count
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 8
    `)
  ]);

  return { featured, recent };
}

module.exports = {
  getCategories,
  getProducts,
  getProductBySlugOrId,
  getHomeProducts
};
