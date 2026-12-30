/**
 * MultiShop Ürün Detay & Varyant Yönetimi Scripti
 * Beden, Renk Seçimi, Anlık Stok Takibi ve "Tükendi" Durumu
 */

let currentProduct = null;
let selectedSize = null;
let selectedColor = null;
let selectedVariant = null;

document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(window.location.search);
  let slug = params.get('slug') || params.get('id');
  if (!slug && window.location.pathname.startsWith('/urun/')) {
    slug = window.location.pathname.replace('/urun/', '').split('/')[0];
  }

  if (!slug) {
    window.location.href = '/shop.html';
    return;
  }

  await loadProductDetail(slug);
});

async function loadProductDetail(slug) {
  try {
    const res = await fetch(`/api/products/${slug}`);
    const data = await res.json();

    if (!data.success || !data.data) {
      document.getElementById('product-detail-container').innerHTML = `
        <div class="col-12 text-center py-5">
          <h3>Ürün bulunamadı.</h3>
          <a href="/shop.html" class="btn btn-primary mt-3">Mağazaya Dön</a>
        </div>
      `;
      return;
    }

    currentProduct = data.data;
    renderProductDetail(currentProduct);
  } catch (err) {
    console.error('Ürün detay hatası:', err);
  }
}

function renderProductDetail(p) {
  // Update breadcrumbs and titles
  
  // Dynamic SEO Meta Tags
  document.title = `${p.name} | MultiShop Lüks Moda`;

  let descMeta = document.querySelector('meta[name="description"]');
  if (!descMeta) {
    descMeta = document.createElement('meta');
    descMeta.name = 'description';
    document.head.appendChild(descMeta);
  }
  const cleanDesc = (p.description || `${p.name} en seçkin kumaş kalitesi ve modern kesimleriyle MultiShop'ta.`).substring(0, 160);
  descMeta.content = cleanDesc;

  let canonicalLink = document.querySelector('link[rel="canonical"]');
  if (!canonicalLink) {
    canonicalLink = document.createElement('link');
    canonicalLink.rel = 'canonical';
    document.head.appendChild(canonicalLink);
  }
  canonicalLink.href = `https://e-ticeret-sitem.vercel.app/detail.html?slug=${p.slug}`;

  const setMetaProp = (prop, val) => {
    let el = document.querySelector(`meta[property="${prop}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute('property', prop);
      document.head.appendChild(el);
    }
    el.content = val;
  };
  setMetaProp('og:title', `${p.name} | MultiShop`);
  setMetaProp('og:description', cleanDesc);
  setMetaProp('og:image', p.image || 'https://e-ticeret-sitem.vercel.app/img/carousel-1.jpg');
  setMetaProp('og:url', `https://e-ticeret-sitem.vercel.app/detail.html?slug=${p.slug}`);

  // Inject Product & Breadcrumb JSON-LD Schema
  let schemaScript = document.getElementById('product-jsonld');
  if (!schemaScript) {
    schemaScript = document.createElement('script');
    schemaScript.id = 'product-jsonld';
    schemaScript.type = 'application/ld+json';
    document.head.appendChild(schemaScript);
  }

  const inStock = (p.total_stock > 0);
  const productSchema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Product",
        "@id": `https://e-ticeret-sitem.vercel.app/detail.html?slug=${p.slug}#product`,
        "name": p.name,
        "image": [p.image || "https://e-ticeret-sitem.vercel.app/img/carousel-1.jpg"],
        "description": p.description || p.name,
        "sku": (p.variants && p.variants[0] && p.variants[0].sku) ? p.variants[0].sku : `MS-${p.id}`,
        "brand": {
          "@type": "Brand",
          "name": "MultiShop"
        },
        "offers": {
          "@type": "Offer",
          "priceCurrency": "TRY",
          "price": (p.base_price_cents / 100).toFixed(2),
          "availability": inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          "url": `https://e-ticeret-sitem.vercel.app/detail.html?slug=${p.slug}`,
          "seller": {
            "@type": "Organization",
            "name": "MultiShop"
          }
        },
        ...(p.review_count > 0 ? {
          "aggregateRating": {
            "@type": "AggregateRating",
            "ratingValue": p.rating ? p.rating.toFixed(1) : "5.0",
            "reviewCount": p.review_count
          }
        } : {})
      },
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          {
            "@type": "ListItem",
            "position": 1,
            "name": "Anasayfa",
            "item": "https://e-ticeret-sitem.vercel.app/"
          },
          {
            "@type": "ListItem",
            "position": 2,
            "name": p.category_name || "Koleksiyon",
            "item": `https://e-ticeret-sitem.vercel.app/shop.html?category=${p.category_slug}`
          },
          {
            "@type": "ListItem",
            "position": 3,
            "name": p.name,
            "item": `https://e-ticeret-sitem.vercel.app/detail.html?slug=${p.slug}`
          }
        ]
      }
    ]
  };
  schemaScript.textContent = JSON.stringify(productSchema, null, 2);

  const nameEls = document.querySelectorAll('.product-title');
  nameEls.forEach(el => el.textContent = p.name);

  const catEls = document.querySelectorAll('.product-category');
  catEls.forEach(el => {
    el.textContent = p.category_name || '';
    if (el.tagName === 'A') el.href = `/shop.html?category=${p.category_slug}`;
  });

  // Base price
  document.getElementById('product-price').textContent = formatMoney(p.base_price_cents);
  document.getElementById('product-description').textContent = p.description || 'Kaliteli ve şık tasarım.';
  document.getElementById('product-reviews-count').textContent = `(${p.review_count} Değerlendirme)`;
  document.getElementById('product-rating-val').textContent = p.rating.toFixed(1);

  // Images with Smooth Loading State
  const mainImg = document.getElementById('product-main-image');
  const imgLoader = document.getElementById('product-img-loader');
  if (mainImg) {
    if (p.image) {
      mainImg.src = p.image;
      mainImg.alt = p.name;
      const showImage = () => {
        if (imgLoader) {
          imgLoader.remove();
        }
        mainImg.style.opacity = '1';
      };
      if (mainImg.complete && mainImg.naturalWidth > 0) {
        showImage();
      } else {
        mainImg.onload = showImage;
        mainImg.onerror = () => {
          if (imgLoader) {
            imgLoader.innerHTML = '<span class="text-muted font-weight-bold">Görsel yüklenemedi</span>';
          }
        };
      }
    } else {
      if (imgLoader) {
        imgLoader.innerHTML = '<span class="text-muted font-weight-bold">Görsel bulunmuyor</span>';
      }
    }
  }

  // Render Size Options
  const sizeContainer = document.getElementById('variant-sizes-container');
  if (sizeContainer) {
    sizeContainer.innerHTML = p.available_sizes.map((size, idx) => `
      <div class="custom-control custom-radio custom-control-inline mr-3 mb-2">
        <input type="radio" class="custom-control-input variant-size-radio" id="size-${idx}" name="size" value="${size}" ${idx === 0 ? 'checked' : ''}>
        <label class="custom-control-label font-weight-bold" for="size-${idx}" style="cursor: pointer; padding-left: 24px;">${size}</label>
      </div>
    `).join('');

    selectedSize = p.available_sizes[0];

    sizeContainer.querySelectorAll('.variant-size-radio').forEach(radio => {
      radio.addEventListener('change', (e) => {
        selectedSize = e.target.value;
        onVariantSelectionChanged();
      });
    });
  }

  // Render Color Options
  const colorContainer = document.getElementById('variant-colors-container');
  if (colorContainer) {
    colorContainer.innerHTML = p.available_colors.map((color, idx) => `
      <div class="custom-control custom-radio custom-control-inline mr-3 mb-2">
        <input type="radio" class="custom-control-input variant-color-radio" id="color-${idx}" name="color" value="${color}" ${idx === 0 ? 'checked' : ''}>
        <label class="custom-control-label font-weight-bold" for="color-${idx}" style="cursor: pointer; padding-left: 24px;">${color}</label>
      </div>
    `).join('');

    selectedColor = p.available_colors[0];

    colorContainer.querySelectorAll('.variant-color-radio').forEach(radio => {
      radio.addEventListener('change', (e) => {
        selectedColor = e.target.value;
        onVariantSelectionChanged();
      });
    });
  }

  // Initial variant check
  onVariantSelectionChanged();

  // Setup quantity controls
  const qtyInput = document.getElementById('product-quantity-input');
  const minusBtn = document.getElementById('btn-qty-minus');
  const plusBtn = document.getElementById('btn-qty-plus');

  minusBtn?.addEventListener('click', () => {
    let val = parseInt(qtyInput.value, 10) || 1;
    if (val > 1) {
      qtyInput.value = val - 1;
    }
  });

  plusBtn?.addEventListener('click', () => {
    let val = parseInt(qtyInput.value, 10) || 1;
    const maxStock = selectedVariant ? selectedVariant.stock : 1;
    if (val < maxStock) {
      qtyInput.value = val + 1;
    } else {
      showToast(`Bu varyant için en fazla ${maxStock} adet seçebilirsiniz.`, 'error');
    }
  });

  // Setup Add to Cart button
  const addToCartBtn = document.getElementById('btn-add-to-cart');
  addToCartBtn?.addEventListener('click', handleAddToCart);

  // Render related products
  renderRelatedProducts(p.related_products);

  // Track & render recently viewed products
  saveRecentlyViewed(p);
  renderRecentlyViewed(p.id);
}

