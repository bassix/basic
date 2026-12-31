/** @jest-environment node */
import { NONCE_PLACEHOLDER, contentSecurityPolicy, frameOrigins, newNonce, withNonce } from './csp';

const html = (body: string, init: ResponseInit = {}): Response =>
  new Response(body, { headers: { 'content-type': 'text/html;charset=UTF-8' }, ...init });

describe('newNonce', () => {
  it('is fresh on every call and carries 128 bits', () => {
    const nonces = new Set(Array.from({ length: 50 }, () => newNonce()));

    expect(nonces.size).toBe(50);
    expect([...nonces].every(nonce => Buffer.from(nonce, 'base64').length === 16)).toBe(true);
  });
});

describe('contentSecurityPolicy', () => {
  it('allows scripts and styles only by nonce and has no unsafe-inline for them', () => {
    const policy = contentSecurityPolicy('abc', [], false);
    const directive = (name: string): string =>
      policy.split('; ').find(d => d.startsWith(`${name} `)) ?? '';

    expect(directive('script-src')).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(directive('style-src')).toBe("style-src 'self' 'nonce-abc'");
    expect(directive('style-src-attr')).toBe("style-src-attr 'unsafe-inline'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("frame-src 'none'");
  });

  it('leaves strict-dynamic out on the dev server, whose Vite client carries no nonce, and keeps it in production', () => {
    expect(contentSecurityPolicy('n', [], false)).toContain(
      "script-src 'self' 'nonce-n' 'strict-dynamic';",
    );
    expect(contentSecurityPolicy('n', [], true)).toContain("script-src 'self' 'nonce-n';");
  });

  it('names the embed origins of a build-out in frame-src', () => {
    expect(contentSecurityPolicy('n', ['https://a.example', 'https://b.example'], false)).toContain(
      'frame-src https://a.example https://b.example;',
    );
  });
});

describe('frameOrigins', () => {
  it('keeps plain https origins and drops everything that could widen the policy', () => {
    expect(
      frameOrigins(
        'https://www.youtube-nocookie.com, https://player.vimeo.com:8443,http://plain.example,*,https://*.com,https://*.vimeo.com,https://a.example/path,https://a.example; script-src *, ',
      ),
    ).toEqual(['https://www.youtube-nocookie.com', 'https://player.vimeo.com:8443']);
    expect(frameOrigins(undefined)).toEqual([]);
  });
});

describe('withNonce', () => {
  it('writes the nonce into every placeholder and names it in the header', async () => {
    const answer = await withNonce(
      html(
        `<script nonce="${NONCE_PLACEHOLDER}"></script><style nonce="${NONCE_PLACEHOLDER}"></style><bx-root ngCspNonce="${NONCE_PLACEHOLDER}">`,
      ),
      'N1',
    );
    const body = await answer.text();

    expect(body).toBe(
      '<script nonce="N1"></script><style nonce="N1"></style><bx-root ngCspNonce="N1">',
    );
    expect(answer.headers.get('content-security-policy')).toContain("script-src 'self' 'nonce-N1'");
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps an existing no-store value', async () => {
    const answer = await withNonce(
      html('x', { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } }),
      'N',
    );

    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('keeps status and drops the stale content length of a rewritten body', async () => {
    const answer = await withNonce(
      html(NONCE_PLACEHOLDER, {
        status: 503,
        headers: { 'content-type': 'text/html', 'content-length': '13' },
      }),
      'longer-nonce',
    );

    expect(answer.status).toBe(503);
    expect(answer.headers.get('content-length')).toBeNull();
    expect(await answer.text()).toBe('longer-nonce');
  });

  it('leaves a body that is not HTML untouched', async () => {
    const feed = new Response('<feed/>', { headers: { 'content-type': 'application/atom+xml' } });

    expect(await withNonce(feed, 'N')).toBe(feed);
    expect(feed.headers.get('content-security-policy')).toBeNull();
  });
});
