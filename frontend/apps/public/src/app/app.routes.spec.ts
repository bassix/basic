import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiError, ManagedPagesApi, SessionApi, SiteApi, type SitePublic } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { pageSegments, SUPPORTED_LOCALES, TOPICS, topicUrl } from '@basic/i18n';
import { NotFoundPage } from '@basic/templates';
import { TranslocoService } from '@jsverse/transloco';
import { PROJECT_PAGE_SLUGS } from '@project/pages';
import { STARTER_PRESENTATION } from '@project/site';
import { of, throwError } from 'rxjs';

import { provideCoreTexts } from '../../../../libs/core/testing/texts';

import { routes } from './app.routes';
import { serverRoutes } from './app.routes.server';
import { providePageMeta } from './seo/page-meta';

describe('public 404 metadata and style guide access', () => {
  const response: ResponseInit = {};

  beforeEach(() => {
    delete response.status;
    delete response.headers;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        providePageMeta(),
        provideCoreTexts(),
        { provide: RESPONSE_INIT, useValue: response },
        { provide: SiteApi, useValue: { get: () => of({}) } },
        {
          provide: ManagedPagesApi,
          useValue: { resolve: jest.fn(() => throwError(() => new ApiError(404, {}))) },
        },
        {
          provide: SessionApi,
          useValue: { me: () => throwError(() => new ApiError(401)) },
        },
      ],
    });
  });

  afterEach(() => {
    document.head
      .querySelectorAll('link[data-bx-seo], meta[name="robots"], meta[name="description"]')
      .forEach(node => node.remove());
    document.title = '';
  });

  it.each(
    SUPPORTED_LOCALES.flatMap(locale =>
      [
        'styleguide',
        'styleguide/basics',
        'not-a-page!',
        'not-a-page',
        pageSegments('terms', locale).join('/'),
      ].map(path => ({
        locale,
        path,
      })),
    ),
  )('translates 404 metadata for /$locale/$path', async ({ locale, path }) => {
    const router = TestBed.inject(Router);
    const resolve = jest.mocked(TestBed.inject(ManagedPagesApi).resolve);

    await router.navigateByUrl(`/${locale}/${path}`);
    let leaf = router.routerState.snapshot.root;

    while (leaf.firstChild) {
      leaf = leaf.firstChild;
    }

    if (path === 'not-a-page') {
      expect(leaf.data['page']).toMatchObject({ status: 404, data: null });
      expect(resolve).toHaveBeenCalledWith(locale, path, 1);
    } else {
      expect(leaf.routeConfig?.component).toBeUndefined();
      expect(leaf.component).toBe(NotFoundPage);
      expect(leaf.routeConfig?.path).toBe('**');
      expect(resolve).not.toHaveBeenCalled();
    }
    if (path === 'not-a-page!') {
      // The SSR catch-all supplies this status; no guard or managed resolver runs for this path.
      expect(serverRoutes.find(route => route.path === ':lang/**')).toMatchObject({ status: 404 });
    } else {
      expect(response.status).toBe(404);
    }
    expect(document.title).toBe(
      TestBed.inject(TranslocoService).translate<string>('error.notFound.title'),
    );
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      TestBed.inject(TranslocoService).translate<string>('error.notFound.description'),
    );
    expect(document.head.querySelectorAll('link[data-bx-seo]')).toHaveLength(0);
  });

  it('sends bare prefixes, other children and foreign topic paths to managed content', async () => {
    const managed = jest.mocked(TestBed.inject(ManagedPagesApi).resolve);
    const router = TestBed.inject(Router);
    // matchManagedPage excludes any path whose first segment belongs to a page in code.
    const projectRoots = new Set(
      Object.values(PROJECT_PAGE_SLUGS)
        .flatMap(slugs => Object.values(slugs))
        .map(path => path.split('/')[0]),
    );
    const owned = (url: string) => projectRoots.has(url.split('/')[2]);
    for (const locale of SUPPORTED_LOCALES) {
      const prefix = topicUrl('modules', locale).split('/').slice(0, 3).join('/');
      const foreign = locale === 'en' ? 'ueber/module' : 'about/modules';
      for (const url of [
        prefix,
        prefix + '/unknown',
        topicUrl('modules', locale) + '/more',
        `/${locale}/${foreign}`,
        `/${locale}/unclaimed-topic/page`,
      ]) {
        if (owned(url) && url === prefix) continue;
        const path = url.split('/').slice(2).join('/');
        await router.navigateByUrl(url);
        if (owned(url)) {
          expect(managed).not.toHaveBeenCalledWith(locale, path, 1);
        } else {
          expect(managed).toHaveBeenLastCalledWith(locale, path, 1);
          expect(response.status).toBe(404);
          expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
        }
      }
    }
  });

  if (STARTER_PRESENTATION) {
    it('loads published content at /en/about while starter topics are enabled', async () => {
      const managed = jest.mocked(TestBed.inject(ManagedPagesApi).resolve);
      managed.mockReturnValueOnce(
        of({
          id: 'about',
          kind: 'page',
          name: 'About',
          locale: 'en',
          path: 'about',
          href: '/en/about',
          alternates: [],
          breadcrumbs: [],
          content: null,
          children: [],
          items: [],
          listing: 'blog',
          total: 0,
          page: 1,
          pages: 1,
        } as const),
      );
      await TestBed.inject(Router).navigateByUrl('/en/about');
      expect(managed).toHaveBeenCalledWith('en', 'about', 1);
      expect(response.status).toBe(200);
      expect(document.title).toContain('About');
    });

    it.each(['v3', 'v4'])('publishes metadata for exact topic addresses on %s', async model => {
      const router = TestBed.inject(Router);
      jest.spyOn(TestBed.inject(SiteApi), 'get').mockReturnValue(
        of({
          contentModel: model,
          home: { starter: true, paths: {} },
        } as SitePublic),
      );
      for (const locale of SUPPORTED_LOCALES) {
        for (const id of TOPICS) {
          const path = topicUrl(id, locale);
          await router.navigateByUrl(path + '?query=1#fragment');
          expect(document.documentElement.lang).toBe(locale);
          const leaf = router.routerState.snapshot.root.firstChild?.firstChild;
          const page = leaf?.data['page'] as { seo: { title: string; description: string } };
          expect(document.title).toContain(page.seo.title);
          expect(
            document.head.querySelector('meta[name="description"]')?.getAttribute('content'),
          ).toBe(page.seo.description);
          expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
            document.location.origin + path,
          );
          expect(document.head.querySelectorAll('link[hreflang]')).toHaveLength(
            SUPPORTED_LOCALES.length + 1,
          );
          expect(
            document.head.querySelector('link[hreflang="x-default"]')?.getAttribute('href'),
          ).toBe(document.location.origin + topicUrl(id, 'en'));
        }
      }
      expect(TestBed.inject(ManagedPagesApi).resolve).not.toHaveBeenCalled();
    });
  }

  it.each(['styleguide', 'styleguide/basics'])(
    'allows an admin to reach %s with one permission check',
    async path => {
      const me = jest.spyOn(TestBed.inject(SessionApi), 'me').mockReturnValue(of(FAKE_ADMIN));
      const router = TestBed.inject(Router);

      await router.navigateByUrl(`/fr/${path}`);
      let leaf = router.routerState.snapshot.root;

      while (leaf.firstChild) {
        leaf = leaf.firstChild;
      }

      expect(leaf.component).not.toBeNull();
      expect(leaf.component).not.toBe(NotFoundPage);
      expect(leaf.data['seo']).toMatchObject({ indexable: false });
      expect(response.status).toBeUndefined();
      expect(me).toHaveBeenCalledTimes(1);
    },
  );
});
