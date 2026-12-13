/**
 * Smoke test: launches the browser session, opens the site in NAVEGATOR_HOME,
 * runs a search and prints the results. Run with: npm run test:live (hits the real site; for learning only)
 */
import { BrowserSession } from '../src/session.js';

const session = new BrowserSession({ headless: process.env.SMOKE_HEADLESS === 'true' });

try {
  const page = await session.goto(session.requireHome());
  console.log('title:', await page.title());
  console.log('url  :', page.url());

  const results = await session.search('portátil', { max: 5 });
  console.log('\nsearch results:');
  console.log(JSON.stringify(results, null, 2));

  if (!results.length) {
    console.log('\nWARNING: no results returned (page may be blocked or selectors changed)');
  }
} finally {
  await session.close();
}
