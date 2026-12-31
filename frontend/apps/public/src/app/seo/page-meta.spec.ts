import { DOCUMENT } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, type Routes, provideRouter } from '@angular/router';
import { SiteApi } from '@basic/api';
import { KNOWN_LOCALES, type Locale, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { NotFoundPage, SITE_NAME } from '@basic/templates';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import coreTexts from '../../../../../libs/core/i18n/en/core.json';

import { providePageMeta } from './page-meta';

@Component({ template: '' })
class Blank {}

const TITLES: Record<Locale, string> = {
  en: 'Welcome',
  de: 'Willkommen',
  pl: 'Witamy',
  fr: 'Bienvenue',
  es: 'Bienvenido',
  nl: 'Welkom',
  it: 'Benvenuto',
};

const routes: Routes = [
  {
    path: ':lang',
    children: [
      {
        path: '',
        component: Blank,
        data: { seo: { titleKey: 'title', descriptionKey: 'description' } },
      },
      {
        path: 'private',
        component: Blank,
        data: { seo: { titleKey: 'title', descriptionKey: 'description', indexable: false } },
      },
      {
        path: 'branded',
        component: Blank,
        data: {
          seo: {
            titleKey: 'projectSeo.title',
            descriptionKey: 'projectSeo.description',
            siteNameSuffix: true,
          },
        },
      },
      {
        path: 'small-archive',
        component: Blank,
        data: {
          seo: {
            titleKey: 'title',
            origin: 'https://public.invalid',
            indexable: false,
            canonicalPath: null,
            alternates: [],
          },
        },
      },
      { path: 'plain', component: Blank, data: { seo: { titleKey: 'title' } } },
      { path: 'impressum', component: Blank, data: { seo: { titleKey: 'title' } } },
      { path: 'broken', component: Blank, data: { seo: { titleKey: 'missing.key' } } },
      { path: 'bare', component: Blank },
      { path: '**', component: Blank, data: { seo: { titleKey: 'title', indexable: false } } },
    ],
  },
  { path: '**', component: Blank, data: { seo: { titleKey: 'title', indexable: false } } },
];

const head = (): HTMLHeadElement => document.head;
const link = (selector: string): HTMLLinkElement[] =>
  Array.from(head().querySelectorAll<HTMLLinkElement>(`link${selector}`));
const meta = (name: string): string | null =>
  head().querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;
const og = (property: string): string | null =>
  head().querySelector(`meta[property="${property}"]`)?.getAttribute('content') ?? null;

async function navigate(url: string, lang: Locale | null = null): Promise<void> {
  const transloco = TestBed.inject(TranslocoService);
  const match = /^\/(en|de|pl|fr|es|nl|it)(\/|$)/.exec(url);
  const locale = lang ?? (match?.[1] as Locale | undefined) ?? 'en';

  transloco.setActiveLang(locale);
  await TestBed.inject(Router).navigateByUrl(url);
}

describe('PageMeta', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        providePageMeta(),
        { provide: SiteApi, useValue: { get: () => of({ defaultShareImage: null }) } },
        { provide: SITE_NAME, useValue: 'Example & Studio' },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        }),
      ],
    });
    const transloco = TestBed.inject(TranslocoService);

    for (const locale of SUPPORTED_LOCALES) {
      transloco.setTranslation(
        { title: TITLES[locale], description: `Description ${locale}` },
        locale,
      );
    }
  });

  afterEach(() => {
    head()
      .querySelectorAll('link[data-bx-seo], meta[name="robots"], meta[name="description"]')
      .forEach(node => node.remove());
    document.title = '';
  });

  it('sets title and description from the route data in the active language', async () => {
    await navigate('/de');

    expect(document.title).toBe('Willkommen');
    expect(meta('description')).toBe('Description de');
    expect(meta('robots')).toBeNull();
  });

  it('replaces route metadata when a late 404 renders, then restores it when the fallback leaves', async () => {
    const texts = TestBed.inject(TranslocoService);
    texts.setTranslation(coreTexts, 'en', { merge: true });
    texts.setTranslation(
      { error: { notFound: { title: 'Page not found', description: 'Independent 404 metadata' } } },
      'en',
      { merge: true },
    );
    await navigate('/en');
    expect(link('[rel="canonical"]')).toHaveLength(1);

    const fallback = TestBed.createComponent(NotFoundPage);
    fallback.detectChanges();
    TestBed.tick();

    expect(document.title).toBe('Page not found');
    expect(meta('description')).toBe('Independent 404 metadata');
    expect(head().querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(meta('robots')).toBe('noindex');
    expect(link('[rel="canonical"], link[rel="alternate"]')).toHaveLength(0);

    fallback.destroy();
    TestBed.tick();

    expect(document.title).toBe(TITLES.en);
    expect(meta('description')).toBe('Description en');
    expect(meta('robots')).toBeNull();
    expect(link('[rel="canonical"]')).toHaveLength(1);
  });

  it('uses independent project metadata with the configured site suffix and a query-free canonical', async () => {
    TestBed.inject(TranslocoService).setTranslation(
      {
        projectSeo: {
          title: 'Contact our team',
          description: 'A project-specific contact description.',
        },
      },
      'de',
      { merge: true },
    );

    await navigate('/de/branded?enquiry=untrusted-topic#form');

    expect(document.title).toBe('Contact our team · Example & Studio');
    expect(meta('description')).toBe('A project-specific contact description.');
    expect(link('[rel="canonical"]')[0]?.href).toBe(`${document.location.origin}/de/branded`);
  });

  it.each([
    ['A factory without light · Example & Studio', 'A factory without light · Example & Studio'],
    ['Example & Studio', 'Example & Studio'],
    ['Example & Studio at work', 'Example & Studio at work · Example & Studio'],
    ['MyExample & Studio', 'MyExample & Studio · Example & Studio'],
    // A decomposed accent (letter plus combining mark) is part of the word too.
    ['Cafe\u0301Example & Studio', 'Cafe\u0301Example & Studio · Example & Studio'],
  ])('names the site once: %s', async (title, expected) => {
    TestBed.inject(TranslocoService).setTranslation(
      { projectSeo: { title, description: 'Text' } },
      'de',
      {
        merge: true,
      },
    );

    await navigate('/de/branded');

    expect(document.title).toBe(expected);
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      expected,
    );
  });

  it.each(SUPPORTED_LOCALES)(
    'writes the canonical of /%s/plain and seven hreflang alternates with x-default',
    async locale => {
      await navigate(`/${locale}/plain`);

      const origin = document.location.origin;

      expect(link('[rel="canonical"]').map(node => node.href)).toEqual([
        `${origin}/${locale}/plain`,
      ]);
      expect(
        link('[rel="alternate"]').map(node => [node.getAttribute('hreflang'), node.href]),
      ).toEqual([
        ...SUPPORTED_LOCALES.map(code => [code, `${origin}/${code}/plain`]),
        ['x-default', `${origin}/en/plain`],
      ]);
    },
  );

  it('names a legal page by its slug in each language: canonical and alternates of /de/impressum', async () => {
    await navigate('/de/impressum#section-2');

    const origin = document.location.origin;

    expect(link('[rel="canonical"]').map(node => node.href)).toEqual([`${origin}/de/impressum`]);
    expect(
      link('[rel="alternate"]').map(node => [node.getAttribute('hreflang'), node.href]),
    ).toEqual([
      ['en', `${origin}/en/legal-notice`],
      ['de', `${origin}/de/impressum`],
      ['pl', `${origin}/pl/nota-prawna`],
      ['fr', `${origin}/fr/mentions-legales`],
      ['es', `${origin}/es/aviso-legal`],
      ['nl', `${origin}/nl/juridische-informatie`],
      ['it', `${origin}/it/note-legali`],
      ['x-default', `${origin}/en/legal-notice`],
    ]);
  });

  it('uses the language root for the start page and drops query and fragment', async () => {
    await navigate('/pl?utm=1#top');

    expect(link('[rel="canonical"]')[0]?.href).toBe(`${document.location.origin}/pl`);
    expect(link('[hreflang="x-default"]')[0]?.href).toBe(`${document.location.origin}/en`);
  });

  it('removes the description when the route has none', async () => {
    await navigate('/en');
    await navigate('/en/plain');

    expect(meta('description')).toBeNull();
    expect(document.title).toBe('Welcome');
  });

  it('replaces the links on a client navigation without duplicates', async () => {
    await navigate('/en');
    await navigate('/de/plain');
    await navigate('/fr');

    expect(link('[rel="canonical"]')).toHaveLength(1);
    expect(link('[rel="canonical"]')[0]?.href).toBe(`${document.location.origin}/fr`);
    expect(link('[rel="alternate"]')).toHaveLength(8);
    expect(link('[data-bx-seo]')).toHaveLength(9);
    expect(document.title).toBe('Bienvenue');
  });

  it('leaves links that it did not write alone', async () => {
    const foreign = document.createElement('link');

    foreign.setAttribute('rel', 'alternate');
    foreign.setAttribute('href', 'https://feed.example/rss');
    head().appendChild(foreign);

    await navigate('/en');
    await navigate('/de');

    expect(foreign.isConnected).toBe(true);
    foreign.remove();
  });

  it('marks a not indexable page noindex without canonical and hreflang', async () => {
    await navigate('/en');
    await navigate('/en/private');

    expect(meta('robots')).toBe('noindex');
    expect(meta('description')).toBe('Description en');
    expect(link('[data-bx-seo]')).toHaveLength(0);
  });

  it('shares every page with SEO data under its canonical address', async () => {
    await navigate('/de/impressum');

    expect(og('og:type')).toBe('website');
    expect(og('og:title')).toBe('Willkommen');
    expect(og('og:url')).toBe(`${document.location.origin}/de/impressum`);
    expect(meta('twitter:card')).toBe('summary');
  });

  it('drops the shared description of the previous page when the next page has none', async () => {
    await navigate('/en');
    expect(og('og:description')).toBe('Description en');

    await navigate('/en/plain');

    expect(og('og:description')).toBeNull();
    expect(head().querySelectorAll('meta[property="og:title"]')).toHaveLength(1);
  });

  it('writes no social tag twice and no stale one after the next page', async () => {
    await navigate('/en');
    await navigate('/en/impressum');
    expect(head().querySelectorAll('meta[property="og:url"]')).toHaveLength(1);
    expect(head().querySelectorAll('meta[name="twitter:card"]')).toHaveLength(1);

    await navigate('/en/private');
    expect(og('og:url')).toBeNull();
    expect(og('og:title')).toBe('Welcome');
    expect(head().querySelectorAll('meta[name="twitter:card"]')).toHaveLength(1);

    await navigate('/en/bare');
    expect(og('og:title')).toBeNull();
    expect(meta('twitter:card')).toBeNull();
  });

  it('keeps a small archive noindex without canonical, hreflang or og:url', async () => {
    await navigate('/de/small-archive');
    expect(meta('robots')).toBe('noindex');
    expect(link('[rel="canonical"], [rel="alternate"]')).toEqual([]);
    expect(head().querySelector('meta[property="og:url"]')).toBeNull();
  });

  it('takes noindex away again on the next indexable page', async () => {
    await navigate('/en/private');
    await navigate('/en');

    expect(meta('robots')).toBeNull();
    expect(link('[rel="canonical"]')).toHaveLength(1);
  });

  it('answers an unknown page below a language with title and noindex but no canonical', async () => {
    await navigate('/nl/does-not-exist');

    expect(document.title).toBe('Welkom');
    expect(meta('robots')).toBe('noindex');
    expect(link('[rel="canonical"], [rel="alternate"]')).toHaveLength(0);
  });

  it('answers a path without language prefix with noindex and no canonical', async () => {
    await navigate('/not-a-language/x', 'en');

    expect(meta('robots')).toBe('noindex');
    expect(link('[data-bx-seo]')).toHaveLength(0);
  });

  it('keeps the title when its key is missing and clears the robots tag without route data', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await navigate('/en/private');
    document.title = 'Before';
    await navigate('/en/broken');

    expect(document.title).toBe('Before');
    expect(meta('robots')).toBeNull();

    await navigate('/en/private');
    await navigate('/en/bare');

    expect(meta('robots')).toBeNull();
    expect(meta('description')).toBeNull();
    expect(link('[data-bx-seo]')).toHaveLength(0);
  });
});

