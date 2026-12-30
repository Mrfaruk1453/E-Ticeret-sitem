/**
 * MultiShop Ortak Yardımcı Fonksiyonlar
 * Kuruş Para Formatlama, Sepet Sayacı, Slide-Over Sepet Yan Paneli, Favoriler ve Bildirimler
 */

// Kuruş tamsayısını Türk Lirası para birimine dönüştürür
function formatMoney(cents) {
  if (cents === null || cents === undefined || isNaN(cents)) return '0,00 TL';
  return (cents / 100).toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) + ' TL';
}

// Tek seferlik eski/bozuk sepet önbelleği temizliği (hayalet 12 ürün bug fix)
(function migrateCartCacheOnce() {
  try {
    if (localStorage.getItem('multishop_cart_cache_v') !== '2') {
      localStorage.removeItem('multishop_cart_items');
      localStorage.removeItem('multishop_cart_coupon');
      localStorage.setItem('multishop_cart_cache_v', '2');
    }
  } catch (e) {}
})();

// Sunucudan gelen güncel sepet durumunu yerel önbellekle senkronize eder
function syncLocalCartCache(cart) {
  try {
    if (cart && Array.isArray(cart.items) && cart.items.length > 0) {
      localStorage.setItem('multishop_cart_items', JSON.stringify(cart.items));
      if (cart.coupon && cart.coupon.code) {
        localStorage.setItem('multishop_cart_coupon', cart.coupon.code);
      } else {
        localStorage.removeItem('multishop_cart_coupon');
      }
    } else {
      localStorage.removeItem('multishop_cart_items');
      localStorage.removeItem('multishop_cart_coupon');
    }
  } catch (e) {}
}

let _cartSyncInFlight = null;

// Navigasyon çubuğundaki sepet sayacını günceller
async function updateNavCartBadge(cartDataOverride = null) {
  try {
    let data = cartDataOverride ? { success: true, cart: cartDataOverride } : null;

    if (!data) {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      data = await res.json();

      // Multi-instance serverless resilience: if server cart is empty but local cache has valid items, auto-sync once
      if (data.success && (!data.cart || !data.cart.items || data.cart.items.length === 0)) {
        try {
          const cached = JSON.parse(localStorage.getItem('multishop_cart_items') || '[]');
          const coupon = localStorage.getItem('multishop_cart_coupon') || '';
          if (cached.length > 0) {
            if (!_cartSyncInFlight) {
              _cartSyncInFlight = fetch('/api/cart/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items: cached, couponCode: coupon })
              }).then(r => r.json()).finally(() => { _cartSyncInFlight = null; });
            }
            const syncData = await _cartSyncInFlight;
            if (syncData && syncData.success && syncData.cart) {
              data = syncData;
            }
          }
        } catch (e) {}
      }
    }

    if (data && data.success && data.cart) {
      const badges = document.querySelectorAll('.cart-badge');
      const newCount = data.cart.item_count || 0;
      badges.forEach(b => {
        const prevCount = parseInt(b.textContent || '0', 10);
        b.textContent = newCount;
        if (newCount !== prevCount) {
          b.classList.remove('badge-bounce');
          requestAnimationFrame(() => {
            b.classList.add('badge-bounce');
          });
        }
      });

      syncLocalCartCache(data.cart);
      return data.cart;
    }
  } catch (err) {
    console.warn('Sepet sayısı alınamadı:', err);
  }
  return null;
}

// Sayfa üzerinde modern bildirim (Toast / Alert) gösterir
function showToast(message, type = 'success') {
  let toastContainer = document.getElementById('toast-container');
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.id = 'toast-container';
    toastContainer.style.position = 'fixed';
    toastContainer.style.top = '24px';
    toastContainer.style.right = '24px';
    toastContainer.style.zIndex = '99999';
    document.body.appendChild(toastContainer);
  }

  const alertDiv = document.createElement('div');
  const bgClass = type === 'success' ? 'alert-success' : (type === 'danger' || type === 'error' ? 'alert-danger' : 'alert-info');
  const icon = type === 'success' ? 'fa-check-circle' : (type === 'danger' || type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle');

  alertDiv.className = `alert ${bgClass} alert-dismissible fade show shadow-lg mb-2`;
  alertDiv.style.minWidth = '290px';
  alertDiv.style.borderRadius = '8px';
  alertDiv.style.fontSize = '14px';
  alertDiv.style.border = 'none';
  alertDiv.innerHTML = `
    <div class="d-flex align-items-center">
      <i class="fa ${icon} mr-2 fa-lg"></i>
      <strong class="flex-grow-1">${message}</strong>
      <button type="button" class="close ml-2" data-dismiss="alert" style="outline: none;">&times;</button>
    </div>
  `;

  toastContainer.appendChild(alertDiv);

  setTimeout(() => {
    alertDiv.classList.remove('show');
    setTimeout(() => alertDiv.remove(), 300);
  }, 4000);
}

