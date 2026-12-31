import { PlatformLocation } from '@angular/common';
import { HttpErrorResponse, HttpRequest } from '@angular/common/http';
import { REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { API_BASE_URL, ApiBaseBackend, backendUrl, RENDER_LIMIT_MS } from './api-base-url';

const BASE = 'http://backend:10200';
const PAGE = 'http://localhost:10242';

describe('backendUrl', () => {
  it.each(['/api/operator', '/api', '/api?x=1', '/api/legal/en/privacy?x=1'])(
    'puts the backend origin in front of the relative URL %s',
    url => {
      expect(backendUrl(url, BASE, PAGE)).toBe(`${BASE}${url}`);
    },
  );

  it.each([
    ['http://localhost:10242/api/operator', `${BASE}/api/operator`],
    ['http://localhost:10242/api/forms/token?form=contact', `${BASE}/api/forms/token?form=contact`],
  ])('moves %s from the origin of the page to the backend', (url, expected) => {
    expect(backendUrl(url, BASE, PAGE)).toBe(expected);
  });

  it('does not double the slash when the base ends with one', () => {
    expect(backendUrl('/api/operator', `${BASE}/`, PAGE)).toBe(`${BASE}/api/operator`);
  });

  it.each([
    '/apiary',
    '/assets/api/x',
    '/en/home',
    'https://example.org/api/x',
    'http://localhost:10243/api/x',
    'http://localhost:10242/en/home',
    '//cdn.example.org/api/x',
  ])('leaves %s as it is', url => {
    expect(backendUrl(url, BASE, PAGE)).toBe(url);
  });

  it.each([undefined, ''])('refuses an API request when the base is %p', base => {
    expect(backendUrl('/api/operator', base, PAGE)).toBeUndefined();
    expect(backendUrl(`${PAGE}/api/operator`, base, PAGE)).toBeUndefined();
  });

  it.each([undefined, ''])('still lets other URLs pass when the base is %p', base => {
    expect(backendUrl('https://example.org/api/x', base, PAGE)).toBe('https://example.org/api/x');
    expect(backendUrl(`${PAGE}/en`, base, PAGE)).toBe(`${PAGE}/en`);
  });
});

describe('ApiBaseBackend', () => {
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();
  let original: typeof globalThis.fetch;

  function backend(base: string | undefined, incoming: Request | null = null): ApiBaseBackend {
    TestBed.configureTestingModule({
      providers: [
        ApiBaseBackend,
        { provide: REQUEST, useValue: incoming },
        { provide: API_BASE_URL, useValue: base },
        {
          provide: PlatformLocation,
          useValue: { protocol: 'http:', hostname: 'localhost', port: '10242' },
        },
      ],
    });

    return TestBed.inject(ApiBaseBackend);
  }

  beforeEach(() => {
    original = globalThis.fetch;
    fetchMock.mockReset();
    // jsdom has no Response; the call itself is what the tests look at
    fetchMock.mockRejectedValue(new Error('stop'));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = original;
  });

  it.each(['/api/operator', 'http://localhost:10242/api/operator'])(
    'fails %s at once with status 0 and sends nothing when no base is set (no request to the SSR server itself)',
    async url => {
      const error = await firstValueFrom(
        backend(undefined).handle(new HttpRequest('GET', url)),
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect((error as HttpErrorResponse).status).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('sends an API request to the backend when a base is set', async () => {
    await firstValueFrom(
      backend(BASE).handle(new HttpRequest('GET', 'http://localhost:10242/api/operator')),
    ).catch(() => undefined);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/operator`);
  });

  it('sends any other request as it is', async () => {
    await firstValueFrom(
      backend(undefined).handle(new HttpRequest('GET', 'https://example.org/data.json')),
    ).catch(() => undefined);

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://example.org/data.json');
  });

  // Issue 2858: an API that accepts and never answers.
  describe('the time of a render', () => {
    /** Sends a request and records how it ends. */
    function send(b: ApiBaseBackend): { status?: number } {
      const outcome: { status?: number } = {};

      b.handle(new HttpRequest('GET', '/api/any')).subscribe({
        error: (error: HttpErrorResponse) => {
          outcome.status = error.status;
        },
      });

      return outcome;
    }

    beforeEach(() => {
      jest.useFakeTimers();
      fetchMock.mockReturnValue(new Promise(() => undefined));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('cancels any request without an answer, which fails like an unreachable backend', async () => {
      const outcome = send(backend(BASE));

      await jest.advanceTimersByTimeAsync(RENDER_LIMIT_MS - 1);
      expect(outcome.status).toBeUndefined();
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      expect(outcome.status).toBe(0);
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    });

    it('ends requests that wait for each other with the render', async () => {
      const b = backend(BASE);

      await jest.advanceTimersByTimeAsync(RENDER_LIMIT_MS - 1000);
      const last = send(b);

      await jest.advanceTimersByTimeAsync(1000);
      expect(last.status).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const after = send(b);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(after.status).toBe(0);
    });

    it('leaves no timer behind an answer, which would hold up the page', async () => {
      fetchMock.mockRejectedValue(new Error('refused'));
      const outcome = send(backend(BASE));

      await jest.advanceTimersByTimeAsync(0);
      expect(outcome.status).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('headers of the page request', () => {
    // jsdom has no fetch `Request`; the backend reads only `headers.get`
    function page(headers: Record<string, string>): Request {
      const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

      return {
        headers: { get: (name: string) => lower.get(name.toLowerCase()) ?? null },
      } as unknown as Request;
    }

    async function sentHeaders(
      b: ApiBaseBackend,
      url = '/api/greeting',
    ): Promise<Record<string, string>> {
      await firstValueFrom(b.handle(new HttpRequest('GET', url))).catch(() => undefined);

      return (fetchMock.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    }

    it('passes the language and the request id of the page, and nothing else', async () => {
      const headers = await sentHeaders(
        backend(
          BASE,
          page({
            'Accept-Language': 'de-DE,de;q=0.9',
            'X-Request-Id': 'abc-123',
            Cookie: 'bx_session=secret',
            Authorization: 'Bearer secret',
          }),
        ),
      );

      expect(headers['Accept-Language']).toBe('de-DE,de;q=0.9');
      expect(headers['X-Request-Id']).toBe('abc-123');
      expect(Object.keys(headers).map(name => name.toLowerCase())).not.toEqual(
        expect.arrayContaining(['cookie']),
      );
      expect(Object.keys(headers).map(name => name.toLowerCase())).not.toEqual(
        expect.arrayContaining(['authorization']),
      );
    });

    it('adds nothing when the server render has no request', async () => {
      const headers = await sentHeaders(backend(BASE, null));

      expect(headers['Accept-Language']).toBeUndefined();
      expect(headers['X-Request-Id']).toBeUndefined();
    });

    it('never forwards the consent cookie with the session lookup', async () => {
      const headers = await sentHeaders(
        backend(BASE, page({ Cookie: 'bx_session=synthetic; bx_consent=v1-2.1; bx_lang=en' })),
        '/api/me',
      );
      expect(headers['Cookie']).toBe('bx_session=synthetic; bx_lang=en');
    });

    it.each(['/api/me', 'http://localhost:10242/api/me'])(
      'forwards a session cookie only to %s on the configured backend',
      async url => {
        const headers = await sentHeaders(
          backend(BASE, page({ Cookie: 'synthetic-session', Authorization: 'never-forward' })),
          url,
        );

        expect(headers['Cookie']).toBe('synthetic-session');
        expect(headers['Authorization']).toBeUndefined();
      },
    );

    it('does not carry the values of one request over to the next', async () => {
      for (const id of ['first', 'second']) {
        fetchMock.mockClear();
        expect(
          (await sentHeaders(backend(BASE, page({ 'X-Request-Id': id }))))['X-Request-Id'],
        ).toBe(id);
        TestBed.resetTestingModule();
      }
    });

    it('does not add the headers to a request for another origin', async () => {
      const headers = await sentHeaders(
        backend(BASE, page({ 'X-Request-Id': 'abc' })),
        'https://example.org/data.json',
      );

      expect(headers['X-Request-Id']).toBeUndefined();
    });
  });
});
