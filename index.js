#!/usr/bin/env node
/**
 * mcp-navigator — MCP server that drives a real Chromium/Chrome session
 * (via playwright) with a persistent profile.
 *
 * TEST / LEARNING PROJECT: provided "as is", without warranty or
 * responsibility of any kind. See DISCLAIMER in README.md.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BrowserSession } from './src/session.js';

const session = new BrowserSession();

const server = new McpServer({
  name: 'mcp-navigator',
  version: '0.3.0',
});

/* ------------------------------- helpers -------------------------------- */

const ok = (value) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

const failure = (name, err) => ({
  isError: true,
  content: [{ type: 'text', text: `${name} failed: ${err instanceof Error ? err.message : String(err)}` }],
});

const truncate = (s, max = 12_000) =>
  s.length > max ? `${s.slice(0, max)}\n... [truncated ${s.length - max} chars]` : s;

/** Register a tool whose handler errors become proper MCP errors (isError). */
function tool(name, { title, description, inputSchema = {} }, handler) {
  server.registerTool(name, { title, description, inputSchema }, async (args) => {
    try {
      return await handler(args ?? {});
    } catch (err) {
      return failure(name, err);
    }
  });
}

/* --------------------------------- tools --------------------------------- */

tool(
  'navigate',
  {
    title: 'Navigate URL',
    description:
      'Navigate to an http(s) URL (defaults to the configured home). Returns title, URL and a text preview ' +
      '(use get_text/snapshot for more).',
    inputSchema: {
      url: z.string().optional().describe('Absolute http(s) URL. Defaults to NAVEGATOR_HOME.'),
      wait_ms: z
        .number()
        .int()
        .min(0)
        .max(30_000)
        .optional()
        .describe('Milliseconds to wait after load (default 300).'),
      preview_chars: z
        .number()
        .int()
        .min(0)
        .max(12_000)
        .optional()
        .describe('Characters of page text to include (default 2000, 0 = none).'),
    },
  },
  async ({ url, wait_ms, preview_chars }) => {
    const page = await session.goto(url ?? session.requireHome(), { wait: wait_ms ?? 300 });
    const title = await page.title();
    const blocked = await session.detectBlock(page);
    const limit = preview_chars ?? 2000;
    const body =
      limit > 0 ? `\n\n${truncate(await session.pageText(page, undefined, { maxChars: limit }), limit)}` : '';
    return ok(`navigated → ${page.url()}\n"${title}"${blocked ? `\nWARNING: ${blocked}` : ''}${body}`);
  },
);

tool(
  'search',
  {
    title: 'Search on the site',
    description:
      'Search the site configured in NAVEGATOR_HOME. Returns asin, title, price, rating, reviews, link, sponsored. ' +
      'Supports sorting, a price range and a minimum rating.',
    inputSchema: {
      query: z.string().min(1).describe('Search term.'),
      max: z.number().int().min(1).max(50).optional().describe('Max results to return (default 10).'),
      sort: z
        .enum(session.site.sortOptions)
        .optional()
        .describe('Sort order: relevance (default), price_asc, price_desc, rating, newest.'),
      min_price: z.number().min(0).optional().describe('Minimum price, in the site currency.'),
      max_price: z.number().min(0).optional().describe('Maximum price, in the site currency.'),
      min_rating: z.number().min(0).max(5).optional().describe('Only results rated at least this (0-5).'),
    },
  },
  async ({ query, max, sort, min_price, max_price, min_rating }) =>
    ok(
      await session.search(query, {
        max: max ?? 10,
        sort,
        minPrice: min_price,
        maxPrice: max_price,
        minRating: min_rating,
      }),
    ),
);

tool(
  'product',
  {
    title: 'Product details',
    description:
      'Open a product page by ASIN or URL and return title, brand, price, rating, availability and bullets.',
    inputSchema: {
      asin_or_url: z.string().describe('10-character ASIN or a full product URL.'),
    },
  },
  async ({ asin_or_url }) => ok(await session.product(asin_or_url)),
);

tool(
  'compare',
  {
    title: 'Compare products',
    description:
      'Open 2-6 product pages (ASINs or URLs) one after another and compare price, list price, discount, rating ' +
      'and availability. Also returns which one is cheapest, best rated and has the biggest discount.',
    inputSchema: {
      items: z.array(z.string()).min(2).max(6).describe('ASINs or full product URLs.'),
    },
  },
  async ({ items }) => ok(await session.compare(items)),
);

