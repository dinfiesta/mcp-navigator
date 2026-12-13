#!/usr/bin/env node
/**
 * mcp-navegator — MCP server that drives a real Chromium/Chrome session
 * (via playwright) so agents can browse sites like amazon.es through a
 * real, persistent browser profile instead of a flagged headless client.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BrowserSession } from './src/session.js';

const session = new BrowserSession();

const server = new McpServer({
  name: 'mcp-navegator',
  version: '0.1.0',
});

/* ------------------------------- helpers -------------------------------- */

const text = (value) => {
  const s = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text: s }] };
};

const truncate = (s, max = 12_000) =>
  s.length > max ? `${s.slice(0, max)}\n... [truncated ${s.length - max} chars]` : s;

const fail = (prefix, err) =>
  text(`${prefix}: ${err instanceof Error ? err.message : String(err)}`);

/* --------------------------------- tools --------------------------------- */

server.registerTool(
  'navigate',
  {
    title: 'Navigate URL',
    description:
      'Navigate the controlled browser to a URL (defaults to the configured home, amazon.es). ' +
      'Returns the page title, URL and the visible text of the page.',
    inputSchema: {
      url: z.string().optional().describe('Absolute URL to open. Defaults to https://www.amazon.es'),
      wait_ms: z.number().int().optional().describe('Milliseconds to wait after load (default 300).'),
    },
  },
  async ({ url, wait_ms }) => {
    try {
      const page = await session.goto(url ?? session.homeUrl, { wait: wait_ms ?? 300 });
      const title = await page.title();
      const body = truncate(await session.pageText(page));
      return text(`navigated → ${page.url()}\n"${title}"\n\n${body}`);
    } catch (err) {
      return fail('navigate failed', err);
    }
  },
);

server.registerTool(
  'search',
  {
    title: 'Search on the site',
    description:
      'Search the site (amazon.es) and return structured results: title, price, rating, reviews, link.',
    inputSchema: {
      query: z.string().describe('Search term.'),
      max: z.number().int().optional().describe('Max results to return (default 10).'),
    },
  },
  async ({ query, max }) => {
    try {
      const results = await session.search(query, { max: max ?? 10 });
      return text(JSON.stringify(results, null, 2));
    } catch (err) {
      return fail('search failed', err);
    }
  },
);

server.registerTool(
  'get_text',
  {
    title: 'Get page text',
    description: 'Return the visible text of the page (or of a CSS selector).',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to scope the text. Defaults to the whole page.'),
      max_chars: z.number().int().optional().describe('Max characters to return (default 12000).'),
    },
  },
  async ({ selector, max_chars }) => {
    try {
      const page = await session.open();
      const out = await session.pageText(page, selector, { maxChars: max_chars ?? 12_000 });
      return text(out || '(no visible text)');
    } catch (err) {
      return fail('get_text failed', err);
    }
  },
);

server.registerTool(
  'get_html',
  {
    title: 'Get page HTML',
    description: 'Return the outer HTML of the page (or of a CSS selector).',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to scope the HTML.'),
    },
  },
  async ({ selector }) => {
    try {
      const page = await session.open();
      const html = selector
        ? await page.locator(selector).first().evaluate((el) => el.outerHTML)
        : await page.content();
      return text(truncate(html));
    } catch (err) {
      return fail('get_html failed', err);
    }
  },
);

server.registerTool(
  'click',
  {
    title: 'Click',
    description: 'Click an element identified by a CSS selector.',
    inputSchema: {
      selector: z.string().describe('CSS selector of the element to click.'),
      wait_ms: z.number().int().optional().describe('Milliseconds to wait after the click (default 300).'),
    },
  },
  async ({ selector, wait_ms }) => {
    try {
      const page = await session.open();
      await page.locator(selector).first().click({ timeout: 30_000 });
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await session.stabilize(page, wait_ms ?? 300);
      return text(`clicked → ${page.url()}`);
    } catch (err) {
      return fail('click failed', err);
    }
  },
);

server.registerTool(
  'type',
  {
    title: 'Type text',
    description: 'Type text into an input element identified by a CSS selector.',
    inputSchema: {
      selector: z.string().describe('CSS selector of the input element.'),
      text: z.string().describe('Text to type.'),
      submit: z.boolean().optional().describe('Press Enter after typing (default false).'),
    },
  },
  async ({ selector, text: value, submit }) => {
    try {
      const page = await session.open();
      const locator = page.locator(selector).first();
      await locator.click({ timeout: 30_000 });
      await locator.fill(value);
      if (submit) {
        await locator.press('Enter');
        await page.waitForLoadState('domcontentloaded').catch(() => {});
      }
      await session.stabilize(page);
      return text(`typed "${value}" into ${selector}${submit ? ' + Enter' : ''}`);
    } catch (err) {
      return fail('type failed', err);
    }
  },
);

server.registerTool(
  'screenshot',
  {
    title: 'Screenshot',
    description: 'Take a screenshot of the current page (or of a selector) and return it as an image.',
    inputSchema: {
      selector: z.string().optional().describe('CSS selector to screenshot. Defaults to the full page.'),
      full_page: z.boolean().optional().describe('Capture the full scrollable page (default false).'),
    },
  },
  async ({ selector, full_page }) => {
    try {
      const page = await session.open();
      const buffer = selector
        ? await page.locator(selector).first().screenshot({ timeout: 30_000 })
        : await page.screenshot({ fullPage: full_page ?? false, timeout: 30_000 });
      return {
        content: [
          { type: 'image', data: buffer.toString('base64'), mimeType: 'image/png' },
          { type: 'text', text: `screenshot captured (${page.url()})` },
        ],
      };
    } catch (err) {
      return fail('screenshot failed', err);
    }
  },
);

server.registerTool(
  'extract_search_results',
  {
    title: 'Extract search results',
    description:
      'Extract structured search results from the current results page: title, price, rating, reviews, link.',
    inputSchema: {
      max: z.number().int().optional().describe('Max results to return (default 10).'),
    },
  },
  async ({ max }) => {
    try {
      const page = await session.open();
      const results = await session.extractResults(page, max ?? 10);
      return text(JSON.stringify(results, null, 2));
    } catch (err) {
      return fail('extract_search_results failed', err);
    }
  },
);

server.registerTool(
  'wait',
  {
    title: 'Wait',
    description: 'Wait a specified number of milliseconds.',
    inputSchema: {
      ms: z.number().int().describe('Milliseconds to wait.'),
    },
  },
  async ({ ms }) => {
    try {
      const page = await session.open();
      await page.waitForTimeout(ms);
      return text(`waited ${ms}ms`);
    } catch (err) {
      return fail('wait failed', err);
    }
  },
);

server.registerTool(
  'status',
  {
    title: 'Browser status',
    description: 'Report the current page URL, title and open pages.',
    inputSchema: {},
  },
  async () => {
    try {
      const page = await session.open();
      const pages = await session.listPages();
      return text(
        `page: ${page.url()}\n` +
          `title: "${await page.title()}"\n` +
          `open pages: ${pages.length}`,
      );
    } catch (err) {
      return fail('status failed', err);
    }
  },
);

server.registerTool(
  'close',
  {
    title: 'Close browser',
    description: 'Close the controlled browser session.',
    inputSchema: {},
  },
  async () => {
    try {
      await session.close();
      return text('browser closed');
    } catch (err) {
      return fail('close failed', err);
    }
  },
);

/* ---------------------------------- main ---------------------------------- */

const transport = new StdioServerTransport();
await server.connect(transport);

process.stdin.on('close', async () => {
  await session.close().catch(() => {});
  process.exit(0);
});
