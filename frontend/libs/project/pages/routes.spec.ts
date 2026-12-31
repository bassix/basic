import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type CanMatchFn, convertToParamMap, type Route, UrlSegment } from '@angular/router';
import { ApiError, SiteApi, type SitePublic } from '@basic/api';
import { loadManagedPage, matchManagedPage } from '@basic/contexts/blog';
import {
  CORE_PAGE_SLUGS,
  KNOWN_LOCALES,
  LEGAL_SLUGS,
  localizeSegments,
  TOPIC_SLUGS,
  TOPICS,
} from '@basic/i18n';
import { StarterStartPage } from '@basic/pages-default/starter-start';
import { firstValueFrom, isObservable, type Observable, of, throwError } from 'rxjs';

import { PROJECT_PAGE_SLUGS } from './page-slugs';
import { pageRoutes } from './routes';

// The cases below set the switch of the starter presentation themselves: a generated build-out has it off
// (`bin/starter-init.sh`), and its copy of this spec must not depend on the value in `../site`.
jest.mock('../site', () => ({ STARTER_PRESENTATION: true }));
const siteConfig = jest.requireMock<{ STARTER_PRESENTATION: boolean }>('../site');

/** Runs the one functional `canMatch` guard of a route in an injection context, with the answer of `GET /api/site`. */
function runMatch(route: Route, site: Observable<Partial<SitePublic>> = of({})): Promise<unknown> {
  TestBed.configureTestingModule({
    providers: [{ provide: SiteApi, useValue: { get: () => site } }],
  });
  const guard = route.canMatch?.[0] as (() => unknown) | undefined;
  const answer = TestBed.runInInjectionContext(() => guard?.());

  return isObservable(answer) ? firstValueFrom(answer) : Promise.resolve(answer);
}

