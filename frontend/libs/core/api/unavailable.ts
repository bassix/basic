/** The part of `RESPONSE_INIT` (Angular SSR) that an unavailable answer changes. */
interface MutableResponseInit {
  status?: number;
  headers?: HeadersInit;
}

/** Seconds a client should wait before it asks again after an unavailable answer. */
export const UNAVAILABLE_RETRY_AFTER_SECONDS = 5;

/**
 * Marks the server render as "temporarily unavailable" (issue 1133): status 503 with `Retry-After` and `no-store`, so
 * no cache, crawler or link preview keeps the error state (or starter content) as a successful page. No-op in the
 * browser, where no response init exists.
 */
export function markUnavailable(response: MutableResponseInit | null): void {
  if (response === null) return;

  const headers = new Headers(response.headers);

  headers.set('Retry-After', String(UNAVAILABLE_RETRY_AFTER_SECONDS));
  headers.set('Cache-Control', 'no-store');
  response.headers = headers;
  response.status = 503;
}
