import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { ApplicationRef, CSP_NONCE } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThemeService } from '@basic/components';

import {
  AdminSite,
  SITE_NAME_FALLBACK,
  SITE_THEME_CSS,
  SITE_THEME_STYLE_ID,
  type SiteThemeCss,
} from './admin-site';

// A stand-in for the shared resolver: the theme and the stored theme it was given.
const loadCss = jest.fn(
  (): Promise<SiteThemeCss> =>
    Promise.resolve(
      (theme, stored) => `${theme} ${JSON.stringify(stored.seeds)} ${stored.fontPreset}`,
    ),
);

const site = (seeds: Record<string, string | null>, fontPreset: string | null = null): object => ({
  siteName: 'Acme',
  defaultLocale: 'en',
  locales: ['en'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null, ...seeds }, fontPreset },
  legal: { templateNotice: false },
});

function setup(): AdminSite {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SITE_NAME_FALLBACK, useValue: 'Fallback' },
      { provide: CSP_NONCE, useValue: 'n0nce' },
      {
        provide: SITE_THEME_CSS,
        useValue: loadCss,
      },
    ],
  });
  return TestBed.inject(AdminSite);
}

async function respond(body: Parameters<TestRequest['flush']>[0]): Promise<void> {
  const request = TestBed.inject(HttpTestingController).expectOne('/api/site');

  if (body === 'error') {
    request.flush(null, { status: 503, statusText: 'Unavailable' });
  } else {
    request.flush(body);
  }
  TestBed.tick();
  await TestBed.inject(ApplicationRef).whenStable();
  TestBed.tick();
}

const style = (): HTMLStyleElement | null =>
  document.getElementById(SITE_THEME_STYLE_ID) as HTMLStyleElement | null;

beforeEach(() => loadCss.mockClear());
afterEach(() => {
  style()?.remove();
  document.cookie = 'bx_theme=; Path=/; Max-Age=0';
});

describe('AdminSite', () => {
  it('starts loading at construction and applies the stored theme with the page nonce once the site arrives', async () => {
    const admin = setup();

    expect(loadCss).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    TestBed.tick();
    expect(style()).toBeNull();
    await respond(site({ primary: '#123456' }, 'serif'));

    expect(admin.name()).toBe('Acme');
    expect(style()?.nonce).toBe('n0nce');
    expect(style()?.textContent).toBe(
      'basic {"primary":"#123456","secondary":null,"tertiary":null} serif',
    );
  });

  it('renders without waiting for the resolver, then applies and follows the active theme without reloading', async () => {
    let resolveCss: (css: SiteThemeCss) => void = () => undefined;
    const pending = new Promise<SiteThemeCss>(resolve => {
      resolveCss = resolve;
    });

    loadCss.mockReturnValueOnce(pending);
    const admin = setup();

    expect(loadCss).toHaveBeenCalledTimes(1);
    await respond(site({ tertiary: '#abcdef' }));
    expect(admin.name()).toBe('Acme');
    expect(style()).toBeNull();

    resolveCss((theme, stored) => `${theme} ${JSON.stringify(stored.seeds)} ${stored.fontPreset}`);
    await Promise.resolve();
    TestBed.tick();
    expect(style()?.textContent).toBe(
      'basic {"primary":null,"secondary":null,"tertiary":"#abcdef"} null',
    );
    TestBed.inject(ThemeService).chooseTheme('indigo');
    TestBed.tick();

    expect(style()?.textContent).toBe(
      'indigo {"primary":null,"secondary":null,"tertiary":"#abcdef"} null',
    );
    expect(loadCss).toHaveBeenCalledTimes(1);
  });

  it('applies a typeface preset without seeds', async () => {
    setup();
    await respond(site({}, 'system'));

    expect(style()?.textContent).toBe(
      'basic {"primary":null,"secondary":null,"tertiary":null} system',
    );
  });

  it.each([
    ['malformed custom theme', site({ primary: 'red' }, 'comic'), 'Acme'],
    ['absent custom theme', site({}), 'Acme'],
    ['failed /api/site request', 'error', 'Fallback'],
  ])('adds no style element for a %s', async (_case, body, name) => {
    const admin = setup();

    expect(loadCss).toHaveBeenCalledTimes(1);
    await respond(body);
    expect(admin.name()).toBe(name);
    expect(style()).toBeNull();
  });

  it('keeps the site usable with the default theme when the resolver fails to load', async () => {
    loadCss.mockRejectedValueOnce(new Error('Chunk unavailable'));
    const admin = setup();

    await respond(site({ primary: '#123456' }));

    expect(admin.name()).toBe('Acme');
    expect(style()).toBeNull();
    expect(loadCss).toHaveBeenCalledTimes(1);
  });
});