// Kupon Kodunu Panoya Kopyalar
function copyCouponCode(code) {
  navigator.clipboard.writeText(code).then(() => {
    showToast(`🎉 "${code}" kupon kodu kopyalandı! Sepette hemen kullanabilirsiniz.`, 'info');
  }).catch(() => {
    showToast(`Kupon Kodu: ${code}`, 'info');
  });
}

/* ==========================================================================
   Favoriler (Wishlist) Sistemi (LocalStorage)
   ========================================================================== */
function getWishlist() {
  try {
    const list = localStorage.getItem('multishop_wishlist');
    return list ? JSON.parse(list) : [];
  } catch (e) {
    return [];
  }
}

function isWishlisted(productId) {
  const list = getWishlist();
  return list.includes(Number(productId));
}

function toggleWishlist(productId, productName = 'Ürün') {
  const pId = Number(productId);
  let list = getWishlist();
  const exists = list.includes(pId);

  if (exists) {
    list = list.filter(id => id !== pId);
    showToast(`${productName} favorilerden çıkarıldı.`, 'info');
  } else {
    list.push(pId);
    showToast(`❤️ ${productName} favorilerinize eklendi!`, 'success');
  }

  localStorage.setItem('multishop_wishlist', JSON.stringify(list));
  updateWishlistBadge();

  // Sayfadaki tüm eşleşen kalp butonlarını güncelle
  document.querySelectorAll(`.btn-wishlist[data-product-id="${pId}"]`).forEach(btn => {
    if (exists) {
      btn.classList.remove('active');
      btn.innerHTML = '<i class="far fa-heart"></i>';
    } else {
      btn.classList.add('active');
      btn.innerHTML = '<i class="fas fa-heart"></i>';
    }
  });
}

function updateWishlistBadge() {
  const count = getWishlist().length;
  document.querySelectorAll('.wishlist-badge').forEach(b => {
    b.textContent = count;
  });
}

/* ==========================================================================
   Slide-Over Cart Drawer (Sağdan Açılan Mini Sepet Yan Paneli)
   ========================================================================== */
function ensureCartDrawerElements() {
  let overlay = document.getElementById('cart-drawer-overlay');
  let drawer = document.getElementById('cart-drawer');

  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'cart-drawer-overlay';
    overlay.className = 'cart-drawer-overlay';
    overlay.onclick = closeCartDrawer;
    document.body.appendChild(overlay);
  }

  if (!drawer) {
    drawer = document.createElement('div');
    drawer.id = 'cart-drawer';
    drawer.className = 'cart-drawer';
    drawer.innerHTML = `
      <div class="cart-drawer-header">
        <h5 class="cart-drawer-title"><i class="fa fa-shopping-bag text-primary mr-2"></i>Alışveriş Sepetim</h5>
        <button class="cart-drawer-close" onclick="closeCartDrawer()">&times;</button>
      </div>
      <div id="cart-drawer-shipping-box" class="free-shipping-box"></div>
      <div id="cart-drawer-items" class="cart-drawer-body">
        <div class="cart-drawer-empty">
          <i class="fa fa-shopping-cart cart-drawer-empty-icon"></i>
          <h6>Sepetiniz Yükleniyor...</h6>
        </div>
      </div>
      <div id="cart-drawer-footer" class="cart-drawer-footer" style="display: none;"></div>
    `;
    document.body.appendChild(drawer);
  }

  return { overlay, drawer };
}

async function openCartDrawer() {
  const { overlay, drawer } = ensureCartDrawerElements();
  overlay.classList.add('is-open');
  drawer.classList.add('is-open');
  document.body.style.overflow = 'hidden';

  await renderCartDrawer();
}

function closeCartDrawer() {
  const overlay = document.getElementById('cart-drawer-overlay');
  const drawer = document.getElementById('cart-drawer');
  if (overlay) overlay.classList.remove('is-open');
  if (drawer) drawer.classList.remove('is-open');
  document.body.style.overflow = '';
}

