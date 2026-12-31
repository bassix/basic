import { ApplicationRef, Component, CUSTOM_ELEMENTS_SCHEMA, PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { OriginRefusal, SiteApi, type SitePublic } from '@basic/api';
import { type Observable, of, throwError } from 'rxjs';

import { optedOut, referrerHost, routePath, UsageTracker } from './usage-tracker';

@Component({ selector: 'bx-test-page', template: '<main></main>' })
class Page {}

@Component({ selector: 'bx-test-outlet', imports: [RouterOutlet], template: '<router-outlet />' })
class Outlet {}

@Component({
  selector: 'bx-test-missing',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: '<bx-not-found-page></bx-not-found-page>',
})
class Missing {}

const sent = jest.fn<Promise<unknown>, [string, RequestInit]>();

/** What `GET /api/site` answers: the statistics switched on, off, unknown to an older backend, or the request failing. */
type Switch = 'foreign' | 'missing' | 'on' | 'off' | 'unknown' | 'failing' | 'ignoreSignals';

function site(state: Switch): Observable<SitePublic> {
  const base = {
    siteName: 'Demo',
    blog: { view: 'grid', origin: document.location.origin },
  } as SitePublic;

  return {
    foreign: of({
      ...base,
      modules: ['statistics'],
      blog: { view: 'grid' as const, origin: 'https://other.test' },
    }),
    missing: of({ ...base, modules: ['statistics'], blog: undefined }),
    on: of({ ...base, modules: ['statistics'] }),
    ignoreSignals: of({
      ...base,
      modules: ['statistics'],
      insights: { enabled: true, respectPrivacySignals: false },
    }),
    off: of({ ...base, modules: [] }),
    unknown: of(base),
    failing: throwError(() => new Error('offline')),
  }[state];
}

function setup(
  platform = 'browser',
  state: Switch = 'on',
): { router: Router; tracker: UsageTracker } {
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: platform },
      { provide: SiteApi, useValue: { get: () => site(state) } },
      provideRouter([
        { path: 'missing', component: Missing },
        { path: '**', component: Page },
      ]),
    ],
  });

  return { router: TestBed.inject(Router), tracker: TestBed.inject(UsageTracker) };
}

async function visit(router: Router, url: string): Promise<void> {
  await router.navigateByUrl(url);
  await TestBed.inject(ApplicationRef).whenStable();
  await new Promise(resolve => setTimeout(resolve));
}

const bodies = (): unknown[] =>
  sent.mock.calls.map(([, init]) => JSON.parse(String(init.body as string)) as unknown);

function define(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, configurable: true });
}

beforeEach(() => {
  sent.mockReset().mockResolvedValue({ status: 202 });
  define(globalThis, 'fetch', sent);
  define(document, 'referrer', '');
  define(window.navigator, 'globalPrivacyControl', undefined);
  define(window.navigator, 'doNotTrack', null);
});