tool(
  'reviews',
  {
    title: 'Product reviews',
    description:
      'Reviews visible on a product page without signing in (the full reviews page needs a login, which is never ' +
      'automated). Most critical first by default.',
    inputSchema: {
      asin_or_url: z.string().describe('10-character ASIN or a full product URL.'),
      max: z.number().int().min(1).max(30).optional().describe('Max reviews to return (default 10).'),
      sort: z
        .enum(['critical', 'top', 'page'])
        .optional()
        .describe('critical = lowest rated first (default), top = highest first, page = as shown.'),
    },
  },
  async ({ asin_or_url, max, sort }) => ok(await session.reviews(asin_or_url, { max: max ?? 10, sort })),
);

tool(
  'price_history',
  {
    title: 'Price info',
    description:
      'What the product page shows about price: current price, list price, savings and the "lowest price in 30 ' +
      'days" badge. It does not query any external price tracker.',
    inputSchema: {
      asin_or_url: z.string().describe('10-character ASIN or a full product URL.'),
    },
  },
  async ({ asin_or_url }) => ok(await session.priceHistory(asin_or_url)),
);

tool(
  'deals',
  {
    title: 'Deals',
    description:
      'Structured items from the site deals page: asin, title, price, list price, discount %, rating, badges. ' +
      'Sorted by discount.',
    inputSchema: {
      max: z.number().int().min(1).max(60).optional().describe('Max deals to return (default 20).'),
      min_discount: z
        .number()
        .int()
        .min(0)
        .max(100)
        .optional()
        .describe('Only deals with at least this % off.'),
    },
  },
  async ({ max, min_discount }) => ok(await session.deals({ max: max ?? 20, minDiscount: min_discount })),
);

tool(
  'extract_search_results',
  {
    title: 'Extract search results',
    description: 'Extract structured results from the search results page that is currently open.',
    inputSchema: {
      max: z.number().int().min(1).max(50).optional().describe('Max results to return (default 10).'),
    },
  },
  async ({ max }) => ok(await session.extractResults(await session.activePage(), max ?? 10)),
);

tool(
  'get_text',
  {
    title: 'Get page text',
    description: 'Visible text of the page (or of a CSS selector).',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to scope the text.'),
      max_chars: z.number().int().min(1).max(100_000).optional().describe('Max characters (default 12000).'),
    },
  },
  async ({ selector, max_chars }) => {
    const page = await session.activePage();
    const out = await session.pageText(page, selector, { maxChars: max_chars ?? 12_000 });
    return ok(out || '(no visible text)');
  },
);

tool(
  'snapshot',
  {
    title: 'Accessibility snapshot',
    description:
      'Compact accessibility-tree snapshot of the page (or of a selector). Smaller and more readable than HTML.',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to scope the snapshot (default: body).'),
    },
  },
  async ({ selector }) => ok(truncate(await session.snapshot(await session.activePage(), selector))),
);

tool(
  'get_html',
  {
    title: 'Get page HTML',
    description: 'Outer HTML of the page (or of a CSS selector). Truncated to 12000 chars.',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to scope the HTML.'),
    },
  },
  async ({ selector }) => {
    const page = await session.activePage();
    const html = selector
      ? await page
          .locator(selector)
          .first()
          .evaluate((el) => el.outerHTML)
      : await page.content();
    return ok(truncate(html));
  },
);

tool(
  'click',
  {
    title: 'Click',
    description: 'Click an element identified by a CSS selector.',
    inputSchema: {
      selector: z.string().describe('CSS selector of the element to click.'),
      wait_ms: z
        .number()
        .int()
        .min(0)
        .max(30_000)
        .optional()
        .describe('Milliseconds to wait after the click (default 300).'),
    },
  },
  async ({ selector, wait_ms }) => {
    const page = await session.activePage();
    await page.locator(selector).first().click({ timeout: 30_000 });
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await session.stabilize(page, wait_ms ?? 300);
    return ok(`clicked → ${page.url()}`);
  },
);

