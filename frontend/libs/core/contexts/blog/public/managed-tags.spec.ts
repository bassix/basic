import { Component, RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  convertToParamMap,
  provideRouter,
  type RedirectCommand,
  Router,
  type RouterStateSnapshot,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, ManagedPagesApi, type ManagedPublicPage, SiteApi } from '@basic/api';
import { firstValueFrom, type Observable, of, throwError } from 'rxjs';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import {
  type ManagedView,
  matchManagedPage,
  resolveManagedPage,
  siteRedirectTarget,
} from '../module';

const tag = {
  id: 'seo',
  name: 'SEO',
  slug: 'seo',
  count: 3,
  href: '/en/blog/tag/seo',
  alternates: [{ locale: 'de', path: '/de/wissen/tag/seo' }],
} as const;
const listing = {
  id: 'blog',
  kind: 'listing',
  name: 'Blog',
  locale: 'en',
  path: 'blog',
  href: '/en/blog',
  alternates: [],
  breadcrumbs: [],
  content: null,
  children: [],
  items: [],
  tags: [tag],
  tag,
  total: 3,
  page: 1,
  pages: 1,
  listing: 'blog',
  seo: { indexable: true, canonicalPath: tag.href, alternates: [{ locale: 'en', path: tag.href }] },
} as const satisfies ManagedPublicPage;

