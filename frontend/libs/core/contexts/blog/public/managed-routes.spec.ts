import { Component, RESPONSE_INIT, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  convertToParamMap,
  provideRouter,
  type RedirectCommand,
  type RouterStateSnapshot,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiError,
  ManagedPagesApi,
  type ManagedPublicPage,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { contentPageView } from '@basic/contexts/content/api';
import * as legacyRoutes from '@basic/pages-default/blog/routes';
import { delay, firstValueFrom, type Observable, of, throwError } from 'rxjs';

import { type BlockComponent } from '../../../components/blocks/block';
import { BlockRegistry, provideBlockComponents } from '../../../components/blocks/block-registry';
import { TextBlock } from '../../../components/blocks/text-block';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import {
  groupRedirectTarget,
  homePageDesignated,
  type ManagedView,
  resolveHomePage,
  resolveManagedPage,
} from '../module';

it('forwards the managed route helpers used by existing build-outs', () => {
  expect(legacyRoutes.homePageDesignated).toBe(homePageDesignated);
  expect(legacyRoutes.resolveHomePage).toBe(resolveHomePage);
});

const site: SitePublic = {
  siteName: 'Test site',
  defaultLocale: 'de',
  locales: ['de'],
  theme: {
    seeds: { primary: null, secondary: null, tertiary: null },
    fontPreset: null,
  },
  legal: { templateNotice: false },
  blog: { view: 'grid', origin: null },
};

const group = (patch: Record<string, unknown>): ManagedPublicPage =>
  ({
    id: 'g',
    kind: 'group',
    name: 'Guides',
    locale: 'de',
    path: 'anleitungen',
    href: '/de/anleitungen',
    alternates: [],
    breadcrumbs: [],
    content: null,
    items: [],
    total: 1,
    page: 1,
    pages: 1,
    listing: '',
    mode: 'redirect_first_child',
    depth: 'first_level',
    ...patch,
  }) as unknown as ManagedPublicPage;

describe('Group address on the public site', () => {
  it('redirects only in redirect mode, to a path of this site', () => {
    expect(groupRedirectTarget(group({ redirectTo: '/de/anleitungen/erste' }))).toBe(
      '/de/anleitungen/erste',
    );
    expect(groupRedirectTarget(group({ mode: 'overview', redirectTo: '/de/x' }))).toBeNull();
    expect(groupRedirectTarget(group({}))).toBeNull();
  });

  it.each([
    'https://evil.example/x',
    '//evil.example',
    '/de',
    'de/x',
    '/de/x?y=1',
    '/DE/x',
    '/de/../x',
  ])('never follows a target that is not a plain locale path: %s', target => {
    expect(groupRedirectTarget(group({ redirectTo: target }))).toBeNull();
  });
});

describe('Managed page lazy blocks', () => {
  const load = jest.fn<Promise<Type<BlockComponent>>, []>();
  const otherLoad = jest.fn(() => Promise.resolve(TextBlock));
  const page = group({
    kind: 'page',
    content: {
      seo: {},
      blocks: ['x-lazy', 'x-other', 'x-lazy', 'x-unknown'].map((type, index) => ({
        id: String(index),
        type,
        fields: {},
      })),
    },
  });
  let response: { status?: number; headers?: HeadersInit };

  beforeEach(() => {
    response = {};
    load.mockReset().mockResolvedValue(TextBlock);
    otherLoad.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        provideBlockComponents({
          'x-lazy': { loadComponent: load },
          'x-other': { loadComponent: otherLoad },
        }),
        { provide: RESPONSE_INIT, useValue: response },
        { provide: SiteApi, useValue: { get: () => of({}) } },
        { provide: ManagedPagesApi, useValue: { resolve: () => of(page) } },
      ],
    });
  });

  function resolve(path: string): Observable<ManagedView> {
    const route = {
      paramMap: convertToParamMap({ managedPath: path }),
      queryParamMap: convertToParamMap({}),
      parent: { paramMap: convertToParamMap({ lang: 'de' }) },
    } as ActivatedRouteSnapshot;

    return TestBed.runInInjectionContext(() =>
      resolveManagedPage(route, {} as RouterStateSnapshot),
    ) as Observable<ManagedView>;
  }

  it('delivers the page only after its lazy blocks load, starting types in parallel and skipping unknown types', async () => {
    let finish: (component: Type<BlockComponent>) => void = () => undefined;
    load.mockReturnValue(
      new Promise<Type<BlockComponent>>(resolve => {
        finish = resolve;
      }),
    );
    const registry = TestBed.inject(BlockRegistry);
    const resolveBlock = jest.spyOn(registry, 'resolve');
    const delivered = jest.fn();
    const result = firstValueFrom(resolve('first')).then(view => {
      delivered(view);
      return view;
    });
    await Promise.resolve();

    expect(load).toHaveBeenCalledTimes(1);
    expect(otherLoad).toHaveBeenCalledTimes(1);
    expect(resolveBlock.mock.calls).toEqual([['x-lazy'], ['x-other']]);
    expect(delivered).not.toHaveBeenCalled();

    finish(TextBlock);
    expect(await result).toEqual(expect.objectContaining({ status: 200, data: page }));
    expect(registry.component('x-lazy')).toBe(TextBlock);
  });

  it.each(['overview', 'redirect_first_child'] as const)(
    'permanently redirects a former v4 Group address before resolving its %s destination',
    async mode => {
      const former = contentPageView({
        id: 'g',
        type: 'page',
        locale: 'de',
        path: 'alt',
        href: '/de/alt',
        title: '',
        excerpt: '',
        redirectTo: '/de/anleitungen',
        seo: {
          title: '',
          description: '',
          noindex: true,
          nofollow: true,
          canonicalPath: '/de/anleitungen',
          alternates: [],
        },
        breadcrumbs: [],
        teaserMedia: null,
        publishedAt: null,
        contents: [],
      });
      const child = '/de/anleitungen/erste';
      jest
        .spyOn(TestBed.inject(ManagedPagesApi), 'resolve')
        .mockReturnValueOnce(of(former))
        .mockReturnValueOnce(of(group({ mode, redirectTo: mode === 'overview' ? null : child })));
      const redirect = await firstValueFrom(resolve('alt'));
      expect('redirectTo' in redirect && String(redirect.redirectTo)).toBe('/de/anleitungen');
      expect(response.status).toBe(301);
      expect(new Headers(response.headers).get('Cache-Control')).toBe('private, no-store');

      const destination = await firstValueFrom(resolve('anleitungen'));
      if (mode === 'overview') expect(destination.status).toBe(200);
      else expect('redirectTo' in destination && String(destination.redirectTo)).toBe(child);
      expect(response.status).toBe(301);
    },
  );

  it('keeps pagination on a historical 301 and explicitly forbids caching it', async () => {
    jest
      .spyOn(TestBed.inject(ManagedPagesApi), 'resolve')
      .mockReturnValue(of({ ...page, redirectTo: '/de/current' }));
    const queryParams: ActivatedRouteSnapshot['queryParams'] = { page: '3' };
    const route = {
      paramMap: convertToParamMap({ managedPath: 'old' }),
      queryParamMap: convertToParamMap({ page: '3' }),
      queryParams,
      parent: { paramMap: convertToParamMap({ lang: 'de' }) },
    } as ActivatedRouteSnapshot;
    const redirect = await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        resolveManagedPage(route, {} as RouterStateSnapshot),
      ) as Observable<RedirectCommand>,
    );
    expect(redirect.redirectTo.toString()).toBe('/de/current?page=3');
    expect(response.status).toBe(301);
    expect(new Headers(response.headers).get('Cache-Control')).toBe('private, no-store');
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(page));
    const destination = {
      ...route,
      paramMap: convertToParamMap({ managedPath: 'current' }),
    } as ActivatedRouteSnapshot;
    const missing = await firstValueFrom(
      TestBed.runInInjectionContext(() =>
        resolveManagedPage(destination, {} as RouterStateSnapshot),
      ) as Observable<ManagedView>,
    );
    expect(missing.status).toBe(404);
    expect(response.status).toBe(301);
    expect(new Headers(response.headers).get('Cache-Control')).toBe('private, no-store');
  });

  it('keeps the historical 301 when its target Group redirects to its first child', async () => {
    response.status = 301;
    jest
      .spyOn(TestBed.inject(ManagedPagesApi), 'resolve')
      .mockReturnValue(of(group({ redirectTo: '/de/child' })));
    await firstValueFrom(resolve('group'));
    expect(response.status).toBe(301);
  });

  it.each(['2', '0', 'abc'])('ignores page=%s only for an ordinary v4 Page', async query => {
    const route = {
      paramMap: convertToParamMap({ managedPath: 'first' }),
      queryParamMap: convertToParamMap({ page: query }),
      parent: { paramMap: convertToParamMap({ lang: 'de' }) },
    } as ActivatedRouteSnapshot;
    const read = () =>
      firstValueFrom(
        TestBed.runInInjectionContext(() =>
          resolveManagedPage(route, {} as RouterStateSnapshot),
        ) as Observable<ManagedView>,
      );
    const api = jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve');
    const published = { ...page, contentModel: 'v4' as const };
    api.mockReturnValue(of(published));
    expect(await read()).toMatchObject({
      status: 200,
      data: published,
      seo: { canonicalPath: published.href },
    });
    expect(response.status).toBe(200);
    expect(api).toHaveBeenLastCalledWith('de', 'first', query === '2' ? 2 : 1);

    for (const paged of [page, group({ contentModel: 'v4', mode: 'overview' })]) {
      api.mockReturnValue(of(paged));
      expect(await read()).toMatchObject({ status: 404, data: null });
      expect(response.status).toBe(404);
    }
  });

  it('preserves Gone from the public API in SSR without rendering former content', async () => {
    TestBed.overrideProvider(ManagedPagesApi, {
      useValue: { resolve: () => throwError(() => new ApiError(410, {})) },
    });
    const view = await firstValueFrom(resolve('deleted'));
    expect(view.status).toBe(410);
    expect(view.data).toBeNull();
    expect(response.status).toBe(410);
    expect(new Headers(response.headers).get('Cache-Control')).toBe('no-store');
    expect(view.seo['indexable']).toBe(false);
  });

  it.each([
    ['server', 503, true],
    ['server', 404, false],
    ['browser', 0, true],
    ['browser', 429, true],
    ['browser', 503, true],
    ['browser', 404, false],
    ['browser', 410, false],
  ])(
    'in the %s a failure with status %i leaves the address indexable: %s',
    async (side, status, indexable) => {
      if (side === 'browser') TestBed.overrideProvider(RESPONSE_INIT, { useValue: null });
      TestBed.overrideProvider(ManagedPagesApi, {
        useValue: { resolve: () => throwError(() => new ApiError(status, {})) },
      });
      const view = await firstValueFrom(resolve('page'));
      expect(view.data).toBeNull();
      expect(view.seo['indexable']).toBe(indexable);
    },
  );

  it('keeps v4 listing paging metadata, feed discovery and published language links', async () => {
    const listing = group({
      contentModel: 'v4',
      kind: 'listing',
      content: null,
      listing: 'blog',
      mode: undefined,
      total: 45,
      page: 1,
      pages: 3,
      feedPath: '/feed',
      alternates: [{ locale: 'de', path: '/de/anleitungen' }],
      seo: {
        title: 'Published SEO',
        description: 'Listing description',
        indexable: true,
        canonicalPath: '/de/anleitungen',
        previousPath: null,
        nextPath: '/de/anleitungen?page=2',
      },
    });
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(listing));
    expect(await firstValueFrom(resolve('anleitungen'))).toMatchObject({
      status: 200,
      seo: {
        title: 'Published SEO',
        description: 'Listing description',
        canonicalPath: '/de/anleitungen',
        siteNameSuffix: true,
        previousPath: null,
        nextPath: '/de/anleitungen?page=2',
        feedPath: '/feed',
        alternates: [{ locale: 'de', path: '/de/anleitungen' }],
      },
    });
  });

  it('preserves an explicit null canonical for a small v4 archive', async () => {
    const listing = group({
      contentModel: 'v4',
      kind: 'listing',
      content: null,
      listing: 'blog',
      mode: undefined,
      href: '/de/anleitungen/tag/small',
      seo: { indexable: false, canonicalPath: null, alternates: [] },
    });
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(listing));
    const view = await firstValueFrom(resolve('anleitungen/tag/small'));
    expect(view.seo).toMatchObject({ indexable: false, canonicalPath: null, alternates: [] });
  });

  it('omits category breadcrumbs from the structured data of a tag archive', async () => {
    const href = '/de/anleitungen/tag/guides';
    const listing = group({
      contentModel: 'v4',
      kind: 'listing',
      listing: 'blog',
      mode: undefined,
      href,
      tag: { kind: 'tag', name: 'Guides', href, alternates: [] },
      breadcrumbs: [{ name: 'Anleitungen', path: '/de/anleitungen' }],
      seo: { indexable: true, canonicalPath: href, alternates: [] },
    });
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(listing));
    const view = await firstValueFrom(resolve('anleitungen/tag/guides'));
    expect(view.seo).toMatchObject({ canonicalPath: href });
    expect(view.seo).not.toHaveProperty('jsonLd.breadcrumb');
  });

  it('writes the category archive hierarchy without relative items when the site has no origin', async () => {
    const href = '/de/anleitungen/category/food/bread';
    const listing = group({
      contentModel: 'v4',
      kind: 'listing',
      listing: 'blog',
      mode: undefined,
      href,
      tag: { kind: 'category', name: 'Bread', href, alternates: [] },
      breadcrumbs: [
        { name: 'Guides', path: '/de/anleitungen' },
        { name: 'Food', path: '/de/anleitungen/category/food' },
        { name: 'Bread', path: href },
      ],
      seo: { indexable: true, canonicalPath: href, alternates: [] },
    });
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(listing));
    const view = await firstValueFrom(resolve('anleitungen/category/food/bread'));
    expect(view.seo['jsonLd']).toEqual({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: ['Guides', 'Food', 'Bread'].map((name, index) => ({
          '@type': 'ListItem',
          name,
          position: index + 1,
        })),
      },
    });
  });

  it('builds BlogPosting metadata from the published v4 post fields', async () => {
    jest
      .spyOn(TestBed.inject(SiteApi), 'get')
      .mockReturnValue(of({ ...site, blog: { view: 'grid', origin: 'https://public.invalid' } }));
    const post = group({
      breadcrumbs: [{ name: 'Guides', path: '/de/journal/category/guides' }],
      contentModel: 'v4',
      kind: 'page',
      content: {
        kind: 'post',
        title: 'How we test',
        excerpt: 'Published teaser',
        publishedAt: '2026-11-28T12:00:00Z',
        blocks: [],
        seo: {},
        tags: [
          { id: 'testing', name: 'Testing', slug: 'testing', href: '/de/journal/tag/testing' },
        ],
        categories: [{ id: 'guides', name: 'Guides', slug: 'guides' }],
        teaserMedia: {
          alt: 'Teaser',
          variants: [{ url: '/media/teaser.webp', width: 800, height: 450, mime: 'image/webp' }],
        },
      },
    });
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(of(post));
    expect(await firstValueFrom(resolve('journal/how-we-test'))).toMatchObject({
      status: 200,
      seo: {
        image: post.content?.teaserMedia,
        jsonLd: {
          '@type': 'BlogPosting',
          mainEntityOfPage: {
            breadcrumb: {
              '@type': 'BreadcrumbList',
              itemListElement: [
                {
                  position: 1,
                  name: 'Guides',
                  item: 'https://public.invalid/de/journal/category/guides',
                },
              ],
            },
          },
          headline: 'How we test',
          description: 'Published teaser',
          datePublished: '2026-11-28T12:00:00Z',
          inLanguage: 'de',
          keywords: ['Testing'],
          articleSection: ['Guides'],
          image: 'https://public.invalid/media/teaser.webp',
        },
        article: { publishedAt: '2026-11-28T12:00:00Z', section: 'Guides', tags: ['Testing'] },
      },
    });
    if (!post.content) throw new Error('Missing post fixture');
    jest
      .spyOn(TestBed.inject(ManagedPagesApi), 'resolve')
      .mockReturnValue(
        of({ ...post, content: { ...post.content, teaserCaption: 'A public caption' } }),
      );
    expect(await firstValueFrom(resolve('journal/how-we-test'))).toHaveProperty(
      'seo.jsonLd.image',
      {
        '@type': 'ImageObject',
        url: 'https://public.invalid/media/teaser.webp',
        caption: 'A public caption',
      },
    );
    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(
      of({
        ...post,
        content: {
          ...post.content,
          teaserMedia: null,
          seo: { ...post.content.seo, hasHeadImage: true },
        },
      }),
    );
    expect((await firstValueFrom(resolve('journal/how-we-test'))).seo['image']).toEqual({
      variants: [],
      alt: '',
    });

    jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(
      of({
        ...post,
        content: { ...post.content, categories: [] },
      }),
    );
    expect(await firstValueFrom(resolve('journal/how-we-test'))).not.toHaveProperty(
      'seo.article.section',
    );
  });

  it.each(['failed site read', 'missing origin'])(
    'renders a post without a JSON-LD image after a %s',
    async scenario => {
      jest
        .spyOn(TestBed.inject(SiteApi), 'get')
        .mockReturnValue(
          scenario === 'failed site read'
            ? throwError(() => new Error('Site unavailable'))
            : of(site),
        );
      jest.spyOn(TestBed.inject(ManagedPagesApi), 'resolve').mockReturnValue(
        of(
          group({
            contentModel: 'v4',
            kind: 'page',
            content: {
              kind: 'post',
              title: 'How we test',
              seo: {},
              blocks: [],
              teaserMedia: {
                alt: 'Teaser',
                variants: [
                  { url: '/media/teaser.webp', width: 800, height: 450, mime: 'image/webp' },
                ],
              },
            },
          }),
        ),
      );
      const view = await firstValueFrom(resolve('journal/how-we-test'));
      expect(view).toMatchObject({
        status: 200,
        seo: { jsonLd: { '@type': 'BlogPosting', headline: 'How we test' } },
      });
      expect(view).not.toHaveProperty('seo.jsonLd.image');
    },
  );

  it('loads a repeated type once across blocks, concurrent pages and subsequent pages', async () => {
    const views = await Promise.all([
      firstValueFrom(resolve('first')),
      firstValueFrom(resolve('second')),
    ]);
    views.push(await firstValueFrom(resolve('third')));

    expect(views.map(view => view.data)).toEqual([page, page, page]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(otherLoad).toHaveBeenCalledTimes(1);
  });

  it('still delivers the page with status 200 when a lazy loader fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    load.mockRejectedValue(new Error('Chunk unavailable'));
    try {
      const view = await firstValueFrom(resolve('first'));

      expect(view.status).toBe(200);
      expect(view.data).toBe(page);
      expect(response.status).toBe(200);
      expect(TestBed.inject(BlockRegistry).component('x-lazy')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('Start address when the site settings cannot be read (issue 1133)', () => {
  @Component({ template: 'home' })
  class HomeStub {}
  @Component({ template: 'starter start page' })
  class StartStub {}

  const PAGE = { kind: 'page', href: '/de/start', alternates: [], breadcrumbs: [], content: null };

  async function open(site: Observable<unknown>): Promise<{
    response: { status?: number; headers?: HeadersInit };
    text: string;
    requests: readonly unknown[][];
  }> {
    const response: { status?: number; headers?: HeadersInit } = {};
    const resolve = jest.fn(() => of(PAGE));
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([
          {
            path: ':lang',
            children: [
              // the wiring of libs/project/pages/routes.ts: the designated home Page first, the start page after it
              {
                path: '',
                pathMatch: 'full',
                canMatch: [homePageDesignated],
                resolve: { page: resolveHomePage },
                component: HomeStub,
              },
              { path: '', component: StartStub },
            ],
          },
        ]),
        { provide: RESPONSE_INIT, useValue: response },
        { provide: SiteApi, useValue: { get: () => site } },
        { provide: ManagedPagesApi, useValue: { resolve } },
      ],
    });
    await useLanguage();
    const harness = await RouterTestingHarness.create('/de');
    return {
      response,
      text: harness.routeNativeElement?.textContent ?? '',
      requests: resolve.mock.calls,
    };
  }

  it('answers 503 with Retry-After and no-store and never renders the start page', async () => {
    const { response, text } = await open(throwError(() => new Error('cold')));

    expect(text).not.toContain('starter start page');
    expect(response.status).toBe(503);
    expect((response.headers as Headers).get('Retry-After')).toBe('5');
    expect((response.headers as Headers).get('Cache-Control')).toBe('no-store');
  });

  it('answers 503 for a 5xx of the site settings too', async () => {
    const { response, text } = await open(throwError(() => new ApiError(502, {})));

    expect(text).not.toContain('starter start page');
    expect(response.status).toBe(503);
  });

  it('keeps the starter start page with 200 for a slow but healthy site without a home page', async () => {
    const { response, text } = await open(of({ home: null }).pipe(delay(600)));

    expect(text).toBe('starter start page');
    expect(response.status).toBeUndefined();
  });

  it('keeps the starter start page with 200 when the site settings answer 404', async () => {
    const { response, text } = await open(throwError(() => new ApiError(404, {})));

    expect(text).toBe('starter start page');
    expect(response.status).toBeUndefined();
  });

  it('shows the managed home page with 200 when the site designates one', async () => {
    const { response, text } = await open(of({ home: { paths: { de: 'start' } } }));

    expect(text).toBe('home');
    expect(response.status).toBe(200);
  });

  it('uses the v4 empty-path page read when a page owns the home address', async () => {
    const { response, text, requests } = await open(
      of({ contentModel: 'v4', home: { paths: { de: '/de' } } }),
    );

    expect(text).toBe('home');
    expect(response.status).toBe(200);
    expect(requests).toEqual([['de', '', 1]]);
  });

  it('renders the builtin home under v4 when no page owns the empty path', async () => {
    const { response, text, requests } = await open(of({ contentModel: 'v4', home: null }));

    expect(text).toBe('starter start page');
    expect(response.status).toBeUndefined();
    expect(requests).toEqual([]);
  });

  it('keeps the starter start page where no home page is designated', async () => {
    const { response, text } = await open(of({ home: null }));

    expect(text).toBe('starter start page');
    expect(response.status).toBeUndefined();
  });
});