describe('UsageTracker', () => {
  it.each(['foreign', 'missing'] as const)(
    'sends nothing from first load through reload with %s canonical origin',
    async state => {
      for (let load = 0; load < 2; load++) {
        const { router, tracker } = setup('browser', state);
        tracker.start();
        await visit(router, '/en');
        await visit(router, '/missing');
        expect(sent).not.toHaveBeenCalled();
        TestBed.resetTestingModule();
      }
    },
  );

  it.each([
    ['globalPrivacyControl', true],
    ['doNotTrack', '1'],
  ] as const)(
    'counts with %s only when the saved policy explicitly ignores signals',
    async (name, value) => {
      define(window.navigator, name, value);
      const { router, tracker } = setup('browser', 'ignoreSignals');
      tracker.start();
      await visit(router, '/en');
      expect(bodies()).toEqual([{ event: 'pageview', path: '/en' }]);
    },
  );
  it('stops counting immediately if a mutation contradicts the settings snapshot', async () => {
    const { router, tracker } = setup();
    tracker.start();
    TestBed.inject(OriginRefusal).record();
    await visit(router, '/en');
    expect(sent).not.toHaveBeenCalled();
  });

  it('counts each page once with its path only, the referring host for the first page only', async () => {
    define(document, 'referrer', 'https://search.example/results?q=private');
    const { router, tracker } = setup();

    tracker.start();
    await visit(router, '/en/about?utm=campaign#team');
    await visit(router, '/en/contact');

    expect(bodies()).toEqual([
      { event: 'pageview', path: '/en/about', referrer: 'search.example' },
      { event: 'pageview', path: '/en/contact' },
    ]);
  });

  it('sends anonymous, keepalive and to the telemetry endpoint only', async () => {
    const { router, tracker } = setup();

    tracker.start();
    await visit(router, '/en');

    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]?.[0]).toBe('/api/telemetry');
    expect(sent.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('counts a page that shows the not-found page as a missing page', async () => {
    const { router, tracker } = setup();
    const fixture = TestBed.createComponent(Outlet);

    tracker.start();
    await router.navigateByUrl('/missing');
    fixture.detectChanges();
    await TestBed.inject(ApplicationRef).whenStable();
    await new Promise(resolve => setTimeout(resolve));

    expect(bodies()).toEqual([{ event: 'notfound', path: '/missing' }]);
  });

  it('sends nothing for the style guide, from the server render or with Global Privacy Control or Do Not Track', async () => {
    const guide = setup();

    guide.tracker.start();
    await visit(guide.router, '/en/styleguide/colors');
    expect(sent).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const server = setup('server');

    server.tracker.start();
    await visit(server.router, '/en');
    expect(sent).not.toHaveBeenCalled();

    for (const [name, value] of [
      ['globalPrivacyControl', true],
      ['doNotTrack', '1'],
    ] as const) {
      TestBed.resetTestingModule();
      define(window.navigator, name, value);
      const { router, tracker } = setup();

      tracker.start();
      await visit(router, '/en');
      define(window.navigator, name, name === 'doNotTrack' ? null : undefined);
    }
    expect(sent).not.toHaveBeenCalled();
  });

  it.each(['off', 'unknown', 'failing'] as const)(
    'sends no request at all while the site has the statistics %s',
    async state => {
      const { router, tracker } = setup('browser', state);

      tracker.start();
      await visit(router, '/en');
      await visit(router, '/en/about');

      expect(sent).not.toHaveBeenCalled();
    },
  );

  it('ignores a failing request', async () => {
    sent.mockRejectedValue(new Error('offline'));
    const { router, tracker } = setup();

    tracker.start();
    await visit(router, '/en');

    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('usage helpers', () => {
  it.each([
    ['/en/about?x=1#y', '/en/about'],
    ['/en/a;matrix=1/b', '/en/a'],
    ['/', '/'],
  ])('reduces %s to the route path %s', (url, expected) => {
    expect(routePath(url)).toBe(expected);
  });

  it('reads a referrer as a host name, never the own site or a non-website', () => {
    expect(referrerHost('https://www.search.example/a?b=1', 'site.example')).toBe(
      'www.search.example',
    );
    expect(referrerHost('https://site.example/en', 'site.example')).toBeUndefined();
    expect(referrerHost('android-app://com.example', 'site.example')).toBeUndefined();
    expect(referrerHost('', 'site.example')).toBeUndefined();
    expect(referrerHost('http://203.0.113.9/', 'site.example')).toBeUndefined();
    expect(referrerHost('http://localhost:4200/', 'site.example')).toBeUndefined();
    expect(referrerHost('https://search.example./', 'site.example')).toBeUndefined();
  });

  it('reads the opt-out signals', () => {
    expect(optedOut({ globalPrivacyControl: true })).toBe(true);
    expect(optedOut({ doNotTrack: '1' })).toBe(true);
    expect(optedOut({ doNotTrack: '0' })).toBe(false);
    expect(optedOut({})).toBe(false);
  });
});
