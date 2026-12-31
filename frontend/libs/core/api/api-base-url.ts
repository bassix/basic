import { PlatformLocation } from '@angular/common';
import {
  FetchBackend,
  HttpErrorResponse,
  type HttpEvent,
  type HttpRequest,
} from '@angular/common/http';
import { Injectable, InjectionToken, inject, type Provider, REQUEST } from '@angular/core';
import { defer, mergeMap, type Observable, takeUntil, throwError, timer } from 'rxjs';

/**
 * Origin of the backend for requests that the server render makes (`SSR_API_BASE_URL`). Only the server provides it;
 * in the browser it stays undefined and `/api/...` goes to the origin of the page.
 */
export const API_BASE_URL = new InjectionToken<string | undefined>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => undefined,
});

const API_PATH = /^\/api(?:[/?#]|$)/;

/**
 * The end of all requests of one server render, counted from its start. Requests that wait for each other (the
 * settings, then the page, then the navigation) share it, so the page answers within ten seconds however many there
 * are, and a single slow one may use the time: a late page is better than none.
 */
export const RENDER_LIMIT_MS = 8000;

/** Public API calls remain anonymous; only the uncached session lookup below receives a cookie. */
const FORWARDED_HEADERS = ['Accept-Language', 'X-Request-Id'] as const;

/**
 * The URL a request is sent to. A relative `/api/...` URL, or an absolute one on the origin of the page being rendered
 * (Angular's server platform makes relative URLs absolute with the request's origin before the backend sees them),
 * gets the backend origin; every other URL stays as it is. An API request without a configured base is undefined: it
 * must not be sent, because on the page origin it would reach the SSR server itself, which renders the page and asks
 * again, without end.
 */
export function backendUrl(
  url: string,
  base: string | undefined,
  pageOrigin: string,
): string | undefined {
  let path = API_PATH.test(url) ? url : undefined;

  if (path === undefined) {
    try {
      const parsed = new URL(url);
      const candidate = `${parsed.pathname}${parsed.search}`;

      path = parsed.origin === pageOrigin && API_PATH.test(candidate) ? candidate : undefined;
    } catch {
      path = undefined;
    }
  }

  if (path === undefined) {
    return url;
  }

  return base ? `${base.replace(/\/+$/, '')}${path}` : undefined;
}

/**
 * The `fetch` backend of the server render, pointed at the backend. It rewrites when the request is sent, i.e. after
 * the transfer cache has keyed it: the cache sees the relative `/api/...` URL, the same key the browser asks for, so
 * the browser does not repeat the request. (An interceptor from `withInterceptors` would run before the cache and
 * change the key.) It forwards `Accept-Language` and `X-Request-Id` of the page request. Only the uncached GET of
 * `/api/me` receives the session cookie for the private style guide guard. Without
 * `SSR_API_BASE_URL` an API request fails at once with status 0, like an unreachable backend, and the callers show
 * their fallback.
 *
 * Every request of a render passes here and ends with it (issue 2858): `fetch` waits five minutes for an API that
 * accepts and never answers, and the page waits with it. At the deadline we cancel pending requests and refuse
 * new ones without calling fetch. Both fail with status 0 like an unreachable backend. The browser and the admin
 * do not use this backend.
 */
@Injectable()
export class ApiBaseBackend extends FetchBackend {
  // the application, and this backend with it, lives for one render
  private readonly end = performance.now() + RENDER_LIMIT_MS;
  private readonly base = inject(API_BASE_URL);
  private readonly location = inject(PlatformLocation);
  private readonly incoming = inject(REQUEST, { optional: true });

  public override handle(request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    return defer(() => {
      const remaining = this.end - performance.now();
      const late = throwError(
        () => new HttpErrorResponse({ status: 0, url: request.url, statusText: 'Too late' }),
      );

      if (remaining <= 0) {
        return late;
      }

      const deadline = timer(remaining).pipe(mergeMap(() => late));

      return this.send(request).pipe(takeUntil(deadline));
    });
  }

  private send(request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    const { protocol, hostname, port } = this.location;
    const pageOrigin = `${protocol}//${hostname}${port ? `:${port}` : ''}`;
    const url = backendUrl(request.url, this.base, pageOrigin);

    if (url === undefined) {
      return throwError(
        () =>
          new HttpErrorResponse({
            status: 0,
            url: request.url,
            statusText: 'SSR_API_BASE_URL is not set',
          }),
      );
    }

    if (url === request.url) {
      return super.handle(request);
    }

    // the API sees the language and the request id of the page request being rendered (R-23-16)
    const setHeaders: Record<string, string> = {};

    for (const name of FORWARDED_HEADERS) {
      const value = this.incoming?.headers.get(name);

      if (value) {
        setHeaders[name] = value;
      }
    }

    if (request.method === 'GET' && new URL(url).pathname === '/api/me') {
      const cookie = this.incoming?.headers
        .get('Cookie')
        ?.split(';')
        .filter(pair => pair.split('=')[0]?.trim() !== 'bx_consent')
        .join(';');

      if (cookie) {
        setHeaders['Cookie'] = cookie;
      }
    }

    return super.handle(request.clone({ url, setHeaders }));
  }
}

/** Server only: the base URL of the backend and the backend that uses it. */
export function provideApiBaseUrl(base: () => string | undefined): Provider[] {
  return [
    { provide: API_BASE_URL, useFactory: base },
    { provide: FetchBackend, useClass: ApiBaseBackend },
  ];
}
