/**
 * URL policy: only http(s) is ever allowed, and an optional domain allowlist
 * (NAVEGATOR_ALLOWED_DOMAINS="example.com,example.org") can narrow it further.
 */

export function parseAllowedDomains(value) {
  return (value ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean);
}

export function assertAllowedUrl(rawUrl, allowedDomains = []) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme "${url.protocol}" (only http/https are allowed)`);
  }

  if (allowedDomains.length > 0) {
    const host = url.hostname.toLowerCase();
    const ok = allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
    if (!ok) {
      throw new Error(
        `Blocked host "${host}" (allowed: ${allowedDomains.join(', ')}). ` +
          'Change NAVEGATOR_ALLOWED_DOMAINS to allow it.',
      );
    }
  }

  return url;
}