async function renderCartDrawer(cartOverride = null) {
  const itemsContainer = document.getElementById('cart-drawer-items');
  const shippingBox = document.getElementById('cart-drawer-shipping-box');
  const footerBox = document.getElementById('cart-drawer-footer');

  try {
    let cart = cartOverride;
    if (!cart) {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success || !json.cart) return;
      cart = json.cart;
    }

    updateNavCartBadge(cart);

    // Ücretsiz Kargo İlerleme Çubuğu (500 TL = 50000 kuruş)
    const thresholdCents = 50000;
    const subtotal = cart.subtotal_cents || 0;
    const remaining = Math.max(0, thresholdCents - subtotal);
    const percent = Math.min(100, Math.round((subtotal / thresholdCents) * 100));

    if (shippingBox) {
      if (percent >= 100) {
        shippingBox.innerHTML = `
          <div class="free-shipping-text">
            <span><i class="fa fa-check-circle text-success mr-1"></i> <strong>Tebrikler!</strong> Kargonuz <strong>Ücretsiz</strong>!</span>
            <span class="text-success font-weight-bold">%100</span>
          </div>
          <div class="free-shipping-bar-bg">
            <div class="free-shipping-bar-fill success" style="width: 100%;"></div>
          </div>
        `;
      } else {
        shippingBox.innerHTML = `
          <div class="free-shipping-text">
            <span>Ücretsiz Kargo için <strong>${formatMoney(remaining)}</strong> daha ekleyin</span>
            <span class="text-muted font-weight-bold">%${percent}</span>
          </div>
          <div class="free-shipping-bar-bg">
            <div class="free-shipping-bar-fill" style="width: ${percent}%;"></div>
          </div>
        `;
      }
    }

    // Sepet Boşsa
    if (!cart.items || cart.items.length === 0) {
      itemsContainer.innerHTML = `
        <div class="cart-drawer-empty">
          <i class="fa fa-shopping-bag cart-drawer-empty-icon"></i>
          <h5 class="font-weight-bold text-dark mb-2">Sepetiniz Boş</h5>
          <p class="small text-muted mb-4">Yeni sezon koleksiyonlarımıza göz atarak sepetinizi doldurabilirsiniz.</p>
          <a href="/shop.html" class="btn btn-primary btn-sm px-4 font-weight-bold" onclick="closeCartDrawer()">Alışverişe Başla</a>
        </div>
      `;
      if (footerBox) footerBox.style.display = 'none';
      return;
    }

    // Ürünleri Listele
    itemsContainer.innerHTML = cart.items.map(item => `
      <div class="cart-drawer-item">
        <img src="${item.product_image || 'img/product-1.jpg'}" alt="${item.product_name}" class="cart-drawer-item-img">
        <div class="cart-drawer-item-info">
          <a href="/detail.html?slug=${item.product_slug}" class="cart-drawer-item-name" title="${item.product_name}">
            ${item.product_name}
          </a>
          <div class="cart-drawer-item-meta">
            <span class="badge badge-light border">${item.size || 'Standart'}</span>
            <span class="badge badge-light border ml-1">${item.color || 'Standart'}</span>
          </div>
          <div class="cart-drawer-item-actions">
            <div class="cart-stepper">
              <button class="cart-stepper-btn" onclick="updateDrawerItemQty(${item.cart_item_id}, ${item.quantity - 1})">-</button>
              <span class="cart-stepper-val">${item.quantity}</span>
              <button class="cart-stepper-btn" onclick="updateDrawerItemQty(${item.cart_item_id}, ${item.quantity + 1})">+</button>
            </div>
            <span class="cart-drawer-item-price">${formatMoney(item.item_total_cents)}</span>
            <button class="cart-drawer-item-remove" onclick="removeDrawerItem(${item.cart_item_id})" title="Sil">
              <i class="fa fa-trash-alt"></i>
            </button>
          </div>
        </div>
      </div>
    `).join('');

    // Alt Toplam ve Butonlar
    if (footerBox) {
      footerBox.style.display = 'block';
      footerBox.innerHTML = `
        <div class="cart-drawer-summary-row">
          <span>Ara Toplam:</span>
          <span>${formatMoney(cart.subtotal_cents)}</span>
        </div>
        ${cart.discount_cents > 0 ? `
          <div class="cart-drawer-summary-row text-success">
            <span>İndirim (${cart.coupon?.code || 'Kupon'}):</span>
            <span>-${formatMoney(cart.discount_cents)}</span>
          </div>
        ` : ''}
        <div class="cart-drawer-summary-row">
          <span>Kargo:</span>
          <span>${percent >= 100 ? '<strong class="text-success">ÜCRETSİZ</strong>' : '49,90 TL'}</span>
        </div>
        <div class="cart-drawer-total-row">
          <span>Toplam Tutar:</span>
          <span class="text-primary">${formatMoney(cart.total_cents)}</span>
        </div>
        <div class="cart-drawer-buttons">
          <a href="/cart.html" class="btn-drawer-cart" onclick="closeCartDrawer()">Sepete Git</a>
          <a href="/checkout.html" class="btn-drawer-checkout" onclick="closeCartDrawer()">
            <i class="fa fa-lock mr-2"></i> Siparişi Tamamla
          </a>
        </div>
        <button type="button" class="btn btn-link btn-sm text-muted btn-block mt-2 p-0" onclick="clearEntireCart()" style="font-size: 12px;">
          <i class="fa fa-trash mr-1"></i> Sepeti Temizle
        </button>
      `;
    }

  } catch (err) {
    console.error('Sepet çekilemedi:', err);
  }
}

