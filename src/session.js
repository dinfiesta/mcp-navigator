import { chromium } from 'playwright';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Drives a single persistent Chrome/Chromium session.
 *
 * A persistent user-data-dir means cookies, localStorage and the trust
 * accumulated across navigations, which is exactly what sites like
 * amazon.es check before serving search results.
 */

const CANDIDATE_BROWSERS = [
  // Standard macOS installs
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  // Alternate installs (e.g. duplicated app bundles)
  '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium 2.app/Contents/MacOS/Chromium',
  // Linux paths
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

function detectBrowserPath() {
  for (const candidate of CANDIDATE_BROWSERS) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined; // let playwright fall back to its bundled browser
}

const DEFAULT_HOME = 'https://www.amazon.es';

/** Runs inside the page: pulls structured data out of search result cards. */
function extractFromSearchPage(nodes, limit) {
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

  /**
   * Amazon links are either direct ("/dp/ASIN") or wrapped in a
   * "/sspa/click?...url=..." ad redirect. Return the real product URL.
   */
  const resolveHref = (a) => {
    const raw = a.getAttribute('href') ?? '';
    if (!raw) return '';

    // always work with an absolute URL
    const absolute = raw.startsWith('http') ? raw : new URL(raw, location.origin).href;

    // direct product link
    if (/\/dp\/|\/gp\/product\//.test(absolute)) return absolute;

    // sponsored redirect: decode the embedded target URL
    try {
      const target = new URL(absolute);
      const inner = target.searchParams.get('url');
      if (inner) return inner.startsWith('//') ? `https:${inner}` : inner;
    } catch {
      /* fall through */
    }

    return absolute;
  };

  const pickLink = (node) => {
    const anchors = [...node.querySelectorAll('a[href]')];
    const preferred = anchors.find((a) => /\/dp\/|\/gp\/product\//.test(a.getAttribute('href') ?? ''));
    return resolveHref(preferred ?? anchors[0] ?? {});
  };

  return nodes.slice(0, limit).map((node) => {
    const title = clean(node.querySelector('h2')?.textContent);
    const link = pickLink(node);
    const price = clean(node.querySelector('.a-price .a-offscreen')?.textContent);
    const rating = clean(node.querySelector('.a-icon-alt')?.textContent);
    const image = node.querySelector('img.s-image')?.src ?? '';
    const sponsored = /Patrocinado|Sponsored|Adbolt/i.test(node.textContent ?? '');

    return { title, link, price, rating, image, sponsored };
  });
}

export class BrowserSession {
  #browserContext = null;
  #browserPage = null;
  #launchPromise = null;

  headless;
  profileDir;
  homeUrl;

  constructor(options = {}) {
    this.headless = options.headless ?? process.env.NAVEGATOR_HEADLESS === 'true';
    this.profileDir =
      options.profileDir ??
      (process.env.NAVEGATOR_PROFILE
        ? path.resolve(process.env.NAVEGATOR_PROFILE)
        : path.join(os.homedir(), '.mcp-navegator', 'profile'));
    this.homeUrl = options.homeUrl ?? process.env.NAVEGATOR_HOME ?? DEFAULT_HOME;
  }

  ensureProfileDir() {
    fs.mkdirSync(this.profileDir, { recursive: true });
  }

  async launch() {
    this.ensureProfileDir();
    const launchOptions = {
      headless: this.headless,
      viewport: { width: 1440, height: 900 },
      locale: 'es-ES',
      timezoneId: 'Europe/Madrid',
      args: [
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    };

    const executablePath = detectBrowserPath();
    if (executablePath) launchOptions.executablePath = executablePath;

    this.#browserContext = await chromium.launchPersistentContext(this.profileDir, launchOptions);
    const page = this.#browserContext.pages()[0] ?? (await this.#browserContext.newPage());
    this.#browserPage = page;
    return page;
  }

  async activePage() {
    if (!this.#browserPage) {
      this.#launchPromise ??= this.launch();
      this.#browserPage = await this.#launchPromise;
    }
    return this.#browserPage;
  }

  async open() {
    return this.activePage();
  }

  async close() {
    const context = this.#browserContext;
    this.#browserContext = null;
    this.#browserPage = null;
    this.#launchPromise = null;
    if (context) await context.close().catch(() => {});
  }

  /** List the pages currently open in the controlled context. */
  async listPages() {
    if (!this.#browserContext) return [];
    return this.#browserContext.pages();
  }

  /** Small pause after navigation to let interstitials/consent banners render. */
  async stabilize(page, waitMs = 300) {
    await this.dismissConsent(page).catch(() => {});
    if (waitMs > 0) await page.waitForTimeout(waitMs);
  }

  /** Try to accept cookie/consent banners across the common EU/US variants. */
  async dismissConsent(page) {
    const selectors = [
      '#sp-cc-accept', // amazon cookie banner
      'input[name="acceptSubmit"]',
      '.nav-cookie-accept',
      'button[aria-label="accept cookies"]',
    ];
    for (const selector of selectors) {
      try {
        await page.click(selector, { timeout: 1200 });
        return;
      } catch {
        /* try next */
      }
    }
  }

  async goto(url, { wait = 300 } = {}) {
    const page = await this.activePage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await this.stabilize(page, wait);
    return page;
  }

  /** Search the configured site (amazon.es) and return structured results. */
  async search(query, { max = 10 } = {}) {
    const page = await this.activePage();
    const url = new URL('/s', this.homeUrl);
    url.searchParams.set('k', query);
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await this.stabilize(page);

    try {
      await page.waitForSelector('[data-component-type="s-search-result"]', { timeout: 15_000 });
    } catch {
      // no results (or a blocked page) — fall through and return what we have
    }

    return page.$$eval('[data-component-type="s-search-result"]', extractFromSearchPage, max);
  }

  /** Extract structured results from the current page (used by extract_search_results). */
  async extractResults(page, max) {
    return page.$$eval('[data-component-type="s-search-result"]', extractFromSearchPage, max);
  }

  /** Visible text of the page (or of a selector), for snapshots. */
  async pageText(page, selector, { maxChars = 12_000 } = {}) {
    const text = selector
      ? await page.locator(selector).first().innerText({ timeout: 5_000 })
      : await page.innerText('body');
    return (text ?? '').slice(0, maxChars);
  }
}