// Beden veya Renk değiştiğinde çalışan stok kontrol mantığı
function onVariantSelectionChanged() {
  const stockBadge = document.getElementById('variant-stock-status');
  const skuDisplay = document.getElementById('variant-sku-display');
  const priceDisplay = document.getElementById('product-price');
  const addToCartBtn = document.getElementById('btn-add-to-cart');
  const qtyInput = document.getElementById('product-quantity-input');

  if (!currentProduct || !currentProduct.variants) return;

  // Find exact matching variant
  selectedVariant = currentProduct.variants.find(v => v.size === selectedSize && v.color === selectedColor);

  if (!selectedVariant) {
    // If exact combination doesn't exist, fallback to first variant with matching size or color
    selectedVariant = currentProduct.variants.find(v => v.size === selectedSize) || currentProduct.variants[0];
  }

  if (selectedVariant) {
    skuDisplay.textContent = `SKU: ${selectedVariant.sku}`;
    priceDisplay.textContent = formatMoney(selectedVariant.price_cents);

    if (selectedVariant.stock > 0) {
      stockBadge.innerHTML = `
        <span class="badge badge-success px-2 py-1"><i class="fa fa-check-circle mr-1"></i> Stokta ${selectedVariant.stock} Adet Var</span>
      `;
      addToCartBtn.disabled = false;
      addToCartBtn.classList.remove('btn-secondary');
      addToCartBtn.classList.add('btn-primary');
      addToCartBtn.innerHTML = '<i class="fa fa-shopping-cart mr-1"></i> Sepete Ekle';
      qtyInput.disabled = false;
      qtyInput.value = '1';
      qtyInput.max = selectedVariant.stock;
    } else {
      // Stoğu tükenen varyant "tükendi" görünmeli
      stockBadge.innerHTML = `
        <span class="badge badge-danger px-2 py-1"><i class="fa fa-times-circle mr-1"></i> TÜKENDİ</span>
      `;
      addToCartBtn.disabled = true;
      addToCartBtn.classList.remove('btn-primary');
      addToCartBtn.classList.add('btn-secondary');
      addToCartBtn.innerHTML = '<i class="fa fa-ban mr-1"></i> Tükendi (Stok Yok)';
      qtyInput.disabled = true;
      qtyInput.value = '0';
    }
  }
}