async function updateDrawerItemQty(itemId, newQty) {
  try {
    const res = await fetch('/api/cart/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cart_item_id: itemId, quantity: newQty })
    });
    const json = await res.json();
    if (json.success) {
      syncLocalCartCache(json.cart);
      renderCartDrawer(json.cart);
    } else {
      showToast(json.error || 'Adet güncellenemedi.', 'danger');
    }
  } catch (err) {
    showToast('Bağlantı hatası.', 'danger');
  }
}

async function removeDrawerItem(itemId) {
  try {
    const res = await fetch('/api/cart/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cart_item_id: itemId })
    });
    const json = await res.json();
    if (json.success) {
      syncLocalCartCache(json.cart);
      renderCartDrawer(json.cart);
      showToast('Ürün sepetten kaldırıldı.', 'info');
    } else {
      showToast(json.error || 'Ürün kaldırılamadı.', 'danger');
    }
  } catch (err) {
    showToast('Bağlantı hatası.', 'danger');
  }
}

async function clearEntireCart() {
  try {
    const res = await fetch('/api/cart/clear', { method: 'POST' });
    const json = await res.json();
    if (json.success) {
      syncLocalCartCache(json.cart);
      renderCartDrawer(json.cart);
      if (typeof loadCart === 'function') loadCart();
      showToast('Sepetiniz tamamen temizlendi.', 'info');
    } else {
      showToast(json.error || 'Sepet temizlenemedi.', 'danger');
    }
  } catch (err) {
    showToast('Bağlantı hatası.', 'danger');
  }
}

// Kart Üzerinden Hızlı Sepete Ekleme Fonksiyonu
async function quickAddToCart(variantId, productName = 'Ürün') {
  if (!variantId) {
    showToast('Lütfen ürün detayından beden/renk seçiniz.', 'info');
    return;
  }

  try {
    const res = await fetch('/api/cart/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variant_id: Number(variantId), quantity: 1 })
    });
    const json = await res.json();
    if (json.success) {
      syncLocalCartCache(json.cart);
      updateNavCartBadge(json.cart);
      openCartDrawer();
      showToast(`✨ ${productName} sepete eklendi!`, 'success');
    } else {
      showToast(json.error || 'Sepete eklenemedi.', 'danger');
    }
  } catch (err) {
    showToast('Bağlantı hatası oluştu.', 'danger');
  }
}

/* ==========================================================================
   Scroll Reveal & Sticky Header Gözlemcisi
   ========================================================================== */

