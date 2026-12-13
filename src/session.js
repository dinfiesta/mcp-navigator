import { chromium } from 'playwright';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { amazon, PLACEHOLDER_HOME } from './sites/amazon.js';
import { assertAllowedUrl, parseAllowedDomains } from './policy.js';
import { parseEuro, parseRating, discountPct } from './util.js';

/**
 * Drives a single persistent Chrome/Chromium session.
 *
 * A persistent user-data-dir keeps cookies and localStorage across runs.
 * Educational/testing code: see the disclaimer in README.md.
 */

const CANDIDATE_BROWSERS = [
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  // Linux
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  // Windows
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

export function detectBrowserPath(env = process.env) {
  const override = env.NAVEGATOR_CHROME ?? env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (override) {
    if (!fs.existsSync(override)) throw new Error(`NAVEGATOR_CHROME points to a missing file: ${override}`);
    return override;
  }
  return CANDIDATE_BROWSERS.find((candidate) => fs.existsSync(candidate)); // undefined → bundled browser
}

const PROFILE_LOCK =
  /ProcessSingleton|SingletonLock|profile.*(in use|already)|user data directory is already in use/i;

export class BrowserSession {
  #context = null;
  #page = null;
  #launchPromise = null;

  headless;
  profileDir;
  homeUrl;
  site;
  allowedDomains;

  constructor(options = {}) {
    const env = options.env ?? process.env;
    this.site = options.site ?? amazon;
    this.headless = options.headless ?? env.NAVEGATOR_HEADLESS === 'true';
    this.profileDir =
      options.profileDir ??
      (env.NAVEGATOR_PROFILE
        ? path.resolve(env.NAVEGATOR_PROFILE)
        : path.join(os.homedir(), '.mcp-navigator', 'profile'));
    this.homeUrl = options.homeUrl ?? env.NAVEGATOR_HOME ?? this.site.defaultHome;
    this.allowedDomains = options.allowedDomains ?? parseAllowedDomains(env.NAVEGATOR_ALLOWED_DOMAINS);
    this.env = env;
  }

  /** The configured site; fails with a clear message while it is still the placeholder. */
  requireHome() {
    if (new URL(this.homeUrl).href === new URL(PLACEHOLDER_HOME).href) {
      throw new Error(
        'No site configured: set NAVEGATOR_HOME to the site you want to test (e.g. https://your-site.example).',
      );
    }
    return this.homeUrl;
  }

  /* ------------------------------ lifecycle ------------------------------ */

  async #launch() {
    fs.mkdirSync(this.profileDir, { recursive: true });
    const launchOptions = {
      headless: this.headless,
      viewport: { width: 1440, height: 900 },
      locale: 'es-ES',
      timezoneId: 'Europe/Madrid',
      args: ['--no-first-run', '--no-default-browser-check'],
    };
    const executablePath = detectBrowserPath(this.env);
    if (executablePath) launchOptions.executablePath = executablePath;

    let context;
    try {
      context = await chromium.launchPersistentContext(this.profileDir, launchOptions);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (PROFILE_LOCK.test(message)) {
        throw new Error(
          `The browser profile "${this.profileDir}" is already in use by another process. ` +
            'Close it or set a different NAVEGATOR_PROFILE for this instance.',
          { cause: err },
        );
      }
      throw err;
    }

    // If the user closes the window, forget it so the next call relaunches.
    context.on('close', () => {
      if (this.#context === context) this.#reset();
    });
    context.on('page', (page) => {
      page.on('close', () => {
        if (this.#page === page) this.#page = this.#lastOpenPage();
      });
    });

    this.#context = context;
    this.#page = context.pages()[0] ?? (await context.newPage());
    return this.#page;
  }

  #reset() {
    this.#context = null;
    this.#page = null;
    this.#launchPromise = null;
  }

  #lastOpenPage() {
    const pages = this.#context?.pages().filter((p) => !p.isClosed()) ?? [];
    return pages.at(-1) ?? null;
  }

  async activePage() {
    if (this.#page && !this.#page.isClosed()) return this.#page;

    if (this.#context) {
      const fallback = this.#lastOpenPage() ?? (await this.#context.newPage().catch(() => null));
      if (fallback) {
        this.#page = fallback;
        return fallback;
      }
      this.#reset();
    }

    this.#launchPromise ??= this.#launch().catch((err) => {
      this.#launchPromise = null; // don't cache failures
      throw err;
    });
    this.#page = await this.#launchPromise;
    return this.#page;
  }

  async close() {
    const context = this.#context;
    this.#reset();
    if (context) await context.close().catch(() => {});
  }

  /* -------------------------------- tabs -------------------------------- */

  async listPages() {
    if (!this.#context) return [];
    const pages = this.#context.pages().filter((p) => !p.isClosed());
    return Promise.all(
      pages.map(async (p, index) => ({
        index,
        url: p.url(),
        title: await p.title().catch(() => ''),
        active: p === this.#page,
      })),
    );
  }

  async newTab(url) {
    await this.activePage();
    const page = await this.#context.newPage();
    this.#page = page;
    if (url) await this.goto(url);
    return page;
  }

  async switchTab(index) {
    await this.activePage();
    const page = this.#context.pages().filter((p) => !p.isClosed())[index];
    if (!page) throw new Error(`No tab with index ${index}`);
    await page.bringToFront();
    this.#page = page;
    return page;
  }

  async closeTab(index) {
    await this.activePage();
    const pages = this.#context.pages().filter((p) => !p.isClosed());
    const page = index === undefined ? this.#page : pages[index];
    if (!page) throw new Error(`No tab with index ${index}`);
    await page.close();
    return this.#lastOpenPage();
  }

  /* ----------------------------- navigation ----------------------------- */

  /** Small pause after navigation to let interstitials/consent banners render. */
  async stabilize(page, waitMs = 300) {
    await this.dismissConsent(page).catch(() => {});
    if (waitMs > 0) await page.waitForTimeout(waitMs);
  }

  /** Try to accept cookie/consent banners (only clicks if a banner is visible). */
  async dismissConsent(page) {
    for (const selector of this.site.consentSelectors) {
      const locator = page.locator(selector).first();
      if (await locator.isVisible().catch(() => false)) {
        await locator.click({ timeout: 1200 }).catch(() => {});
        return;
      }
    }
  }

  /** Returns a reason string if the current page looks like a captcha/bot wall. */
  async detectBlock(page) {
    for (const selector of this.site.blockedSelectors) {
      if (
        (await page
          .locator(selector)
          .count()
          .catch(() => 0)) > 0
      ) {
        return 'captcha / bot-detection page';
      }
    }
    const title = await page.title().catch(() => '');
    return this.site.blockedTitle.test(title) ? `blocked page ("${title}")` : null;
  }

  async goto(url, { wait = 300 } = {}) {
    assertAllowedUrl(url, this.allowedDomains);
    const page = await this.activePage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await this.stabilize(page, wait);
    return page;
  }

  async back() {
    const page = await this.activePage();
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 30_000 });
    await this.stabilize(page);
    return page;
  }

  /* ------------------------------ extraction ------------------------------ */

  /**
   * Search the configured site. Sorting and price range are applied by the
   * site (URL params); min rating is applied here on the extracted results.
   */
  async search(query, { max = 10, sort, minPrice, maxPrice, minRating } = {}) {
    const url = this.site.searchUrl(this.requireHome(), query, { sort, minPrice, maxPrice });
    const page = await this.goto(url, { wait: 0 });

    const found = await page
      .waitForSelector(this.site.resultSelector, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);

    if (!found) {
      const blocked = await this.detectBlock(page);
      if (blocked)
        throw new Error(`Search blocked: ${blocked}. Solve it manually in the browser window and retry.`);
    }

    // Over-fetch when filtering client-side so `max` still means "max matches".
    const results = await this.extractResults(page, minRating != null ? 100 : max);
    const kept =
      minRating != null ? results.filter((r) => (parseRating(r.rating) ?? 0) >= minRating) : results;
    return kept.slice(0, max);
  }

  /** Extract structured results from the current page. */
  async extractResults(page, max = 10) {
    return page.$$eval(this.site.resultSelector, this.site.extractResults, max);
  }

  /** Details of a product page (ASIN or full URL), with numeric price/rating fields added. */
  async product(asinOrUrl) {
    const page = await this.goto(this.site.productUrl(this.requireHome(), asinOrUrl));
    const blocked = await this.detectBlock(page);
    if (blocked) throw new Error(`Product page blocked: ${blocked}.`);
    const info = await page.evaluate(this.site.extractProduct);
    const price = parseEuro(info.price);
    const list = parseEuro(info.list_price);
    return {
      asin:
        page
          .url()
          .match(/\/dp\/([A-Z0-9]{10})/i)?.[1]
          ?.toUpperCase() ?? '',
      ...info,
      price_value: price,
      list_price_value: list,
      discount_pct: discountPct(price, list),
      rating_value: parseRating(info.rating),
    };
  }

  /**
   * Compare several products side by side. Failures are reported per item
   * instead of aborting the whole comparison.
   */
  async compare(items) {
    const products = [];
    for (const item of items) {
      try {
        products.push(await this.product(item));
      } catch (err) {
        products.push({ asin: item, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const ok = products.filter((p) => !p.error);
    const best = (key, pick) =>
      ok.filter((p) => p[key] != null).sort((a, b) => pick(a[key], b[key]))[0]?.asin ?? null;
    return {
      products,
      highlights: {
        cheapest: best('price_value', (a, b) => a - b),
        best_rated: best('rating_value', (a, b) => b - a),
        biggest_discount: best('discount_pct', (a, b) => b - a),
      },
    };
  }

  /**
   * What the product page itself shows about price: current, list price,
   * savings and the "lowest price in 30 days" badge. No external price
   * history is queried.
   */
  async priceHistory(asinOrUrl) {
    const p = await this.product(asinOrUrl);
    return {
      asin: p.asin,
      title: p.title,
      price: p.price,
      list_price: p.list_price,
      savings: p.savings,
      discount_pct: p.discount_pct,
      lowest_price_30d_badge: p.lowest_price_30d_badge,
      note: 'Only what the product page shows. A true price history needs an external tracker, which is not queried.',
    };
  }

  /**
   * Reviews that the product page shows without signing in (the dedicated
   * reviews page asks for a login, which this server never automates).
   */
  async reviews(asinOrUrl, { max = 10, sort = 'critical' } = {}) {
    const page = await this.goto(this.site.productUrl(this.requireHome(), asinOrUrl));
    const blocked = await this.detectBlock(page);
    if (blocked) throw new Error(`Product page blocked: ${blocked}.`);

    await page.evaluate(() =>
      document.querySelector('#reviewsMedley, #cm-cr-dp-review-list')?.scrollIntoView(),
    );
    await page.waitForTimeout(1200);

    const summary = await page.evaluate(this.site.extractProduct);
    const all = (await page.evaluate(this.site.extractReviews)).map((r) => ({
      ...r,
      rating_value: parseRating(r.rating),
    }));

    const byRating = (a, b) => (a.rating_value ?? 9) - (b.rating_value ?? 9);
    const sorted =
      sort === 'critical'
        ? [...all].sort(byRating)
        : sort === 'top'
          ? [...all].sort((a, b) => byRating(b, a))
          : all;

    return {
      product: { title: summary.title, rating: summary.rating, reviews: summary.reviews },
      available_without_login: all.length,
      sort,
      reviews: sorted.slice(0, max),
      note: 'Only the reviews visible on the product page; the full list requires signing in.',
    };
  }

  /** Items from the deals page, scrolling to load more cards. */
  async deals({ max = 20, minDiscount } = {}) {
    const page = await this.goto(this.site.dealsUrl(this.requireHome()), { wait: 1500 });
    const found = await page
      .waitForSelector(this.site.dealSelector, { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (!found) {
      const blocked = await this.detectBlock(page);
      throw new Error(
        blocked ? `Deals page blocked: ${blocked}.` : 'No deal cards found (markup may have changed).',
      );
    }

    const seen = new Map();
    for (let i = 0; i < 8 && seen.size < max * 2; i++) {
      const batch = await page.$$eval(this.site.dealSelector, this.site.extractDeals, 200);
      for (const d of batch) if (d.asin && !seen.has(d.asin)) seen.set(d.asin, d);
      await page.mouse.wheel(0, 1400);
      await page.waitForTimeout(600);
    }

    const deals = [...seen.values()].map((d) => {
      const strip = (t) => t.replace(/^[^\d]*:\s*/, '');
      const price = parseEuro(d.price);
      const list = parseEuro(d.list_price);
      return {
        ...d,
        price: strip(d.price),
        list_price: strip(d.list_price),
        price_value: price,
        list_price_value: list,
        discount_pct: discountPct(price, list),
      };
    });
    const kept = minDiscount != null ? deals.filter((d) => (d.discount_pct ?? 0) >= minDiscount) : deals;
    return kept.sort((a, b) => (b.discount_pct ?? 0) - (a.discount_pct ?? 0)).slice(0, max);
  }

  /** Visible text of the page (or of a selector). */
  async pageText(page, selector, { maxChars = 12_000 } = {}) {
    const text = selector
      ? await page.locator(selector).first().innerText({ timeout: 5_000 })
      : await page.innerText('body');
    return (text ?? '').slice(0, maxChars);
  }

  /** Accessibility-tree snapshot (compact, LLM-friendly alternative to raw HTML). */
  async snapshot(page, selector) {
    return page
      .locator(selector ?? 'body')
      .first()
      .ariaSnapshot({ timeout: 10_000 });
  }
}
