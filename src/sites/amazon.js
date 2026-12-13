/**
 * Amazon site adapter. All Amazon-specific knowledge (URLs, selectors,
 * block-page detection) lives here so the session stays site-agnostic.
 * Selectors are centralized because Amazon changes its markup often.
 */

/** Replace via NAVEGATOR_HOME. No real site is hard-coded as a default. */
export const PLACEHOLDER_HOME = 'https://PLACEHOLDER-SITE.example';

export const SELECTORS = {
  result: '[data-component-type="s-search-result"]',
  consent: [
    '#sp-cc-accept',
    'input[name="acceptSubmit"]',
    '.nav-cookie-accept',
    'button[aria-label="accept cookies"]',
  ],
  blocked: ['form[action*="validateCaptcha"]', '#captchaInput', 'input[name="amzn-captchacharacters"]'],
};

const BLOCKED_TITLE = /robot check|captcha|sorry! something went wrong|¡lo sentimos!/i;

/** Runs inside the page: pulls structured data out of search result cards. */
function extractFromSearchPage(nodes, limit) {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

  /** Absolute, tracking-free product URL (decodes sponsored redirects). */
  const canonical = (raw) => {
    if (!raw) return '';
    let url;
    try {
      url = new URL(raw, location.origin);
    } catch {
      return '';
    }
    if (url.pathname.includes('/sspa/click')) {
      const inner = url.searchParams.get('url');
      if (inner) {
        try {
          url = new URL(inner.startsWith('//') ? `https:${inner}` : inner, location.origin);
        } catch {
          /* keep outer url */
        }
      }
    }
    const m = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    return m ? `${url.origin}/dp/${m[1].toUpperCase()}` : `${url.origin}${url.pathname}`;
  };

  const pickLink = (node) => {
    const anchors = [...node.querySelectorAll('a[href]')];
    const preferred = anchors.find((a) => /\/dp\/|\/gp\/product\//.test(a.getAttribute('href') ?? ''));
    return canonical((preferred ?? anchors[0])?.getAttribute('href'));
  };

  return nodes.slice(0, limit).map((node) => {
    const reviewsEl =
      node.querySelector('a[href*="#customerReviews"] span.s-underline-text') ??
      node.querySelector('span.a-size-base.s-underline-text') ??
      node.querySelector('a[href*="customerReviews"] span');

    return {
      asin: node.getAttribute('data-asin') ?? '',
      title: clean(node.querySelector('h2')?.textContent),
      link: pickLink(node),
      price: clean(node.querySelector('.a-price .a-offscreen')?.textContent),
      rating: clean(node.querySelector('.a-icon-alt')?.textContent),
      reviews: clean(reviewsEl?.textContent),
      image: node.querySelector('img.s-image')?.src ?? '',
      sponsored:
        !!node.querySelector('.puis-sponsored-label-text, [aria-label*="patrocinado" i]') ||
        !!node.querySelector('a[href*="/sspa/click"]'),
    };
  });
}

/** Runs inside the page: pulls details out of a product (/dp/) page. */
function extractProduct() {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const text = (sel) => clean(document.querySelector(sel)?.textContent);
  return {
    url: location.href.split('?')[0],
    title: text('#productTitle'),
    brand: text('#bylineInfo'),
    price: text('#corePrice_feature_div .a-offscreen') || text('.a-price .a-offscreen'),
    rating: text('#acrPopover .a-icon-alt'),
    reviews: text('#acrCustomerReviewText'),
    availability: text('#availability'),
    bullets: [...document.querySelectorAll('#feature-bullets li')]
      .map((li) => clean(li.textContent))
      .filter(Boolean),
  };
}

export const amazon = {
  name: 'amazon',
  defaultHome: PLACEHOLDER_HOME,
  resultSelector: SELECTORS.result,
  consentSelectors: SELECTORS.consent,
  blockedSelectors: SELECTORS.blocked,
  blockedTitle: BLOCKED_TITLE,
  extractResults: extractFromSearchPage,
  extractProduct,

  searchUrl(home, query) {
    const url = new URL('/s', home);
    url.searchParams.set('k', query);
    return url.toString();
  },

  productUrl(home, asinOrUrl) {
    if (/^https?:\/\//i.test(asinOrUrl)) return asinOrUrl;
    if (/^[A-Z0-9]{10}$/i.test(asinOrUrl)) return new URL(`/dp/${asinOrUrl.toUpperCase()}`, home).toString();
    throw new Error('product expects a 10-character ASIN or a full product URL');
  },
};
