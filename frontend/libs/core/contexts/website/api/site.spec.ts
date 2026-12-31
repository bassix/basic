import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { makeStateKey, PLATFORM_ID, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { catchError, of, timeout } from 'rxjs';

import { ApiError } from '../../../api/api-error';

import { serverCustomersActive, SITE_REQUEST_TIMEOUT_MS, SiteApi, type SitePublic } from './site';

const SITE: SitePublic = {
  contact: { requireAcknowledgement: false },
  modules: ['newsletter', 'statistics', 'contact'],
  siteName: 'Basic Demo',
  defaultLocale: 'en',
  locales: ['en', 'de'],
  timezone: 'Asia/Tokyo',
  theme: { seeds: { primary: '#0f766e', secondary: null, tertiary: null }, fontPreset: 'system' },
  legal: { templateNotice: true },
  account: { headerLink: true },
};

describe('SiteApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch()), provideHttpClientTesting()],
    }),
  );

  it('transfers the public no-cache site snapshot without a second browser request', () => {
    TestBed.overrideProvider(PLATFORM_ID, { useValue: 'server' });
    const state = TestBed.inject(TransferState);
    const key = makeStateKey<SitePublic | null>('bx-site-public');
    TestBed.inject(SiteApi).get().subscribe();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/site')
      .flush(SITE, { headers: { 'Cache-Control': 'no-cache, public' } });
    expect(state.get(key, null)).toEqual(SITE);
    const serialized = state.toJson();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const browserState = TestBed.inject(TransferState);
    browserState.set(
      key,
      (JSON.parse(serialized) as Record<string, SitePublic>)['bx-site-public'] ?? null,
    );
    const received: SitePublic[] = [];
    TestBed.inject(SiteApi)
      .get()
      .subscribe(site => received.push(site));
    TestBed.inject(SiteApi)
      .get()
      .subscribe(site => received.push(site));

    expect(received).toEqual([SITE, SITE]);
    expect(browserState.hasKey(key)).toBe(false);
    TestBed.inject(HttpTestingController).expectNone('/api/site');
  });

  it('gets the site settings, cached for the transfer to the browser', () => {
    const http = TestBed.inject(HttpTestingController);
    const sites: unknown[] = [];

    TestBed.inject(SiteApi)
      .get()
      .subscribe(site => sites.push(site));
    const request = http.expectOne('/api/site');

    expect([request.request.method, request.request.transferCache]).toEqual(['GET', true]);
    request.flush(SITE);
    expect(sites).toEqual([SITE]);
  });

  it('does not restart the settings wait later in a server render after a stalled request', async () => {
    jest.useFakeTimers();
    try {
      TestBed.overrideProvider(PLATFORM_ID, { useValue: 'server' });
      const api = TestBed.inject(SiteApi);
      const http = TestBed.inject(HttpTestingController);
      const errors: unknown[] = [];
      api.get().subscribe({ error: (error: unknown) => errors.push(error) });
      const request = http.expectOne('/api/site');
      await jest.advanceTimersByTimeAsync(SITE_REQUEST_TIMEOUT_MS);
      api.get().subscribe({ error: (error: unknown) => errors.push(error) });

      expect(request.cancelled).toBe(true);
      expect(errors).toHaveLength(2);
      expect(TestBed.inject(TransferState).hasKey(makeStateKey('bx-site-public'))).toBe(false);
      http.expectNone('/api/site');
    } finally {
      jest.useRealTimers();
    }
  });

  it('fails with an ApiError that carries the status', () => {
    const errors: unknown[] = [];

    TestBed.inject(SiteApi)
      .get()
      .subscribe({ error: (error: unknown) => errors.push(error) });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/site')
      .flush({}, { status: 404, statusText: 'Not Found' });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ApiError);
    expect((errors[0] as ApiError).status).toBe(404);
  });

  it('asks once for all readers of the application, and again after a failure', () => {
    const http = TestBed.inject(HttpTestingController);
    const api = TestBed.inject(SiteApi);
    const sites: unknown[] = [];
    const errors: unknown[] = [];

    api.get().subscribe({ error: (error: unknown) => errors.push(error) });
    http.expectOne('/api/site').flush({}, { status: 503, statusText: 'Unavailable' });
    api.get().subscribe(site => sites.push(site));
    api.get().subscribe(site => sites.push(site));
    http.expectOne('/api/site').flush(SITE);
    api.get().subscribe(site => sites.push(site));

    http.verify();
    expect(errors).toHaveLength(1);
    expect(sites).toEqual([SITE, SITE, SITE]);
  });

  it('cancels the request once every reader has given up on it, so a stalled backend does not hold up the render', () => {
    jest.useFakeTimers();
    try {
      const http = TestBed.inject(HttpTestingController);
      const api = TestBed.inject(SiteApi);
      const answers: unknown[] = [];
      const reader = (ms: number) =>
        api
          .get()
          .pipe(
            timeout({ first: ms }),
            catchError(() => of(null)),
          )
          .subscribe(answer => answers.push(answer));

      reader(1000);
      reader(4000);
      const stalled = http.expectOne('/api/site');

      jest.advanceTimersByTime(1000);
      expect(stalled.cancelled).toBe(false);
      jest.advanceTimersByTime(3000);
      expect([stalled.cancelled, answers]).toEqual([true, [null, null]]);

      reader(4000);
      http.expectOne('/api/site').flush(SITE);
      expect(answers).toEqual([null, null, SITE]);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('serverCustomersActive', () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });

  it.each([
    [['customers'], true],
    [['contact'], false],
    [[], false],
    ['customers', null],
    [[null], null],
    [undefined, null],
  ] as const)('checks the public module list %j anonymously', async (modules, active) => {
    const read = jest
      .fn()
      .mockResolvedValue({ ok: true, json: () => Promise.resolve({ modules }) });
    globalThis.fetch = read;
    expect(await serverCustomersActive('http://backend.invalid/')).toBe(active);
    expect(read).toHaveBeenCalledWith('http://backend.invalid/api/site', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: expect.any(AbortSignal) as unknown,
    });
  });

  it('leaves failed reads unknown and retries on the next request', async () => {
    const read = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.reject(new SyntaxError()) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ modules: [] }) });
    globalThis.fetch = read;
    expect(await serverCustomersActive(undefined)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    const base = 'http://backend.invalid';
    expect(await serverCustomersActive(base)).toBeNull();
    expect(await serverCustomersActive(base)).toBeNull();
    expect(await serverCustomersActive(base)).toBeNull();
    expect(await serverCustomersActive(base)).toBe(false);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('leaves a timed out read unknown', async () => {
    const controller = new AbortController();
    const deadline = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    try {
      globalThis.fetch = jest.fn(
        (_url, options?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
          }),
      );
      const result = serverCustomersActive('http://backend.invalid');
      expect(deadline).toHaveBeenCalledWith(SITE_REQUEST_TIMEOUT_MS);
      controller.abort();
      expect(await result).toBeNull();
    } finally {
      deadline.mockRestore();
    }
  });
});
