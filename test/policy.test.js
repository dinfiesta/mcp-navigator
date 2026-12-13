import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAllowedUrl, parseAllowedDomains } from '../src/policy.js';

test('allows http and https', () => {
  assert.equal(assertAllowedUrl('https://www.amazon.es/s?k=a').hostname, 'www.amazon.es');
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
  const allowed = parseAllowedDomains('amazon.es, .amazon.com');
  assert.deepEqual(allowed, ['amazon.es', 'amazon.com']);
  assertAllowedUrl('https://www.amazon.es/', allowed);
  assertAllowedUrl('https://amazon.com/', allowed);
  assert.throws(() => assertAllowedUrl('https://evilamazon.es/', allowed), /Blocked host/);
  assert.throws(() => assertAllowedUrl('https://amazon.es.evil.com/', allowed), /Blocked host/);
});