tool(
  'type',
  {
    title: 'Type text',
    description: 'Type text into an input identified by a CSS selector.',
    inputSchema: {
      selector: z.string().describe('CSS selector of the input element.'),
      text: z.string().describe('Text to type.'),
      submit: z.boolean().optional().describe('Press Enter after typing (default false).'),
    },
  },
  async ({ selector, text, submit }) => {
    const page = await session.activePage();
    const locator = page.locator(selector).first();
    await locator.click({ timeout: 30_000 });
    await locator.fill(text);
    if (submit) {
      await locator.press('Enter');
      await page.waitForLoadState('domcontentloaded').catch(() => {});
    }
    await session.stabilize(page);
    return ok(`typed ${text.length} chars into ${selector}${submit ? ' + Enter' : ''}`);
  },
);

tool(
  'press_key',
  {
    title: 'Press key',
    description: 'Press a keyboard key or combo (e.g. "Enter", "Escape", "PageDown", "Control+A").',
    inputSchema: { key: z.string().describe('Key name as understood by Playwright.') },
  },
  async ({ key }) => {
    const page = await session.activePage();
    await page.keyboard.press(key);
    return ok(`pressed ${key}`);
  },
);

tool(
  'scroll',
  {
    title: 'Scroll',
    description: 'Scroll the page by a number of pixels (positive = down) or to the "top"/"bottom".',
    inputSchema: {
      to: z.enum(['top', 'bottom']).optional().describe('Jump to the top or bottom.'),
      pixels: z.number().int().optional().describe('Vertical pixels to scroll (default 800).'),
    },
  },
  async ({ to, pixels }) => {
    const page = await session.activePage();
    await page.evaluate(
      ({ to, pixels }) => {
        if (to === 'top') window.scrollTo(0, 0);
        else if (to === 'bottom') window.scrollTo(0, document.body.scrollHeight);
        else window.scrollBy(0, pixels);
      },
      { to, pixels: pixels ?? 800 },
    );
    return ok(`scrolled ${to ?? `${pixels ?? 800}px`}`);
  },
);

tool('back', { title: 'Go back', description: 'Navigate back in history.' }, async () =>
  ok(`back → ${(await session.back()).url()}`),
);

tool(
  'screenshot',
  {
    title: 'Screenshot',
    description: 'Screenshot of the current page (or of a selector), returned as an image.',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to screenshot. Defaults to the viewport.'),
      full_page: z.boolean().optional().describe('Capture the full scrollable page (default false).'),
    },
  },
  async ({ selector, full_page }) => {
    const page = await session.activePage();
    const buffer = selector
      ? await page.locator(selector).first().screenshot({ timeout: 30_000 })
      : await page.screenshot({ fullPage: full_page ?? false, timeout: 30_000 });
    return {
      content: [
        { type: 'image', data: buffer.toString('base64'), mimeType: 'image/png' },
        { type: 'text', text: `screenshot captured (${page.url()})` },
      ],
    };
  },
);

tool(
  'tabs',
  {
    title: 'Manage tabs',
    description: 'List, open, switch or close browser tabs.',
    inputSchema: {
      action: z.enum(['list', 'new', 'switch', 'close']).describe('What to do.'),
      index: z.number().int().min(0).optional().describe('Tab index (switch/close).'),
      url: z.string().optional().describe('URL to open in the new tab (action "new").'),
    },
  },
  async ({ action, index, url }) => {
    if (action === 'new') await session.newTab(url);
    else if (action === 'switch') {
      if (index === undefined) throw new Error('index is required for switch');
      await session.switchTab(index);
    } else if (action === 'close') await session.closeTab(index);
    return ok(await session.listPages());
  },
);

tool(
  'wait',
  {
    title: 'Wait',
    description: 'Wait up to 30000 milliseconds. Does not launch the browser.',
    inputSchema: { ms: z.number().int().min(0).max(30_000).describe('Milliseconds to wait.') },
  },
  async ({ ms }) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return ok(`waited ${ms}ms`);
  },
);

tool(
  'status',
  { title: 'Browser status', description: 'Current page URL/title and the list of open tabs.' },
  async () => {
    const pages = await session.listPages();
    return ok({ open_tabs: pages.length, tabs: pages });
  },
);

tool('close', { title: 'Close browser', description: 'Close the controlled browser session.' }, async () => {
  await session.close();
  return ok('browser closed');
});

/* ---------------------------------- main ---------------------------------- */

await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await session.close().catch(() => {});
  process.exit(0);
};
process.stdin.on('close', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
