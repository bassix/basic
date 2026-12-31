import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MediaApi, type MediaRef, SiteApi } from '@basic/api';
import { KNOWN_LOCALES, type Locale, defineLocales } from '@basic/i18n';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { of, Subject } from 'rxjs';

import { LanguageLinks } from '../../../../../libs/core/components/language-switch/language-links';

import { type SeoRouteData, providePageMeta, serializeJsonLd } from './page-meta';

@Component({ template: '' })
class Blank {}

describe('resolved blog metadata and language links', () => {
  let seo: SeoRouteData;
  let defaultShareImage: string | null;
  const byKey = jest.fn();
  const reference = (digit = '1', alt = 'A public photo'): MediaRef => ({
    key: 'og-default',
    alt,
    variants: [
      {
        url:
          '/media/00000000-0000-4000-8000-00000000000' +
          digit +
          '/v2-' +
          'b'.repeat(64) +
          '/a-public-photo-1600.webp',
        width: 1600,
        height: 900,
        mime: 'image/webp',
      },
    ],
  });
  const named = reference().variants[0]?.url ?? '';
  let selectedTag: { alternates: readonly { locale: Locale; path: string }[] } | null;
  const og = (property: string): string | null =>
    document.head.querySelector(`meta[property="${property}"]`)?.getAttribute('content') ?? null;

  beforeEach(() => {
    selectedTag = null;
    defaultShareImage = null;
    byKey.mockReset().mockReturnValue(of(reference()));
    seo = {
      titleKey: 'blog.title',
      title: 'Search title',
      description: 'Search description',
      canonicalPath: '/en/blog/a-guide',
      alternates: [
        { locale: 'en', path: '/en/blog/a-guide' },
        { locale: 'de', path: '/de/blog/anleitung' },
      ],
      article: {
        publishedAt: '2026-11-06T12:00:00Z',
        section: 'Guides',
        tags: ['SEO', '</script>'],
      },
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: '</script><script>alert(1)</script>',
        inLanguage: 'en',
      },
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':lang/blog/:slug',
            component: Blank,
            resolve: { page: () => ({ seo, data: { tag: selectedTag } }) },
          },
          { path: 'plain', component: Blank },
        ]),
        providePageMeta(),
        { provide: SiteApi, useValue: { get: () => of({ defaultShareImage }) } },
        { provide: MediaApi, useValue: { byKey } },
        provideTransloco({ config: { defaultLang: 'en', availableLangs: ['en'] } }),
      ],
    });
  });

  afterEach(() => {
    document.head
      .querySelectorAll(
        '[data-bx-seo], [data-bx-article], meta[name="description"], meta[name="robots"]',
      )
      .forEach(node => node.remove());
    document.title = '';
  });

  it('keeps the route breadcrumb on the canonical WebPage in the written tag', async () => {
    const breadcrumb = {
      '@type': 'BreadcrumbList',
      itemListElement: [{ position: 1, name: 'Guides' }],
    };
    seo = {
      ...seo,
      jsonLd: { ...seo.jsonLd, mainEntityOfPage: { '@type': 'WebPage', breadcrumb } },
    };
    await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');
    const script = document.head.querySelector('script[data-bx-article]');
    expect(JSON.parse(script?.textContent ?? '{}')).toMatchObject({
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': 'http://localhost/en/blog/a-guide',
        breadcrumb,
      },
    });
  });

  it('uses the public default dimensions and translated alt, while an owned image takes precedence', async () => {
    defaultShareImage = 'og-default';
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/default');
    expect(og('og:image')).toBe('http://localhost' + reference().variants[0]?.url);
    expect(og('og:image:width')).toBe('1600');
    expect(og('og:image:height')).toBe('900');
    expect(og('og:image:alt')).toBe('A public photo');
    expect(document.head.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe(
      'summary_large_image',
    );

    seo = { ...seo, image: reference('2', 'The page photo') };
    byKey.mockClear();
    await router.navigateByUrl('/en/blog/own');
    expect(og('og:image')).toBe('http://localhost' + reference('2').variants[0]?.url);
    expect(og('og:image:alt')).toBe('The page photo');
    expect(byKey).not.toHaveBeenCalled();

    seo = { ...seo, image: { variants: [], alt: 'Unavailable own photo' } };
    await router.navigateByUrl('/en/blog/unusable');
    expect(og('og:image')).toBeNull();
    expect(og('og:image:alt')).toBeNull();
    expect(byKey).not.toHaveBeenCalled();
    expect(document.head.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe(
      'summary',
    );
  });

  it.each([
    [960, 900],
    [1600, 600],
  ])(
    'does not upscale a %s by %s owned rendition or substitute the default',
    async (width, height) => {
      defaultShareImage = 'og-default';
      const variant = reference().variants[0];
      if (!variant) throw new Error('Missing rendition fixture');
      seo = {
        ...seo,
        image: {
          alt: 'Small own photo',
          variants: [
            { ...variant, width, height, url: variant.url.replace('-1600.webp', `-${width}.webp`) },
          ],
        },
      };
      await TestBed.inject(Router).navigateByUrl('/en/blog/small');
      expect(og('og:image')).toBeNull();
      expect(byKey).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['with its public name', '/a-public-photo-1600.webp'],
    ['with a name that ends in a number', '/team-2024-1600.webp'],
    ['without a name, as before the upgrade', '/1600.webp'],
  ])('shares a released rendition %s', async (_form, ending) => {
    const variant = reference().variants[0];
    if (!variant) throw new Error('Missing rendition fixture');
    const url = variant.url.replace('/a-public-photo-1600.webp', ending);
    seo = { ...seo, image: { alt: 'Public alt', variants: [{ ...variant, url }] } };
    await TestBed.inject(Router).navigateByUrl('/en/blog/named');
    expect(og('og:image')).toBe('http://localhost' + url);
  });

  it.each([
    '/api/admin/media/private/preview/1600.webp',
    '/media/original.webp',
    'https://foreign.invalid/photo.webp',
    reference().variants[0]?.url + '?token=PRIVATE-CANARY',
    reference().variants[0]?.url + '#PRIVATE-CANARY',
    // A name is lower case letters, digits and hyphens; nothing else reaches the meta tags.
    named.replace('/a-public-photo-', '/PRIVATE-CANARY-'),
    named.replace('/a-public-photo-', '/a/../photo-'),
    named.replace('/a-public-photo-', '/a%2Fphoto-'),
    named.replace('/a-public-photo-', '/' + 'x'.repeat(81) + '-'),
    // The number in front of the ending must be the width of the rendition.
    named.replace('-1600.webp', '-960.webp'),
    named.replace('-1600.webp', '-1600.png'),
  ])('refuses an unsafe rendition address: %s', async url => {
    const variant = reference().variants[0];
    if (!variant) throw new Error('Missing rendition fixture');
    seo = { ...seo, image: { alt: 'Public alt', variants: [{ ...variant, url }] } };
    await TestBed.inject(Router).navigateByUrl('/en/blog/unsafe');
    expect(og('og:image')).toBeNull();
    expect(document.head.innerHTML).not.toContain('PRIVATE-CANARY');
  });

  it('cancels stale image reads on navigation and a language change, then clears image tags on private routes', async () => {
    defaultShareImage = 'og-default';
    const stale = new Subject<MediaRef>();
    byKey.mockReturnValue(stale);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/first');
    byKey.mockReturnValue(of(reference('2', 'Ein öffentliches Foto')));
    TestBed.inject(TranslocoService).setActiveLang('de');
    stale.next(reference('1', 'Stale private filename'));
    expect(og('og:image:alt')).toBe('Ein öffentliches Foto');
    expect(byKey).toHaveBeenLastCalledWith('og-default', 'de');
    seo = { ...seo, indexable: false };
    await router.navigateByUrl('/en/blog/private');
    expect(og('og:image')).toBeNull();
    expect(og('og:url')).toBeNull();
    await router.navigateByUrl('/plain');
    expect(og('og:image:width')).toBeNull();
    expect(document.head.querySelector('meta[name="twitter:card"]')).toBeNull();
    stale.complete();
  });

  it('writes listing paging and Atom discovery links and removes them on navigation', async () => {
    seo = {
      titleKey: 'blog.title',
      title: 'Journal',
      canonicalPath: '/en/blog?page=2',
      previousPath: '/en/blog',
      nextPath: '/en/blog?page=3',
      feedPath: '/api/feed?locale=en&listing=journal',
      alternates: [{ locale: 'de', path: '/de/journal' }],
    };
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/page?page=2');
    expect(document.head.querySelector('link[rel="prev"]')?.getAttribute('href')).toBe(
      'http://localhost/en/blog',
    );
    expect(document.head.querySelector('link[rel="next"]')?.getAttribute('href')).toBe(
      'http://localhost/en/blog?page=3',
    );
    expect(
      document.head.querySelector('link[type="application/atom+xml"]')?.getAttribute('href'),
    ).toBe('http://localhost/api/feed?locale=en&listing=journal');
    await router.navigateByUrl('/plain');
    expect(
      document.head.querySelector(
        'link[rel="prev"],link[rel="next"],link[type="application/atom+xml"]',
      ),
    ).toBeNull();
  });

  it('writes SEO, Open Graph, article metadata and safe BlogPosting JSON-LD, then removes them on navigation', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/a-guide');
    expect(document.title).toBe('Search title');
    expect(og('og:title')).toBe('Search title');
    expect(og('og:description')).toBe('Search description');
    expect(og('article:published_time')).toBe('2026-11-06T12:00:00Z');
    expect(og('article:section')).toBe('Guides');
    expect(
      Array.from(document.head.querySelectorAll('meta[property="article:tag"]')).map(tag =>
        tag.getAttribute('content'),
      ),
    ).toEqual(['SEO', '</script>']);
    const script = document.head.querySelector('script[type="application/ld+json"]');
    expect(script?.textContent).not.toContain('<');
    expect(JSON.parse(script?.textContent ?? '{}')).toMatchObject({
      '@type': 'BlogPosting',
      headline: '</script><script>alert(1)</script>',
      url: `${document.location.origin}/en/blog/a-guide`,
    });
    expect(
      Array.from(document.head.querySelectorAll('link[rel="alternate"]')).map(link =>
        link.getAttribute('hreflang'),
      ),
    ).toEqual(['en', 'de', 'x-default']);
    await router.navigateByUrl('/plain');
    expect(document.head.querySelector('[data-bx-article], link[data-bx-seo]')).toBeNull();
  });

  it('drops hreflang alternates of a disabled language, even when the API sent them', async () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });

    try {
      seo = {
        ...seo,
        alternates: [
          { locale: 'en', path: '/en/blog/a-guide' },
          { locale: 'pl', path: '/pl/blog/przewodnik' },
          { locale: 'de', path: '/de/blog/anleitung' },
        ],
      };
      await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');

      expect(
        Array.from(document.head.querySelectorAll('link[rel="alternate"]')).map(link =>
          link.getAttribute('hreflang'),
        ),
      ).toEqual(['en', 'de', 'x-default']);
    } finally {
      defineLocales({ locales: KNOWN_LOCALES, defaultLocale: 'en' });
    }
  });

  it('uses the configured blog origin for canonical, alternatives and og:url, including client navigation', async () => {
    seo = { ...seo, origin: 'https://published.example:8443' };
    await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://published.example:8443/en/blog/a-guide',
    );
    expect(og('og:url')).toBe('https://published.example:8443/en/blog/a-guide');
    expect(
      Array.from(document.head.querySelectorAll('link[rel="alternate"]')).map(a =>
        a.getAttribute('href'),
      ),
    ).toEqual([
      'https://published.example:8443/en/blog/a-guide',
      'https://published.example:8443/de/blog/anleitung',
      'https://published.example:8443/en/blog/a-guide',
    ]);
  });

  it('uses the configured origin on taxonomy pages without inventing article metadata', async () => {
    seo = {
      titleKey: 'blog.title',
      title: 'Child',
      canonicalPath: '/en/blog/category/parent/child',
      origin: 'https://published.example',
    };
    await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');
    expect(og('og:url')).toBe('https://published.example/en/blog/category/parent/child');
    expect(og('og:type')).toBe('website');
    expect(og('article:published_time')).toBeNull();
    expect(document.head.querySelector('script[data-bx-article]')).toBeNull();
  });

  it.each([
    null,
    'https://userinfo-canary@published.example',
    'javascript:alert(1)',
    'https://published.example/path',
  ])('refuses request-origin fallback for a missing or invalid blog origin: %s', async origin => {
    seo = { ...seo, origin };
    await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');
    expect(document.head.querySelector('link[rel="canonical"],link[rel="alternate"]')).toBeNull();
    expect(og('og:url')).toBeNull();
  });

  it('honors noindex and nofollow without publishing structured data or indexing links', async () => {
    seo = { ...seo, indexable: false, nofollow: true };
    await TestBed.inject(Router).navigateByUrl('/en/blog/a-guide');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex,nofollow',
    );
    expect(document.head.querySelector('script[data-bx-article], link[data-bx-seo]')).toBeNull();
  });

  it('keeps sparse topic language links separate from indexing links and uses website Open Graph', async () => {
    seo = {
      titleKey: 'blog.title',
      title: 'SEO – Blog',
      origin: 'https://site.example',
      description: 'Posts on SEO in Blog.',
      indexable: false,
      canonicalPath: null,
      alternates: [],
    };
    selectedTag = { alternates: [{ locale: 'de', path: '/de/wissen/tag/seo' }] };
    const links = TestBed.inject(LanguageLinks);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/a-guide');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[data-bx-seo]')).toBeNull();
    expect(og('og:type')).toBe('website');
    expect(og('og:title')).toBe('SEO – Blog');
    expect(og('og:url')).toBeNull();
    expect(router.serializeUrl(links.targets().de)).toBe('/de/wissen/tag/seo');
  });

  it('switches to translated slugs and falls back to the target language root when missing', async () => {
    const links = TestBed.inject(LanguageLinks);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/blog/a-guide');
    const target = (locale: Locale): string => router.serializeUrl(links.targets()[locale]);
    expect(target('de')).toBe('/de/blog/anleitung');
    expect(target('fr')).toBe('/fr');
  });

  it('serializes hostile strings without changing their JSON value', () => {
    const payload = {
      headline: '</script><img src=x onerror=alert(1)>',
      description: 'Quotes " and &',
    };
    const result = serializeJsonLd(payload);
    expect(result).not.toContain('<');
    expect(JSON.parse(result)).toEqual(payload);
  });
});