describe('PageMeta without an http origin', () => {
  it('writes no relative canonical when the document has no http origin', async () => {
    // a document whose location is not an http(s) origin, as in a sandboxed or about:blank context
    const withoutOrigin = new Proxy(document, {
      get: (target, property) => {
        if (property === 'location') {
          return { origin: 'null' };
        }

        const value: unknown = Reflect.get(target, property);

        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: DOCUMENT, useValue: withoutOrigin },
        provideRouter(routes),
        providePageMeta(),
        { provide: SiteApi, useValue: { get: () => of({ defaultShareImage: null }) } },
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation({ title: 'Welcome' }, 'en');
    await TestBed.inject(Router).navigateByUrl('/en/plain');

    expect(document.title).toBe('Welcome');
    expect(document.head.querySelectorAll('link[data-bx-seo]')).toHaveLength(0);
  });
});

describe('PageMeta behind a TLS proxy', () => {
  it('writes https URLs with the public port of the document origin', async () => {
    // on the server the document location is the request URL, built from X-Forwarded-Proto/-Host/-Port
    const behindProxy = new Proxy(document, {
      get: (target, property) => {
        if (property === 'location') {
          return { origin: 'https://example.test:8443' };
        }

        const value: unknown = Reflect.get(target, property);

        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: DOCUMENT, useValue: behindProxy },
        provideRouter(routes),
        providePageMeta(),
        { provide: SiteApi, useValue: { get: () => of({ defaultShareImage: null }) } },
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation({ title: 'Welcome' }, 'en');
    await TestBed.inject(Router).navigateByUrl('/fr/plain');

    const links = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[data-bx-seo]'));

    expect(links.map(link => link.getAttribute('href'))).toEqual([
      'https://example.test:8443/fr/plain',
      'https://example.test:8443/en/plain',
      'https://example.test:8443/de/plain',
      'https://example.test:8443/pl/plain',
      'https://example.test:8443/fr/plain',
      'https://example.test:8443/es/plain',
      'https://example.test:8443/nl/plain',
      'https://example.test:8443/it/plain',
      'https://example.test:8443/en/plain',
    ]);
    links.forEach(link => link.remove());
  });
});

describe('PageMeta of a build-out with de, en, fr, it, nl and default de', () => {
  beforeEach(() => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        providePageMeta(),
        { provide: SiteApi, useValue: { get: () => of({ defaultShareImage: null }) } },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'de' },
        }),
      ],
    });
    const transloco = TestBed.inject(TranslocoService);

    for (const locale of SUPPORTED_LOCALES) {
      transloco.setTranslation({ title: TITLES[locale] }, locale);
    }
  });

  afterEach(() => {
    defineLocales({ locales: KNOWN_LOCALES, defaultLocale: 'en' });
    head()
      .querySelectorAll('link[data-bx-seo], meta[name="robots"], meta[name="description"]')
      .forEach(node => node.remove());
  });

  it('writes hreflang for the five languages only and x-default to the default language', async () => {
    await navigate('/fr/plain');

    const origin = document.location.origin;

    expect(
      link('[rel="alternate"]').map(node => [node.getAttribute('hreflang'), node.href]),
    ).toEqual([
      ['de', `${origin}/de/plain`],
      ['en', `${origin}/en/plain`],
      ['fr', `${origin}/fr/plain`],
      ['it', `${origin}/it/plain`],
      ['nl', `${origin}/nl/plain`],
      ['x-default', `${origin}/de/plain`],
    ]);
  });

  it('writes no canonical or alternates under a disabled language prefix', async () => {
    await navigate('/pl/plain');

    expect(link('[rel="canonical"]')).toEqual([]);
    expect(link('[rel="alternate"]')).toEqual([]);
  });

  it('keeps German hreflang and x-default on a site without any language choice', async () => {
    defineLocales({ locales: ['de'], defaultLocale: 'de' });
    await navigate('/de/plain');

    const url = `${document.location.origin}/de/plain`;
    expect(link('[rel="canonical"]').map(node => node.href)).toEqual([url]);
    expect(
      link('[rel="alternate"]').map(node => [node.getAttribute('hreflang'), node.href]),
    ).toEqual([
      ['de', url],
      ['x-default', url],
    ]);
  });
});
