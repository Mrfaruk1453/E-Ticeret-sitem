/**
 * Google reCAPTCHA v2 Doğrulama Servisi
 *
 * Ortam değişkenleri (RECAPTCHA_SITE_KEY, RECAPTCHA_SECRET_KEY) tanımlıysa
 * production anahtarlarını, tanımlı değilse Google'ın resmi test anahtarlarını kullanır.
 */

const GOOGLE_TEST_SITE_KEY = '6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI';
const GOOGLE_TEST_SECRET_KEY = '6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe';

function getSiteKey() {
  return process.env.RECAPTCHA_SITE_KEY || GOOGLE_TEST_SITE_KEY;
}

function getSecretKey() {
  return process.env.RECAPTCHA_SECRET_KEY || GOOGLE_TEST_SECRET_KEY;
}

function isUsingTestKeys() {
  return !process.env.RECAPTCHA_SITE_KEY || !process.env.RECAPTCHA_SECRET_KEY;
}

/**
 * Google siteverify API'si ile reCAPTCHA v2 token doğrulaması yapar
 * @param {string} token - İstemciden gelen g-recaptcha-response tokeni
 * @param {string} [remoteIp] - Kullanıcının IP adresi
 * @returns {Promise<{ valid: boolean, error?: string }>}
 */
async function verifyRecaptcha(token, remoteIp) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return { valid: false, error: 'Lütfen "Ben robot değilim" güvenlik doğrulamasını tamamlayınız.' };
  }

  try {
    const params = new URLSearchParams();
    params.append('secret', getSecretKey());
    params.append('response', token.trim());
    if (remoteIp) {
      params.append('remoteip', remoteIp);
    }

    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await response.json();
    if (data && data.success) {
      return { valid: true };
    }

    return {
      valid: false,
      error: 'reCAPTCHA güvenlik doğrulaması başarısız oldu. Lütfen tekrar deneyiniz.'
    };
  } catch (err) {
    // Ağ kesintisi durumunda test anahtarlarında engelleme yapma, production'da reddet
    if (isUsingTestKeys()) {
      console.warn('reCAPTCHA doğrulama ağına ulaşılamadı (test modu):', err.message);
      return { valid: true };
    }
    return {
      valid: false,
      error: 'Güvenlik doğrulama sunucusuna bağlanılamadı. Lütfen tekrar deneyiniz.'
    };
  }
}

module.exports = {
  getSiteKey,
  isUsingTestKeys,
  verifyRecaptcha
};
