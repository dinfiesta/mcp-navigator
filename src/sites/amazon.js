/**
 * Amazon-style storefront adapter. All site-specific knowledge (URLs,
 * selectors, block-page detection) lives here so the session stays
 * site-agnostic. Selectors are centralized because markup changes often.
 *
 * Test/learning code: see the disclaimer in README.md.
 */

/** Replace via NAVEGATOR_HOME. No real site is hard-coded as a default. */
export const PLACEHOLDER_HOME = 'https://PLACEHOLDER-SITE.example';

export const SELECTORS = {
  result: '[data-component-type="s-search-result"]',
  deal: '[data-testid="product-card"]',
  consent: [
    '#sp-cc-accept',
    'input[name="acceptSubmit"]',
    '.nav-cookie-accept',
    'button[aria-label="accept cookies"]',
  ],
  blocked: ['form[action*="validateCaptcha"]', '#captchaInput', 'input[name="amzn-captchacharacters"]'],
};

const BLOCKED_TITLE = /robot check|captcha|sorry! something went wrong|¡lo sentimos!/i;

/** Search sort options exposed by the tools → site query values. */
const SORT = {
  relevance: undefined,
  price_asc: 'price-asc-rank',
  price_desc: 'price-desc-rank',
  rating: 'review-rank',
  newest: 'date-desc-rank',
};

/* ---------------------------------------------------------------------------
 * In-page extractors. They are serialized by Playwright and run in the
 * browser, so they must be fully self-contained (no imports, no closures).
 * ------------------------------------------------------------------------- */

/** Search result cards. */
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

/** Cards on the deals page. */
function extractDealCards(nodes, limit) {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  return nodes.slice(0, limit).map((node) => {
    const link = node.querySelector('a[data-testid="product-card-link"]')?.href ?? '';
    const asin =
      node.querySelector('p[id^="title-"]')?.id.replace('title-', '') ||
      node.parentElement?.getAttribute('data-testid') ||
      link.match(/\/dp\/([A-Z0-9]{10})/i)?.[1] ||
      '';
    const text = clean(node.innerText.replace(/\n+/g, ' | '));
    const rating = text.match(/(\d[,.]\d)\s*\|?\s*\(([^)]+)\)/);
    return {
      asin: asin.toUpperCase(),
      title: clean(node.querySelector('p[id^="title-"] .a-truncate-full')?.textContent),
      price: clean(
        node.querySelector('[data-testid="price-section"] .a-price:not(.a-text-price) .a-offscreen')
          ?.textContent,
      ),
      list_price: clean(node.querySelector('.a-text-price .a-offscreen')?.textContent),
      rating: rating ? `${rating[1]} de 5 estrellas` : '',
      reviews: rating ? rating[2] : '',
      badges: [...node.querySelectorAll('[data-component="dui-badge"]')]
        .map((e) => clean(e.textContent))
        .filter(Boolean)
        .slice(0, 3),
      link: link ? link.split('?')[0] : '',
    };
  });
}

/** Product (/dp/) page. */
function extractProduct() {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const text = (sel) => clean(document.querySelector(sel)?.textContent);
  const pricing = document.querySelector(
    '#corePriceDisplay_desktop_feature_div, #corePrice_feature_div, #ppd',
  );
  const lowest30d =
    /precio m[ií]n\.?\s*(?:de\s*)?30\s*d|precio más bajo de los últimos 30 días|lowest price in 30 days/i;
  return {
    url: location.href.split('?')[0],
    title: text('#productTitle'),
    brand: text('#bylineInfo'),
    price: text('#corePrice_feature_div .a-offscreen') || text('.a-price .a-offscreen'),
    list_price:
      text('.basisPrice .a-offscreen') ||
      text('#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen'),
    savings: text('.savingsPercentage'),
    lowest_price_30d_badge: lowest30d.test(clean(pricing?.innerText)),
    rating: text('#acrPopover .a-icon-alt'),
    reviews: text('#acrCustomerReviewText'),
    availability: clean(document.querySelector('#availability')?.innerText).replace(/\s*\{.*\}\s*$/, ''),
    bullets: [...document.querySelectorAll('#feature-bullets li')]
      .map((li) => clean(li.textContent))
      .filter(Boolean),
  };
}

/** Reviews shown on the product page (the dedicated reviews page requires a sign-in). */
function extractReviews() {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const BODY = '[data-hook="review-body"], [data-hook="reviewRichContentContainer"]';
  const TITLE = '[data-hook="review-title"], [data-hook="reviewTitle"]';
  return [...document.querySelectorAll('[data-hook="review"]')]
    .filter((r) => !r.id.startsWith('carouselModal') && r.querySelector(BODY))
    .map((r) => {
      const titleEl = r.querySelector(TITLE);
      const titleParts = [...(titleEl?.querySelectorAll('span') ?? [])]
        .map((s) => clean(s.textContent))
        .filter(Boolean);
      const title =
        titleParts.filter((t) => !/de 5 estrellas|out of 5 stars/i.test(t)).pop() ??
        clean(titleEl?.textContent);
      return {
        rating: clean(r.querySelector('[data-hook$="star-rating"] .a-icon-alt, .a-icon-alt')?.textContent),
        title,
        date: clean(r.querySelector('[data-hook="review-date"]')?.textContent),
        verified: !!r.querySelector('[data-hook="avp-badge"]'),
        helpful: clean(r.querySelector('[data-hook="helpful-vote-statement"]')?.textContent),
        body: clean(r.querySelector(BODY)?.textContent).slice(0, 800),
      };
    });
}

export const amazon = {
  name: 'amazon',
  defaultHome: PLACEHOLDER_HOME,
  resultSelector: SELECTORS.result,
  dealSelector: SELECTORS.deal,
  consentSelectors: SELECTORS.consent,
  blockedSelectors: SELECTORS.blocked,
  blockedTitle: BLOCKED_TITLE,
  sortOptions: Object.keys(SORT),
  extractResults: extractFromSearchPage,
  extractDeals: extractDealCards,
  extractProduct,
  extractReviews,

  searchUrl(home, query, { sort, minPrice, maxPrice } = {}) {
    const url = new URL('/s', home);
    url.searchParams.set('k', query);
    if (sort && SORT[sort]) url.searchParams.set('s', SORT[sort]);
    if (minPrice != null) url.searchParams.set('low-price', String(minPrice));
    if (maxPrice != null) url.searchParams.set('high-price', String(maxPrice));
    return url.toString();
  },

  dealsUrl(home) {
    return new URL('/deals', home).toString();
  },

  productUrl(home, asinOrUrl) {
    if (/^https?:\/\//i.test(asinOrUrl)) return asinOrUrl;
    if (/^[A-Z0-9]{10}$/i.test(asinOrUrl)) return new URL(`/dp/${asinOrUrl.toUpperCase()}`, home).toString();
    throw new Error('expected a 10-character ASIN or a full product URL');
  },
};