// Sepete Ekleme İsteği
async function handleAddToCart() {
  if (!selectedVariant) {
    showToast('Lütfen geçerli bir varyant seçiniz.', 'error');
    return false;
  }

  if (selectedVariant.stock <= 0) {
    showToast('Bu ürünün seçilen varyantı tükenmiştir.', 'error');
    return false;
  }

  const qtyInput = document.getElementById('product-quantity-input');
  const quantity = parseInt(qtyInput?.value, 10) || 1;

  if (quantity > selectedVariant.stock) {
    showToast(`Stok miktarından fazla ürün ekleyemezsiniz (Maks: ${selectedVariant.stock}).`, 'error');
    return false;
  }

  const btn = document.getElementById('btn-add-to-cart');
  const origText = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Ekleniyor...';
  }

  try {
    const res = await fetch('/api/cart/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variant_id: selectedVariant.id,
        quantity
      })
    });

    const data = await res.json();
    if (data.success) {
      showToast(`✨ ${currentProduct.name} (${selectedVariant.size}/${selectedVariant.color}) sepete eklendi!`, 'success');
      
      // Update client-side cache for serverless resiliency
      if (data.cart && typeof syncLocalCartCache === 'function') {
        syncLocalCartCache(data.cart);
      }

      updateNavCartBadge(data.cart || null);
      if (typeof openCartDrawer === 'function') {
        openCartDrawer();
      }
      return true;
    } else {
      showToast(data.error || 'Sepete eklenirken hata oluştu.', 'error');
      return false;
    }
  } catch (err) {
    showToast('Bağlantı hatası oluştu.', 'error');
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  }
}

window.handleAddToCart = handleAddToCart;

