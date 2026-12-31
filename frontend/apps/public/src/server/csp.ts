import { randomBytes } from 'node:crypto';

/** The placeholder that `index.html` carries on every inline and external script and style and on `<bx-root>`. */
export const NONCE_PLACEHOLDER = '__CSP_NONCE__';

/** An origin a build-out may allow for embeds: an explicit `https://host[:port]` without path; no wildcard host. */
const ORIGIN = /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i;

declare const ngDevMode: unknown;

/** True only on the Angular dev server (`ng serve`); the production build defines `ngDevMode` as false. */
export function isDevServer(): boolean {
  // in development Angular sets ngDevMode to an object of counters, a production build defines it as false
  return typeof ngDevMode !== 'undefined' && Boolean(ngDevMode);
}

/** A fresh nonce: 128 CSPRNG bits, base64 (no characters that need escaping in an attribute or a header). */
export function newNonce(): string {
  return randomBytes(16).toString('base64');
}

/**
 * The origins of third-party embeds (`CSP_FRAME_SRC`, comma-separated, e.g. `https://www.youtube-nocookie.com`). Entries
 * that are not a plain https origin are dropped, so the variable can never widen the policy beyond frames.
 */
export function frameOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(origin => ORIGIN.test(origin));
}

/**
 * The policy of the public website (R-95-33), aligned with the admin (docker/nginx/admin-index.inc). Scripts and
 * styles run only with the nonce of the request; `strict-dynamic` lets the nonced bundle load its lazy chunks.
 * Deviations from the admin: `style-src-attr 'unsafe-inline'`, because server-rendered Angular writes style bindings
 * as `style="..."` attributes, which a nonce cannot allow (attributes cannot run script; element styles stay nonced);
 * `frame-src` is `'none'` unless `CSP_FRAME_SRC` names embed origins.
 */
export function contentSecurityPolicy(
  nonce: string,
  frames: readonly string[] = [],
  dev = isDevServer(),
): string {
  return [
    "default-src 'self'",
    // the Vite client of the Angular dev server is a script without nonce: it runs as a same-origin file, so the
    // development policy leaves out strict-dynamic (which would ignore 'self'); a production build never does
    `script-src 'self' 'nonce-${nonce}'${dev ? '' : " 'strict-dynamic'"}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${frames.length > 0 ? frames.join(' ') : "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Puts the nonce of the request into a rendered answer: every `__CSP_NONCE__` of an HTML body becomes the nonce and
 * the answer names the same value in `Content-Security-Policy`. Other bodies (feeds, redirects) pass unchanged. An HTML
 * answer already varies on `Cookie`; with a nonce in it, it must never reach a second visitor from a shared cache, so
 * it is marked `private, no-store` (unless it is `no-store` already).
 */
export async function withNonce(
  response: Response,
  nonce: string,
  frames: readonly string[] = [],
  dev = isDevServer(),
): Promise<Response> {
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
    return response;
  }

  const body = (await response.text()).split(NONCE_PLACEHOLDER).join(nonce);
  const headers = new Headers(response.headers);

  headers.delete('content-length');
  headers.set('Content-Security-Policy', contentSecurityPolicy(nonce, frames, dev));
  // an answer that is already no-store (the 503 of an unavailable API) keeps its value
  if (!(headers.get('cache-control') ?? '').includes('no-store')) {
    headers.set('Cache-Control', 'private, no-store');
  }

  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