// Gerçek Bülten Kayıt Fonksiyonu (AJAX ile /api/newsletter endpointine bağlanır)
async function handleNewsletterSubmit(e, form) {
  e.preventDefault();
  const input = form.querySelector('input[type="email"]');
  const btn = form.querySelector('button[type="submit"]');
  if (!input || !input.value) return;

  const email = input.value.trim();
  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Kaydediliyor...';
  }

  try {
    const res = await fetch('/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      input.value = '';
    } else {
      showToast(data.error || 'Abonelik işlemi tamamlanamadı.', 'danger');
    }
  } catch (err) {
    showToast('Bağlantı hatası oluştu, lütfen tekrar deneyin.', 'danger');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  updateNavCartBadge();
  ensureCartDrawerElements();

  // Sticky Nav Gözlemcisi
  const navWrapper = document.querySelector('.sticky-nav-wrapper');
  if (navWrapper) {
    window.addEventListener('scroll', () => {
      if (window.scrollY > 80) {
        navWrapper.classList.add('is-scrolled');
      } else {
        navWrapper.classList.remove('is-scrolled');
      }
    });
  }

  // Scroll Reveal (Animasyonlu Yumuşak Giriş)
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });

    document.querySelectorAll('.reveal-on-scroll').forEach(el => observer.observe(el));
  } else {
    document.querySelectorAll('.reveal-on-scroll').forEach(el => el.classList.add('is-revealed'));
  }

  // Navigasyondaki sepet butonuna tıklandığında çekmeceyi aç
  document.querySelectorAll('.open-cart-drawer-trigger').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const isCartOrCheckoutPage = window.location.pathname.includes('cart.html') || window.location.pathname.includes('checkout.html');
      if (!isCartOrCheckoutPage) {
        e.preventDefault();
        openCartDrawer();
      }
    });
  });


  // Bülten Formlarını Gerçek API'ye Bağla (Sadece bülten formlarını hedefler; ödeme/iletişim formlarını etkilemez)
  document.querySelectorAll('form.newsletter-form').forEach(form => {
    form.removeAttribute('onsubmit');
    form.addEventListener('submit', (e) => handleNewsletterSubmit(e, form));
  });

  // İletişim Formunu Gerçek /api/contact Uç Noktasına Bağla (reCAPTCHA v2 destekli)
  const contactForm = document.getElementById('contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('name')?.value.trim();
      const email = document.getElementById('email')?.value.trim();
      const subject = document.getElementById('subject')?.value.trim();
      const message = document.getElementById('message')?.value.trim();
      const successBox = document.getElementById('success');
      const btn = document.getElementById('sendMessageButton');

      if (!name || !email || !email.includes('@') || !message) {
        showToast('Lütfen adınız, geçerli e-posta adresiniz ve mesajınızı giriniz.', 'danger');
        return;
      }

      const recaptchaToken = getRecaptchaToken('contact-recaptcha');
      if (document.getElementById('contact-recaptcha') && !recaptchaToken) {
        showToast('Lütfen "Ben robot değilim" güvenlik doğrulamasını işaretleyiniz.', 'danger');
        return;
      }

      const origHtml = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa fa-spinner fa-spin mr-1"></i> Gönderiliyor...';
      }

      try {
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, subject, message, recaptchaToken })
        });
        const data = await res.json();
        if (data.success) {
          if (successBox) {
            successBox.innerHTML = `<div class="alert alert-success alert-dismissible fade show"><strong>${data.message}</strong><button type="button" class="close" data-dismiss="alert">&times;</button></div>`;
          }
          showToast(data.message, 'success');
          contactForm.reset();
          resetRecaptchaWidget('contact-recaptcha');
        } else {
          showToast(data.error || 'Mesaj gönderilemedi.', 'danger');
          resetRecaptchaWidget('contact-recaptcha');
        }
      } catch (err) {
        showToast('Bağlantı hatası oluştu, lütfen tekrar deneyin.', 'danger');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = origHtml;
        }
      }
    });
  }

  // Arama formu + Canlı Arama Önerileri (Autocomplete)
  const searchForms = document.querySelectorAll('.header-search-form');
  searchForms.forEach(form => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = form.querySelector('input[type="text"]');
      if (input) {
        const query = encodeURIComponent(input.value.trim());
        window.location.href = `/shop.html?search=${query}`;
      }
    });
    initLiveSearchAutocomplete(form);
  });

  // Profesyonel E-Ticaret Modüllerini Başlat
  initTopbarQuickActions();
  updateWishlistBadge();
  initWhatsAppButton();
  initRecaptchaWidgets();
});

/* ==========================================================================
   Google reCAPTCHA v2 Dinamik Yükleyici ve Yönetici
   ========================================================================== */
const _recaptchaWidgetIds = {};
let _recaptchaScriptLoading = null;

async function initRecaptchaWidgets() {
  const slots = document.querySelectorAll('.recaptcha-slot');
  if (!slots.length) return;

  try {
    const res = await fetch('/api/config/recaptcha');
    const cfg = await res.json();
    if (!cfg.success || !cfg.siteKey) return;

    await loadRecaptchaScript();

    slots.forEach(slot => {
      const slotId = slot.id || ('recaptcha-' + Math.random().toString(36).slice(2, 8));
      slot.id = slotId;
      if (_recaptchaWidgetIds[slotId] !== undefined) return;
      slot.innerHTML = '';
      if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
        _recaptchaWidgetIds[slotId] = window.grecaptcha.render(slot, {
          sitekey: cfg.siteKey,
          theme: 'light'
        });
      }
    });
  } catch (err) {
    console.warn('reCAPTCHA yüklenemedi:', err);
  }
}

