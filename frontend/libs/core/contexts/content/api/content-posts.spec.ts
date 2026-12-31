import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { type PublishedContentPage, type PublishedPostCard } from './content-pages';
import { ContentPostsApi } from './content-posts';
import { ManagedPagesApi, type ManagedPublicPage } from './managed-pages';

const post: PublishedPostCard = {
  id: 'article',
  type: 'post',
  locale: 'en',
  path: '/en/journal/article',
  title: 'Article',
  excerpt: 'Teaser',
  publishedAt: '2026-11-28T12:00:00Z',
  teaserMedia: null,
  tags: [{ id: 'tag', name: 'Testing', slug: 'testing' }],
  categories: [],
};
const listing: PublishedContentPage = {
  id: 'listing',
  type: 'listing',
  locale: 'en',
  path: 'journal',
  href: '/en/journal',
  title: 'Journal',
  excerpt: 'Introduction',
  publishedAt: null,
  teaserMedia: null,
  breadcrumbs: [],
  contents: [{ id: 'intro', zone: 'main', blocks: [{ id: 'a', type: 'text', fields: {} }] }],
  seo: {
    title: 'Journal SEO',
    description: 'Description',
    noindex: false,
    nofollow: false,
    canonicalPath: '/en/journal?page=2',
    previousPath: '/en/journal',
    nextPath: '/en/journal?page=3',
    alternates: [{ locale: 'de', path: '/de/journal' }],
  },
  children: [post],
  topics: [
    { id: 'category', kind: 'category', name: 'Guides', slug: 'guides', path: 'guides', count: 45 },
    { id: 'tag', kind: 'tag', name: 'Testing', slug: 'testing', path: 'testing', count: 23 },
  ],
  total: 45,
  page: 2,
  pages: 3,
};
let http: HttpTestingController;
beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  http = TestBed.inject(HttpTestingController);
});
afterEach(() => http.verify());

it.each(['', '/category/guides', '/tag/testing'])(
  'renders the v4 listing %s through the neutral reads with paging, terms and published alternates',
  archive => {
    let result: ManagedPublicPage | undefined;
    TestBed.inject(ManagedPagesApi)
      .resolve('en', 'journal' + archive, 2)
      .subscribe(page => {
        result = page;
      });
    http
      .expectOne(request => request.url === '/api/pages/en/journal' + archive)
      .flush({
        ...listing,
        breadcrumbs: [
          { name: 'Journal', path: '/en/journal' },
          ...(archive.includes('category')
            ? [{ name: 'Guides', path: '/en/journal' + archive }]
            : []),
        ],
        path: 'journal' + archive,
        href: '/en/journal' + archive,
        tag: archive ? { alternates: [{ locale: 'en', path: '/en/journal' + archive }] } : null,
      });
    http.expectNone(request =>
      ['/api/posts', '/api/categories', '/api/tags'].includes(request.url),
    );
    expect(result).toMatchObject({
      kind: 'listing',
      content: null,
      total: 45,
      page: 2,
      pages: 3,
      intro: [{ id: 'a' }],
      alternates: listing.seo.alternates,
      seo: {
        canonicalPath: '/en/journal?page=2',
        previousPath: '/en/journal',
        nextPath: '/en/journal?page=3',
      },
      items: [
        {
          pageId: 'article',
          path: '/en/journal/article',
          tags: [{ href: '/en/journal/tag/testing' }],
        },
      ],
      tags: [{ href: '/en/journal/tag/testing' }],
      feedPath: '/en/journal/feed.xml',
    });
    if (archive) {
      expect(result?.name).toBe('Journal');
      expect(result?.tag?.alternates).toEqual([{ locale: 'en', path: '/en/journal' + archive }]);
      expect(result?.seo?.alternates).toEqual(listing.seo.alternates);
    }
    expect(result?.tag?.id ?? null).toBe(
      archive.includes('category') ? 'category' : archive ? 'tag' : null,
    );
  },
);

it('preserves a former topic address for the existing browser redirect flow', () => {
  let result: ManagedPublicPage | undefined;
  TestBed.inject(ManagedPagesApi)
    .resolve('en', 'journal/tag/old-testing', 1)
    .subscribe(page => {
      result = page;
    });
  http
    .expectOne(request => request.url === '/api/pages/en/journal/tag/old-testing')
    .flush({
      ...listing,
      path: 'journal/tag/old-testing',
      href: '/en/journal/tag/old-testing',
      redirectTo: '/en/journal/tag/testing',
    });
  expect(result?.redirectTo).toBe('/en/journal/tag/testing');
});

it('passes the v3 response through without requesting v4 posts or taxonomy', () => {
  let result: unknown;
  const legacy = { kind: 'listing', items: [post], name: 'Legacy' };
  const original = JSON.stringify(legacy);
  TestBed.inject(ManagedPagesApi)
    .resolve('en', 'blog', 1)
    .subscribe(page => {
      result = page;
    });
  http.expectOne(request => request.url === '/api/pages/en/blog').flush(legacy);
  expect(JSON.stringify(result)).toBe(original);
  http.expectNone(request => ['/api/posts', '/api/tags', '/api/categories'].includes(request.url));
});

it.each(['', '/tag/tag-12', '/category/category'])(
  'keeps the same tags ordered by count, name and id on listing %s before the responsive cut',
  async archive => {
    const topics = [
      {
        id: 'category',
        kind: 'category' as const,
        name: 'Category',
        slug: 'category',
        path: 'category',
        count: 99,
      },
      ...Array.from({ length: 14 }, (_, index) => ({
        id: `tag-${index}`,
        kind: 'tag' as const,
        name: `Tag ${index}`,
        slug: `tag-${index}`,
        path: `tag-${index}`,
        count: index,
      })),
      { id: 'b', kind: 'tag' as const, name: 'Alpha', slug: 'alpha-b', path: 'alpha-b', count: 13 },
      { id: 'a', kind: 'tag' as const, name: 'Alpha', slug: 'alpha', path: 'alpha', count: 13 },
      {
        id: 'accent',
        kind: 'tag' as const,
        name: 'Éclair',
        slug: 'accent',
        path: 'accent',
        count: 14,
      },
      { id: 'zulu', kind: 'tag' as const, name: 'Zulu', slug: 'zulu', path: 'zulu', count: 14 },
    ];
    const page = await firstValueFrom(
      TestBed.inject(ContentPostsApi).listing({ ...listing, topics, href: listing.href + archive }),
    );
    expect(page.tags?.map(tag => tag.id)).toEqual([
      'zulu',
      'accent',
      'a',
      'b',
      ...Array.from({ length: 14 }, (_, index) => `tag-${13 - index}`),
    ]);
    expect(topics[0]?.kind).toBe('category');
    expect(page.tag?.id ?? null).toBe(
      archive.startsWith('/category/') ? 'category' : archive ? 'tag-12' : null,
    );
  },
);

it('keeps the language switch separate from the empty search-engine list of a small archive', async () => {
  const alternates = [
    { locale: 'de' as const, path: '/de/journal/tag/testing' },
    { locale: 'en' as const, path: '/en/journal/tag/testing' },
  ];
  const view = await firstValueFrom(
    TestBed.inject(ContentPostsApi).listing({
      ...listing,
      href: '/en/journal/tag/testing',
      tag: { alternates },
      seo: { ...listing.seo, noindex: true, canonicalPath: null, alternates: [] },
    }),
  );
  expect(view.tag?.alternates).toEqual(alternates);
  expect(view.seo).toMatchObject({ indexable: false, canonicalPath: null, alternates: [] });
});