function renderRelatedProducts(related) {
  const container = document.getElementById('related-products-container');
  if (!container || !related || related.length === 0) return;

  container.innerHTML = related.map(p => {
    const wishlisted = typeof isWishlisted === 'function' ? isWishlisted(p.id) : false;
    const escapedName = p.name.replace(/'/g, "\\'");

    return `
      <div class="col-lg-3 col-md-4 col-sm-6 pb-4">
        <div class="modern-product-card">
          <div class="modern-product-img-wrap" style="height: 220px;">
            <a href="/detail.html?slug=${p.slug}">
              <img src="${p.image || 'img/product-1.jpg'}" alt="${p.name}" loading="lazy">
            </a>
            <button class="btn-wishlist ${wishlisted ? 'active' : ''}" 
                    data-product-id="${p.id}" 
                    onclick="toggleWishlist(${p.id}, '${escapedName}')" 
                    title="${wishlisted ? 'Favorilerden Çıkar' : 'Favoriye Ekle'}">
              <i class="${wishlisted ? 'fas fa-heart text-danger' : 'far fa-heart'}"></i>
            </button>
          </div>
          <div class="modern-product-info p-3">
            <a href="/detail.html?slug=${p.slug}" class="product-title-link mb-2" title="${p.name}">
              ${p.name}
            </a>
            <div class="product-price-current mt-1">${formatMoney(p.base_price_cents)}</div>
            <a href="/detail.html?slug=${p.slug}" class="btn btn-sm btn-outline-dark btn-block font-weight-bold mt-2" style="border-radius: 6px;">
              İncele
            </a>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

/* ==========================================================================
   Beden Rehberi (Size Guide) Modalı & Son Gezilen Ürünler
   ========================================================================== */
function openSizeGuideModal() {
  let modal = document.getElementById('size-guide-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'size-guide-modal';
    modal.className = 'custom-modal-backdrop';
    modal.innerHTML = `
      <div class="custom-modal-card" style="max-width: 540px;">
        <div class="d-flex justify-content-between align-items-center border-bottom pb-3 mb-3">
          <h5 class="m-0 font-weight-bold"><i class="fa fa-ruler-combined text-primary mr-2"></i>Beden & Ölçü Rehberi</h5>
          <button type="button" class="close" onclick="document.getElementById('size-guide-modal').classList.remove('is-open')">&times;</button>
        </div>
        <p class="small text-muted mb-3">Ölçümler santimetre (cm) cinsindendir. İki beden arasında kalırsanız rahat kalıp için bir üst bedeni tercih edebilirsiniz.</p>
        <div class="table-responsive">
          <table class="table table-bordered table-sm text-center mb-2">
            <thead class="thead-dark">
              <tr>
                <th>Beden</th>
                <th>Göğüs (cm)</th>
                <th>Bel (cm)</th>
                <th>Basen (cm)</th>
                <th>EU</th>
              </tr>
            </thead>
            <tbody>
              <tr><td><strong>XS</strong></td><td>80 - 84</td><td>62 - 66</td><td>88 - 92</td><td>34</td></tr>
              <tr><td><strong>S</strong></td><td>84 - 88</td><td>66 - 70</td><td>92 - 96</td><td>36</td></tr>
              <tr><td><strong>M</strong></td><td>88 - 94</td><td>70 - 76</td><td>96 - 102</td><td>38</td></tr>
              <tr><td><strong>L</strong></td><td>94 - 100</td><td>76 - 82</td><td>102 - 108</td><td>40</td></tr>
              <tr><td><strong>XL</strong></td><td>100 - 108</td><td>82 - 90</td><td>108 - 116</td><td>42</td></tr>
            </tbody>
          </table>
        </div>
        <small class="text-muted"><i class="fa fa-info-circle text-primary mr-1"></i> 14 gün içinde ücretsiz beden değişimi ve iade garantisi.</small>
      </div>
    `;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('is-open');
    });
    document.body.appendChild(modal);
  }
  modal.classList.add('is-open');
}
window.openSizeGuideModal = openSizeGuideModal;

function saveRecentlyViewed(p) {
  try {
    let list = JSON.parse(localStorage.getItem('multishop_recently_viewed') || '[]');
    list = list.filter(item => item.id !== p.id);
    list.unshift({
      id: p.id,
      slug: p.slug,
      name: p.name,
      image: p.image,
      base_price_cents: p.base_price_cents
    });
    localStorage.setItem('multishop_recently_viewed', JSON.stringify(list.slice(0, 8)));
  } catch (e) {}
}

function renderRecentlyViewed(currentProductId) {
  const section = document.getElementById('recently-viewed-section');
  const container = document.getElementById('recently-viewed-container');
  if (!section || !container) return;

  try {
    const list = JSON.parse(localStorage.getItem('multishop_recently_viewed') || '[]')
      .filter(item => item.id !== currentProductId)
      .slice(0, 4);

    if (list.length === 0) {
      section.style.display = 'none';
      return;
    }

    section.style.display = 'flex';
    container.innerHTML = list.map(p => `
      <div class="col-lg-3 col-md-4 col-sm-6 pb-4">
        <div class="modern-product-card">
          <div class="modern-product-img-wrap" style="height: 200px;">
            <a href="/detail.html?slug=${p.slug}">
              <img src="${p.image || 'img/product-1.jpg'}" alt="${p.name}" loading="lazy">
            </a>
          </div>
          <div class="modern-product-info p-3">
            <a href="/detail.html?slug=${p.slug}" class="product-title-link mb-2" title="${p.name}">${p.name}</a>
            <div class="product-price-current mt-1">${formatMoney(p.base_price_cents)}</div>
          </div>
        </div>
      </div>
    `).join('');
  } catch (e) {}
}
