import { chromium } from 'playwright';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { amazon, PLACEHOLDER_HOME } from './sites/amazon.js';
import { assertAllowedUrl, parseAllowedDomains } from './policy.js';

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

  /** Search the configured site and return structured results. */
  async search(query, { max = 10 } = {}) {
    const page = await this.goto(this.site.searchUrl(this.requireHome(), query), { wait: 0 });

    const found = await page
      .waitForSelector(this.site.resultSelector, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);

    if (!found) {
      const blocked = await this.detectBlock(page);
      if (blocked)
        throw new Error(`Search blocked: ${blocked}. Solve it manually in the browser window and retry.`);
    }
    return this.extractResults(page, max);
  }

  /** Extract structured results from the current page. */
  async extractResults(page, max = 10) {
    return page.$$eval(this.site.resultSelector, this.site.extractResults, max);
  }

  /** Details of a product page (ASIN or full URL). */
  async product(asinOrUrl) {
    const page = await this.goto(this.site.productUrl(this.requireHome(), asinOrUrl));
    const blocked = await this.detectBlock(page);
    if (blocked) throw new Error(`Product page blocked: ${blocked}.`);
    return page.evaluate(this.site.extractProduct);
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
