import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAllowedUrl, parseAllowedDomains } from '../src/policy.js';

test('allows http and https', () => {
  assert.equal(assertAllowedUrl('https://www.example.com/s?k=a').hostname, 'www.example.com');
  assert.equal(assertAllowedUrl('http://example.com').protocol, 'http:');
});

test('blocks non-http schemes', () => {
  for (const url of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'data:text/html,x']) {
    assert.throws(() => assertAllowedUrl(url), /Blocked URL scheme/);
  }
});

test('rejects invalid URLs', () => {
  assert.throws(() => assertAllowedUrl('not a url'), /Invalid URL/);
});

test('allowlist matches domain and subdomains only', () => {
  const allowed = parseAllowedDomains('example.com, .example.org');
  assert.deepEqual(allowed, ['example.com', 'example.org']);
  assertAllowedUrl('https://www.example.com/', allowed);
  assertAllowedUrl('https://example.org/', allowed);
  assert.throws(() => assertAllowedUrl('https://evilexample.com/', allowed), /Blocked host/);
  assert.throws(() => assertAllowedUrl('https://example.com.evil.net/', allowed), /Blocked host/);
});

test('session refuses to run against the placeholder site', async () => {
  const { BrowserSession } = await import('../src/session.js');
  const session = new BrowserSession({ env: {} });
  assert.throws(() => session.requireHome(), /No site configured/);
  const configured = new BrowserSession({ env: { NAVEGATOR_HOME: 'https://shop.example' } });
  assert.equal(configured.requireHome(), 'https://shop.example');
});