function loadRecaptchaScript() {
  if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
    return Promise.resolve();
  }
  if (_recaptchaScriptLoading) return _recaptchaScriptLoading;

  _recaptchaScriptLoading = new Promise((resolve, reject) => {
    window.__onRecaptchaApiReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.google.com/recaptcha/api.js?hl=tr&render=explicit&onload=__onRecaptchaApiReady';
    s.async = true;
    s.defer = true;
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return _recaptchaScriptLoading;
}

function getRecaptchaToken(slotId) {
  try {
    if (!window.grecaptcha) return '';
    const widgetId = _recaptchaWidgetIds[slotId];
    if (widgetId !== undefined) {
      return window.grecaptcha.getResponse(widgetId) || '';
    }
    return window.grecaptcha.getResponse() || '';
  } catch (e) {
    return '';
  }
}

function resetRecaptchaWidget(slotId) {
  try {
    if (!window.grecaptcha) return;
    const widgetId = _recaptchaWidgetIds[slotId];
    if (widgetId !== undefined) {
      window.grecaptcha.reset(widgetId);
    }
  } catch (e) {}
}

/* ==========================================================================
   Topbar Hızlı Aksiyonlar (Favorilerim & Sipariş Takibi)
   ========================================================================== */
function initTopbarQuickActions() {
  const topbarCartBtn = document.querySelector('.container-fluid .open-cart-drawer-trigger');
  if (!topbarCartBtn || !topbarCartBtn.parentElement) return;
  const parent = topbarCartBtn.parentElement;
  if (parent.querySelector('.btn-order-track-trigger')) return;

  const trackBtn = document.createElement('button');
  trackBtn.type = 'button';
  trackBtn.className = 'btn btn-sm btn-outline-dark font-weight-bold mr-2 btn-order-track-trigger';
  trackBtn.style.borderRadius = '6px';
  trackBtn.innerHTML = '<i class="fa fa-truck mr-1 text-primary"></i><span class="d-none d-sm-inline">Sipariş Takip</span>';
  trackBtn.title = 'Sipariş Durumunu Sorgula';
  trackBtn.onclick = openOrderTrackModal;

  const wishBtn = document.createElement('button');
  wishBtn.type = 'button';
  wishBtn.className = 'btn btn-sm btn-outline-dark font-weight-bold mr-2 btn-wishlist-drawer-trigger';
  wishBtn.style.borderRadius = '6px';
  wishBtn.innerHTML = '<i class="fas fa-heart text-danger mr-1"></i><span class="d-none d-sm-inline">Favoriler</span> (<span class="wishlist-badge">0</span>)';
  wishBtn.title = 'Favori Ürünlerim';
  wishBtn.onclick = openWishlistDrawer;

  parent.insertBefore(trackBtn, topbarCartBtn);
  parent.insertBefore(wishBtn, topbarCartBtn);
}

/* ==========================================================================
   Favoriler Yan Paneli (Slide-Over Wishlist Drawer)
   ========================================================================== */
function ensureWishlistDrawerElements() {
  let overlay = document.getElementById('wishlist-drawer-overlay');
  let drawer = document.getElementById('wishlist-drawer');

  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'wishlist-drawer-overlay';
    overlay.className = 'cart-drawer-overlay';
    overlay.onclick = closeWishlistDrawer;
    document.body.appendChild(overlay);
  }

  if (!drawer) {
    drawer = document.createElement('div');
    drawer.id = 'wishlist-drawer';
    drawer.className = 'cart-drawer';
    drawer.innerHTML = `
      <div class="cart-drawer-header">
        <h5 class="cart-drawer-title"><i class="fas fa-heart text-danger mr-2"></i>Favori Ürünlerim</h5>
        <button class="cart-drawer-close" onclick="closeWishlistDrawer()">&times;</button>
      </div>
      <div id="wishlist-drawer-items" class="cart-drawer-body"></div>
    `;
    document.body.appendChild(drawer);
  }
  return { overlay, drawer };
}