describe('managed listing topics', () => {
  const response: { status?: number; headers?: HeadersInit } = {};
  let api: { resolve: jest.Mock };

  beforeEach(async () => {
    delete response.status;
    delete response.headers;
    api = { resolve: jest.fn(() => of(listing)) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        { provide: RESPONSE_INIT, useValue: response },
        { provide: ManagedPagesApi, useValue: api },
        {
          provide: SiteApi,
          useValue: { get: () => of({ blog: { origin: 'https://site.example' } }) },
        },
      ],
    });
    await useLanguage();
  });

  async function resolve(
    path = 'blog/tag/seo',
    query: Record<string, unknown> = {},
  ): Promise<ManagedView | RedirectCommand> {
    const route = {
      paramMap: convertToParamMap({ managedPath: path }),
      queryParamMap: convertToParamMap(query),
      parent: { paramMap: convertToParamMap({ lang: 'en' }) },
    } as ActivatedRouteSnapshot;
    return firstValueFrom(
      TestBed.runInInjectionContext(
        () =>
          resolveManagedPage(route, {} as RouterStateSnapshot) as Observable<
            ManagedView | RedirectCommand
          >,
      ),
    );
  }

  it('requests the shared listing path and maps only API SEO alternates, including paginated canonicals', async () => {
    api.resolve.mockReturnValue(
      of({
        ...listing,
        page: 2,
        pages: 2,
        seo: { ...listing.seo, canonicalPath: tag.href + '?page=2' },
      }),
    );
    const result = await resolve('blog/tag/seo', { page: '2', tag: 'ignored' });
    expect(api.resolve).toHaveBeenCalledWith('en', 'blog/tag/seo', 2);
    expect(result).toMatchObject({
      status: 200,
      seo: {
        title: 'SEO – Blog',
        description: 'Posts on SEO in Blog.',
        indexable: true,
        canonicalPath: tag.href + '?page=2',
        alternates: listing.seo.alternates,
      },
    });
    expect(response.status).toBe(200);
  });

  it('keeps noindex SEO empty even when the language menu has alternates', async () => {
    api.resolve.mockReturnValue(
      of({ ...listing, total: 2, seo: { indexable: false, canonicalPath: null, alternates: [] } }),
    );
    expect(await resolve()).toMatchObject({
      seo: { indexable: false, canonicalPath: null, alternates: [] },
      data: { tag: { alternates: tag.alternates } },
    });
  });

  it.each([
    ['blog/tag/Bad', {}],
    ['blog/tag/' + 'a'.repeat(161), {}],
  ])('rejects malformed paths before fetching: %s', async (path, query) => {
    expect(await resolve(path, query as Record<string, unknown>)).toMatchObject({
      status: 404,
      data: null,
    });
    expect(api.resolve).not.toHaveBeenCalled();
  });

  it.each([
    ['blog/tag/seo', { page: '0' }],
    ['blog/tag/seo', { page: ['1', '2'] }],
    ['blog/tag/seo', { page: '100001' }],
  ])('rejects malformed pagination after identifying the listing: %s', async (path, query) => {
    expect(await resolve(path, query as Record<string, unknown>)).toMatchObject({
      status: 404,
      data: null,
    });
    expect(api.resolve).toHaveBeenCalledWith('en', path, 1);
  });

  it('uses stored Pages at tag-shaped paths without interpreting the path as a tag', async () => {
    api.resolve.mockReturnValue(of({ ...listing, tag: null, seo: null, name: 'Stored Page' }));
    expect(await resolve()).toMatchObject({
      status: 200,
      seo: { title: 'Stored Page', canonicalPath: '/en/blog' },
    });
  });

  it('answers 404 for empty views, missing tags and pagination past the last page', async () => {
    api.resolve.mockReturnValue(of({ ...listing, total: 0 }));
    expect(await resolve()).toMatchObject({ status: 404, data: null });
    api.resolve.mockReturnValue(of(listing));
    expect(await resolve('blog/tag/seo', { page: '2' })).toMatchObject({ status: 404 });
    api.resolve.mockReturnValue(throwError(() => new ApiError(404, {})));
    expect(await resolve()).toMatchObject({ status: 404 });
    expect(response.status).toBe(404);
  });

  it('answers 503 with no-store and Retry-After on API failure', async () => {
    api.resolve.mockReturnValue(throwError(() => new ApiError(502, {})));
    expect(await resolve()).toMatchObject({ status: 503, data: null, seo: { indexable: true } });
    expect(response.status).toBe(503);
    expect(new Headers(response.headers).get('Cache-Control')).toBe('no-store');
    expect(new Headers(response.headers).get('Retry-After')).toBe('5');
  });

  it('accepts a former address redirect to the localized home page', async () => {
    expect(siteRedirectTarget('/en')).toBe('/en');
    api.resolve.mockReturnValue(of({ ...listing, redirectTo: '/en' }));
    const redirected = await resolve('old-home');
    expect('redirectTo' in redirected).toBe(true);
    expect(response.status).toBe(301);
  });

  it.each([
    '//evil.example',
    'https://evil.example',
    '/en/../x',
    '/en/x?next=1',
    '/en/x\\evil',
    '/xx/x',
    '/en/%2f/x',
  ])('rejects unsafe redirect targets: %s', async target => {
    expect(siteRedirectTarget(target)).toBeNull();
    api.resolve.mockReturnValue(of({ ...listing, redirectTo: target }));
    expect(await resolve()).toMatchObject({ status: 404 });
  });

  it('keeps HTTP 301 when the router resolves the current slug after a historical slug', async () => {
    @Component({ template: '' })
    class Blank {}
    TestBed.inject(Router).resetConfig([
      {
        path: ':lang',
        children: [
          { matcher: matchManagedPage, component: Blank, resolve: { page: resolveManagedPage } },
        ],
      },
    ]);
    api.resolve.mockImplementation((_locale: string, path: string) =>
      of(path.endsWith('/old') ? { ...listing, redirectTo: tag.href } : listing),
    );
    await RouterTestingHarness.create('/en/blog/tag/old');
    expect(TestBed.inject(Router).url).toBe(tag.href);
    expect(response.status).toBe(301);
  });

  it('publishes post-only BlogPosting data and each public topic name', async () => {
    api.resolve.mockReturnValue(
      of({
        ...listing,
        tag: null,
        content: {
          kind: 'post',
          title: 'A guide',
          excerpt: 'A useful guide',
          publishedAt: '2026-11-01T10:00:00Z',
          seo: { title: '', description: '', noindex: false, nofollow: false },
          tags: [tag],
        },
      }),
    );
    expect(await resolve('blog/guide')).toMatchObject({
      seo: {
        article: { tags: ['SEO'] },
        jsonLd: {
          '@type': 'BlogPosting',
          headline: 'A guide',
          description: 'A useful guide',
          datePublished: '2026-11-01T10:00:00Z',
          inLanguage: 'en',
          keywords: ['SEO'],
        },
      },
    });
  });
});