describe('pageRoutes', () => {
  beforeEach(() => {
    siteConfig.STARTER_PRESENTATION = true;
  });

  it('answers the start address with the starter presentation first while it is on, then the designated home Page, then the start page', async () => {
    const [presentation] = pageRoutes;
    const home = pageRoutes[1];
    const start = pageRoutes[2];
    if (!presentation) throw new Error('The presentation route is missing.');

    expect(presentation.path).toBe('');
    expect(presentation.loadComponent && (await presentation.loadComponent())).toBe(
      StarterStartPage,
    );
    expect(presentation.canMatch).toHaveLength(1);
    expect(await runMatch(presentation, of({ home: { paths: {}, starter: true } }))).toBe(true);

    if (!home || !start) throw new Error('The home and the start route are missing.');

    expect(home.path).toBe('');
    expect(home.canMatch).toHaveLength(1);
    expect(home.resolve).toHaveProperty('page');
    expect(home.component).toBeUndefined();
    expect(home.loadComponent).toBe(loadManagedPage);
    expect(start.path).toBe('');
    expect(start.canMatch).toBeUndefined();
    expect(start.data).toEqual({
      seo: { titleKey: 'home.title', descriptionKey: 'seo.start.description' },
    });
  });

  it('keeps the home Page and the start page first, then the style guide before the core routes', () => {
    expect(pageRoutes.slice(0, 4).map(route => route.path)).toEqual(['', '', '', 'styleguide']);
  });

  it('keeps exact topic paths distinct from other registered pages', () => {
    const other = Object.values({ ...CORE_PAGE_SLUGS, ...LEGAL_SLUGS }).flatMap(slugs =>
      Object.values(slugs),
    );
    for (const id of TOPICS) {
      for (const path of Object.values(TOPIC_SLUGS[id])) expect(other).not.toContain(path);
    }
  });

  it.each(KNOWN_LOCALES)('matches only enabled topic addresses in %s', locale => {
    const projectRoots = new Set(
      Object.values(PROJECT_PAGE_SLUGS)
        .flatMap(slugs => Object.values(slugs))
        .map(slug => slug.split('/')[0]),
    );
    for (const id of TOPICS) {
      const path = TOPIC_SLUGS[id][locale];
      const segments = path.split('/').map(part => new UrlSegment(part, {}));
      const owned = projectRoots.has(segments[0]?.path);
      const route = pageRoutes.find(item => item.path === path && item.pathMatch === 'full');
      const guard = route?.canMatch?.[0] as CanMatchFn | undefined;
      if (!route || typeof guard !== 'function') throw new Error('Missing topic guard');
      const match = (lang: string) =>
        guard(route, segments, { paramMap: convertToParamMap({ lang }) } as never);
      siteConfig.STARTER_PRESENTATION = true;
      expect(match(locale)).toBe(true);
      expect(match(locale === 'en' ? 'de' : 'en')).toBe(false);
      if (!owned) expect(localizeSegments(path.split('/'), 'en').join('/')).toBe(path);
      siteConfig.STARTER_PRESENTATION = false;
      expect(match(locale)).toBe(false);
      expect(matchManagedPage(segments, {} as never, {}) === null).toBe(owned);
    }
    expect(
      matchManagedPage([new UrlSegment('unclaimed-topic', {})], {} as never, {}),
    ).not.toBeNull();
  });

  it.each([
    [false, of({}), 404],
    [true, of({ home: { starter: false } }), 404],
    [true, throwError(() => new ApiError(503)), 503],
  ] as const)('refuses a hidden or failed topic (%s, %p, %s)', async (enabled, site, status) => {
    siteConfig.STARTER_PRESENTATION = enabled;
    const response = {};
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => site } },
        { provide: RESPONSE_INIT, useValue: response },
      ],
    });
    const resolve: unknown = pageRoutes.find(route => route.path === 'about/modules')?.resolve?.[
      'page'
    ];
    if (typeof resolve !== 'function') throw new Error('Missing topic resolver');
    const page: unknown = await TestBed.runInInjectionContext((): unknown =>
      resolve(
        {
          url: [],
          parent: { paramMap: convertToParamMap({ lang: 'en' }) },
        },
        {},
      ),
    );
    expect(response).toMatchObject({ status });
    expect(page).toMatchObject(
      // a failed request says nothing about the page: 503, never noindex (issue 3036)
      status === 404
        ? { status, seo: { indexable: false } }
        : { status, seo: { titleKey: 'blog.error', canonicalPath: null } },
    );
    expect(JSON.stringify(page).includes('"indexable":false')).toBe(status === 404);
    expect(page).not.toHaveProperty('view');
  });

  it.each([
    [
      'the seeded home is untouched (v4)',
      of({ home: { paths: { en: '/en' }, starter: true } }),
      true,
    ],
    [
      'an own home is designated or loaded (v4 or v3)',
      of({ home: { paths: { en: '/en' }, starter: false } }),
      false,
    ],
    ['no home is designated (v3)', of({ home: { paths: {}, starter: true } }), true],
    ['an older server names a home but has no flag', of({ home: { paths: { en: '/en' } } }), false],
    ['an older server names no home and has no flag', of({ home: { paths: {} } }), true],
    ['there are no site settings (404)', throwError(() => new ApiError(404)), true],
    ['the settings cannot be read (503)', throwError(() => new ApiError(503)), false],
  ])('shows the presentation when %s: %s', async (_name, site, expected) => {
    const [presentation] = pageRoutes;

    expect(await runMatch(presentation ?? {}, site as Observable<Partial<SitePublic>>)).toBe(
      expected,
    );
  });

  it('answers a designated home without public paths (v3) as before this change: neither the presentation nor the managed home, the start page', async () => {
    const [presentation, home] = pageRoutes;
    const site = of({ home: { paths: {}, starter: false } });

    expect(await runMatch(presentation ?? {}, site)).toBe(false);
    TestBed.resetTestingModule();
    expect(await runMatch(home ?? {}, site)).toBe(false);
  });

  it('leaves the start address to the build-out routes when the presentation is off', async () => {
    siteConfig.STARTER_PRESENTATION = false;
    const [presentation, home] = pageRoutes;

    expect(await runMatch(presentation ?? {}, of({ home: { paths: {}, starter: true } }))).toBe(
      false,
    );
    expect(home?.resolve).toHaveProperty('page');
  });

  it('follows the configured switch of this project: on in the starter, off in a generated build-out', async () => {
    const { STARTER_PRESENTATION } = jest.requireActual<{ STARTER_PRESENTATION: boolean }>(
      '../site',
    );
    siteConfig.STARTER_PRESENTATION = STARTER_PRESENTATION;
    const [presentation] = pageRoutes;

    expect(await runMatch(presentation ?? {}, of({ home: { paths: {}, starter: true } }))).toBe(
      STARTER_PRESENTATION,
    );
  });
});