async function openWishlistDrawer() {
  const { overlay, drawer } = ensureWishlistDrawerElements();
  overlay.classList.add('is-open');
  drawer.classList.add('is-open');
  document.body.style.overflow = 'hidden';
  await renderWishlistDrawer();
}

function closeWishlistDrawer() {
  document.getElementById('wishlist-drawer-overlay')?.classList.remove('is-open');
  document.getElementById('wishlist-drawer')?.classList.remove('is-open');
  document.body.style.overflow = '';
}

async function renderWishlistDrawer() {
  const container = document.getElementById('wishlist-drawer-items');
  if (!container) return;

  const ids = getWishlist();
  if (!ids.length) {
    container.innerHTML = `
      <div class="cart-drawer-empty">
        <i class="far fa-heart cart-drawer-empty-icon"></i>
        <h5 class="font-weight-bold text-dark mb-2">Favori Listeniz Boş</h5>
        <p class="small text-muted mb-4">Beğendiğiniz ürünlerin üzerindeki kalp ikonuna tıklayarak buraya kaydedebilirsiniz.</p>
        <a href="/shop.html" class="btn btn-primary btn-sm px-4 font-weight-bold" onclick="closeWishlistDrawer()">Ürünleri Keşfet</a>
      </div>
    `;
    return;
  }

  container.innerHTML = '<div class="text-center py-5"><div class="spinner-border text-primary"></div></div>';

  try {
    const res = await fetch('/api/products?limit=100');
    const data = await res.json();
    const matched = (data.products || []).filter(p => ids.includes(Number(p.id)));

    if (!matched.length) {
      container.innerHTML = '<div class="text-center py-5 text-muted">Favori ürünleriniz bulunamadı.</div>';
      return;
    }

    container.innerHTML = matched.map(p => {
      const escapedName = p.name.replace(/'/g, "\\'");
      const defVar = p.variants && p.variants.find(v => v.stock > 0);
      return `
        <div class="cart-drawer-item">
          <img src="${p.image || 'img/product-1.jpg'}" alt="${p.name}" class="cart-drawer-item-img">
          <div class="cart-drawer-item-info">
            <a href="/detail.html?slug=${p.slug}" class="cart-drawer-item-name" onclick="closeWishlistDrawer()">${p.name}</a>
            <div class="font-weight-bold text-primary my-1">${formatMoney(p.base_price_cents)}</div>
            <div class="d-flex align-items-center" style="gap: 6px;">
              ${defVar ? `<button type="button" class="btn btn-xs btn-primary font-weight-bold px-2 py-1" style="font-size:11px; border-radius:4px;" onclick="closeWishlistDrawer(); quickAddToCart(${defVar.id}, '${escapedName}')"><i class="fa fa-cart-plus mr-1"></i>Sepete Ekle</button>` : ''}
              <a href="/detail.html?slug=${p.slug}" class="btn btn-xs btn-outline-dark px-2 py-1" style="font-size:11px; border-radius:4px;">İncele</a>
              <button type="button" class="cart-drawer-item-remove ml-auto" title="Favorilerden Çıkar" onclick="toggleWishlist(${p.id}, '${escapedName}'); renderWishlistDrawer();"><i class="fa fa-trash-alt"></i></button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = '<div class="alert alert-danger m-3">Favoriler yüklenemedi.</div>';
  }
}

/* ==========================================================================
   Canlı Arama Önerileri (Live Search Autocomplete)
   ========================================================================== */
function initLiveSearchAutocomplete(form) {
  const input = form.querySelector('input[type="text"]');
  if (!input) return;

  form.style.position = 'relative';
  let dropdown = form.querySelector('.live-search-dropdown');
  if (!dropdown) {
    dropdown = document.createElement('div');
    dropdown.className = 'live-search-dropdown';
    form.appendChild(dropdown);
  }

  let debounceTimer = null;
  input.setAttribute('autocomplete', 'off');

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = input.value.trim();
    if (q.length < 2) {
      dropdown.style.display = 'none';
      dropdown.innerHTML = '';
      return;
    }

    debounceTimer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(q)}&limit=5`);
        const data = await res.json();
        if (!data.success || !data.products || data.products.length === 0) {
          dropdown.innerHTML = `<div class="p-3 text-center small text-muted">"${q}" için sonuç bulunamadı.</div>`;
          dropdown.style.display = 'block';
          return;
        }

        dropdown.innerHTML = data.products.map(p => `
          <a href="/detail.html?slug=${p.slug}" class="live-search-item">
            <img src="${p.image || 'img/product-1.jpg'}" alt="${p.name}">
            <div class="live-search-meta">
              <div class="live-search-name">${p.name}</div>
              <div class="live-search-cat">${p.category_name || ''}</div>
            </div>
            <div class="live-search-price">${formatMoney(p.base_price_cents)}</div>
          </a>
        `).join('') + `
          <a href="/shop.html?search=${encodeURIComponent(q)}" class="live-search-all">
            Tüm sonuçları gör (${data.pagination ? data.pagination.total : data.products.length}) <i class="fa fa-arrow-right ml-1"></i>
          </a>
        `;
        dropdown.style.display = 'block';
      } catch (e) {}
    }, 240);
  });

  document.addEventListener('click', (e) => {
    if (!form.contains(e.target)) {
      dropdown.style.display = 'none';
    }
  });
}

