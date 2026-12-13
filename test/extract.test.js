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

const loadFixture = async (name, url) => {
  const html = fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
  const page = await browser.newPage();
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(url);
  return page;
};

test('deal cards', { skip: !browser && 'no browser available' }, async () => {
  const page = await loadFixture('deals.html', 'https://shop.example/deals');
  const deals = await page.$$eval(amazon.dealSelector, amazon.extractDeals, 10);
  assert.equal(deals.length, 2);
  assert.equal(deals[0].asin, 'B0C2S2J7JP');
  assert.equal(deals[0].title, 'Acme Spot smart clock');
  assert.match(deals[0].price, /44,99/);
  assert.match(deals[0].list_price, /119,99/);
  assert.equal(deals[0].rating, '4,6 de 5 estrellas');
  assert.equal(deals[0].reviews, '24,1 mil');
  assert.equal(deals[0].link, 'https://shop.example/Acme-Spot/dp/B0C2S2J7JP');
  assert.ok(deals[1].badges.some((b) => b.includes('30d')));
  await page.close();
});

test('product page and reviews', { skip: !browser && 'no browser available' }, async () => {
  const page = await loadFixture('product.html', 'https://shop.example/dp/B0GSH6FCBN');
  const product = await page.evaluate(amazon.extractProduct);
  assert.equal(product.title, 'Acme Stick 4K');
  assert.equal(product.price, '29,99€');
  assert.equal(product.list_price, '74,99€');
  assert.equal(product.savings, '-60 %');
  assert.equal(product.lowest_price_30d_badge, true);
  assert.deepEqual(product.bullets, ['Streaming 4K', 'Mando con Alexa']);

  const reviews = await page.evaluate(amazon.extractReviews);
  assert.equal(reviews.length, 2, 'carousel duplicates are ignored');
  const critical = reviews.find((r) => r.rating.startsWith('1'));
  assert.equal(critical.title, 'Falla con apps');
  assert.equal(critical.helpful, 'A 25 personas les ha parecido útil');
  assert.equal(reviews.find((r) => r.rating.startsWith('5')).verified, true);
  await page.close();
});

test('search url supports sort and price range', () => {
  const url = new URL(
    amazon.searchUrl('https://shop.example', 'pilas', { sort: 'price_asc', minPrice: 10, maxPrice: 40 }),
  );
  assert.equal(url.searchParams.get('k'), 'pilas');
  assert.equal(url.searchParams.get('s'), 'price-asc-rank');
  assert.equal(url.searchParams.get('low-price'), '10');
  assert.equal(url.searchParams.get('high-price'), '40');
  assert.equal(new URL(amazon.searchUrl('https://shop.example', 'x')).searchParams.has('s'), false);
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
