/**
 * Offline tests: the extractor runs against a saved HTML fixture in a local
 * headless browser. No network access and no Amazon traffic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { amazon } from '../src/sites/amazon.js';
import { detectBrowserPath } from '../src/session.js';

const fixture = fs.readFileSync(new URL('./fixtures/search.html', import.meta.url), 'utf8');

let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: detectBrowserPath() });
} catch (err) {
  console.warn(`skipping extractor tests, no browser available: ${err.message.split('\n')[0]}`);
}

test('extractor on a saved search page', { skip: !browser && 'no browser available' }, async (t) => {
  const page = await browser.newPage({ baseURL: 'https://shop.example' });
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture }),
  );
  await page.goto('https://shop.example/s?k=pilas');
  const results = await page.$$eval(amazon.resultSelector, amazon.extractResults, 10);

  await t.test('returns one entry per card', () => assert.equal(results.length, 3));

  await t.test('organic result', () => {
    const [r] = results;
    assert.equal(r.asin, 'B07NXG4NV9');
    assert.equal(r.title, 'Acme Basics 24 pilas AAA');
    assert.equal(r.price, '11,89 €');
    assert.equal(r.rating, '4,5 de 5 estrellas');
    assert.equal(r.reviews, '12.345');
    assert.equal(r.sponsored, false);
    // absolute, tracking-free
    assert.equal(r.link, 'https://shop.example/dp/B07NXG4NV9');
  });

  await t.test('sponsored redirect resolves to an absolute product url', () => {
    const r = results[1];
    assert.equal(r.sponsored, true);
    assert.equal(r.link, 'https://shop.example/dp/B0DMDZVYKY');
  });

  await t.test('"Sponsored" inside a title is not flagged as an ad', () => {
    assert.equal(results[2].sponsored, false);
  });

  await t.test('respects the limit', async () => {
    const limited = await page.$$eval(amazon.resultSelector, amazon.extractResults, 1);
    assert.equal(limited.length, 1);
  });

  await page.close();
});

test('amazon adapter builds urls', () => {
  assert.equal(
    amazon.searchUrl('https://shop.example', 'pilas recargables'),
    'https://shop.example/s?k=pilas+recargables',
  );
  assert.equal(amazon.productUrl('https://shop.example', 'b07nxg4nv9'), 'https://shop.example/dp/B07NXG4NV9');
  assert.throws(() => amazon.productUrl('https://shop.example', 'nope'), /ASIN/);
});

test.after(async () => {
  await browser?.close();
});