/* ==========================================================================
   Sipariş Takip Modalı ("Siparişim Nerede?")
   ========================================================================== */
function openOrderTrackModal() {
  let modal = document.getElementById('order-track-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'order-track-modal';
    modal.className = 'custom-modal-backdrop';
    modal.innerHTML = `
      <div class="custom-modal-card">
        <div class="d-flex justify-content-between align-items-center border-bottom pb-3 mb-3">
          <h5 class="m-0 font-weight-bold"><i class="fa fa-shipping-fast text-primary mr-2"></i>Sipariş Takip Sorgulama</h5>
          <button type="button" class="close" onclick="closeOrderTrackModal()">&times;</button>
        </div>
        <p class="small text-muted mb-3">Sipariş numaranızı girerek kargo ve hazırlık durumunu anlık olarak takip edebilirsiniz.</p>
        <form id="order-track-form">
          <div class="input-group mb-3">
            <input type="text" id="order-track-input" class="form-control font-weight-bold" placeholder="Örn: ORD-123456-ABCD" required>
            <div class="input-group-append">
              <button type="submit" class="btn btn-primary font-weight-bold px-4">Sorgula</button>
            </div>
          </div>
        </form>
        <div id="recent-local-orders-box"></div>
      </div>
    `;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeOrderTrackModal();
    });
    document.body.appendChild(modal);

    document.getElementById('order-track-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById('order-track-input').value.trim();
      if (val) {
        window.location.href = `/order-success.html?order=${encodeURIComponent(val)}`;
      }
    });
  }

  // Son siparişleri listele
  const recentBox = document.getElementById('recent-local-orders-box');
  if (recentBox) {
    try {
      const orders = JSON.parse(localStorage.getItem('multishop_user_orders') || '[]');
      if (orders.length > 0) {
        recentBox.innerHTML = `
          <div class="border-top pt-3 mt-2">
            <div class="small font-weight-bold text-dark mb-2">Bu Tarayıcıdaki Son Siparişleriniz:</div>
            <div class="list-group list-group-flush">
              ${orders.slice(0, 3).map(o => `
                <a href="/order-success.html?order=${encodeURIComponent(o.order_number)}" class="list-group-item list-group-item-action px-2 py-2 d-flex justify-content-between align-items-center small">
                  <span><strong>${o.order_number}</strong></span>
                  <span class="badge badge-primary">${formatMoney(o.total_cents || 0)}</span>
                </a>
              `).join('')}
            </div>
          </div>
        `;
      } else {
        recentBox.innerHTML = '';
      }
    } catch (e) {}
  }

  modal.classList.add('is-open');
  setTimeout(() => document.getElementById('order-track-input')?.focus(), 100);
}

function closeOrderTrackModal() {
  document.getElementById('order-track-modal')?.classList.remove('is-open');
}

/* ==========================================================================
   WhatsApp Hızlı Destek Butonu
   ========================================================================== */
function initWhatsAppButton() {
  if (window.location.pathname.includes('admin')) return;
  if (document.getElementById('whatsapp-float-btn')) return;

  const wa = document.createElement('a');
  wa.id = 'whatsapp-float-btn';
  wa.href = 'https://wa.me/905513514680?text=Merhaba%2C%20MultiShop%20%C3%BCr%C3%BCnleri%20hakk%C4%B1nda%20bilgi%20almak%20istiyorum.';
  wa.target = '_blank';
  wa.rel = 'noopener noreferrer';
  wa.title = 'WhatsApp Canlı Destek';
  wa.setAttribute('aria-label', 'WhatsApp Canlı Destek');
  wa.innerHTML = '<i class="fab fa-whatsapp"></i>';
  document.body.appendChild(wa);
}
