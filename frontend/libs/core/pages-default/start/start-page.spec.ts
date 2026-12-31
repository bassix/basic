import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PublicModuleState, type SitePublic } from '@basic/api';
import { PAGE_FRAME_OPTIONS, type PageFrameOptions } from '@basic/components';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { type Locale } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import { StartPage } from './start-page';

const TEXTS = {
  home: {
    title: 'Welcome',
    hero: {
      hello: 'Hello,',
      subline: 'A line',
      another: 'Show another name',
    },
    statements: {
      code: { title: 'Pages are code', text: 'Code text' },
      languages: { title: 'Seven languages, one click', text: 'Languages text' },
      colors: { title: 'Your colors, everywhere', text: 'Colors text' },
    },
    tiles: {
      label: 'Coming next',
      news: { title: 'Blog', text: 'Blog text', link: 'Read the blog' },
      contact: { title: 'Contact', text: 'Contact text', link: 'Go to the contact form' },
      admin: { title: 'Admin', text: 'Admin text', link: 'Go to sign-in' },
    },
  },
};

/** The part of the settings this page reads: the Blog listing of a fresh installation, unless a test names another. */
const FRESH: Pick<SitePublic, 'blog'> = {
  blog: { view: 'grid', paths: { en: '/en/blog', de: '/de/blog' } },
};

describe('StartPage', () => {
  async function render(
    locale: Locale = 'en',
    frame: PageFrameOptions = {},
    contactActive?: boolean,
    site: Pick<SitePublic, 'blog'> | null = FRESH,
  ): Promise<HTMLElement> {
    if (contactActive !== undefined) {
      TestBed.configureTestingModule({
        providers: [
          {
            provide: PublicModuleState,
            useValue: {
              publicActive: (module: string) => of(module === 'contact' && contactActive),
            },
          },
        ],
      });
    }
    TestBed.configureTestingModule({
      providers: [
        { provide: PAGE_FRAME_OPTIONS, useValue: frame },
        {
          provide: NewsletterApi,
          useValue: { publicLists: () => of({ available: false, lists: [] }) },
        },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({ config: { availableLangs: ['en', 'de'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation(TEXTS, locale);
    TestBed.inject(TranslocoService).setActiveLang(locale);
    const fixture = TestBed.createComponent(StartPage);

    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/greeting').flush({ name: 'Ada' });
    // one request for the settings, shared with every other reader of the page
    const settings = http.expectOne('/api/site');
    if (site === null) settings.flush(null, { status: 503, statusText: 'Unavailable' });
    else settings.flush(site);
    await fixture.whenStable();
    http.verify();

    return fixture.nativeElement as HTMLElement;
  }

  it('uses the same optional page closing band on the shipped start page', async () => {
    const root = await render(
      'en',
      {
        closing: {
          titleKey: 'home.title',
          action: { labelKey: 'home.tiles.contact.link', path: 'contact' },
        },
      },
      true,
    );
    expect(root.querySelector('.closing h2')?.textContent).toBe('Welcome');
    expect(root.lastElementChild?.tagName).toBe('BX-CONTACT-CTA');
    TestBed.resetTestingModule();
    const excluded = await render('en', { closing: { titleKey: 'home.title', on: [] } }, true);
    expect(excluded.querySelector('.closing')).toBeNull();
  });

  it('has exactly one level 1 heading, the greeting of the welcome section', async () => {
    const root = await render();
    const headings = root.querySelectorAll('h1, [role=heading][aria-level="1"]');

    expect(headings).toHaveLength(1);
    expect(headings[0]?.tagName).toBe('H1');
    expect(headings[0]?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Hello, Ada');
    expect(root.querySelector('bx-greeting-welcome h1')).toBe(headings[0]);
  });

  it('opens with the brand banner as the demo hero, the welcome section follows below it', async () => {
    const root = await render();
    const banner = root.querySelector('bx-brand-banner');
    const welcome = root.querySelector('bx-greeting-welcome');
    const first = root.querySelector('bx-content-section');
    const img = banner?.querySelector('img');

    expect(root.firstElementChild).toBe(banner);
    expect(banner?.nextElementSibling).toBe(welcome);
    expect(welcome?.nextElementSibling).toBe(first);
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.hasAttribute('loading')).toBe(false);
    expect(root.querySelector('.bx-hero-areas, .bx-hero-area')).toBeNull();
  });

  it('stacks three statements with a level 2 heading and the text side alternating', async () => {
    const root = await render();
    const statements = Array.from(root.querySelectorAll('bx-content-section'));

    expect(statements.map(s => s.getAttribute('data-text-side'))).toEqual([
      'left',
      'right',
      'left',
    ]);
    expect(
      statements.map(s => s.querySelector('[role=heading][aria-level="2"]')?.textContent?.trim()),
    ).toEqual(['Pages are code', 'Seven languages, one click', 'Your colors, everywhere']);
    expect(statements.map(s => s.querySelector('.text p')?.textContent?.trim())).toEqual([
      'Code text',
      'Languages text',
      'Colors text',
    ]);
    expect(
      statements.map(s =>
        s.querySelector('.media bx-statement-art svg')?.getAttribute('aria-hidden'),
      ),
    ).toEqual(['true', 'true', 'true']);
  });

  it('keeps every statement headline within twelve words', async () => {
    const root = await render();

    for (const heading of Array.from(root.querySelectorAll('bx-content-section .heading'))) {
      expect(heading.textContent.trim().split(/\s+/).length).toBeLessThanOrEqual(12);
    }
  });

  it('shows the Blog, Contact and Admin tiles as plain text under a named section', async () => {
    const root = await render();
    const section = root.querySelector('section[aria-label="Coming next"]');
    const tiles = Array.from(section?.querySelectorAll('bx-tile') ?? []);

    expect(tiles.map(t => t.querySelector('.heading')?.textContent?.trim())).toEqual([
      'Blog',
      'Contact',
      'Admin',
    ]);
    expect(tiles.map(t => t.querySelector('.heading')?.getAttribute('aria-level'))).toEqual([
      '2',
      '2',
      '2',
    ]);
    expect(tiles.map(t => t.querySelector('.text')?.textContent?.trim())).toEqual([
      'Blog text',
      'Contact text',
      'Admin text',
    ]);
    expect(section?.querySelectorAll('button')).toHaveLength(0);
    expect(root.textContent).not.toContain('Open admin');
  });

  it.each<Locale>(['en', 'de'])(
    '%s links blog, contact and admin to their localized entry points',
    async locale => {
      const root = await render(locale);

      expect(root.querySelectorAll('.statement-text a')).toHaveLength(0);
      expect(Array.from(root.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(
        [
          `/${locale}/blog`,
          locale === 'de' ? '/de/kontakt' : '/en/contact',
          `/admin/login?lang=${locale}`,
        ],
      );
      expect(
        Array.from(root.querySelectorAll('bx-tile a')).map(link => link.textContent?.trim()),
      ).toEqual(['Read the blog', 'Go to the contact form', 'Go to sign-in']);
    },
  );

  it('takes the address of the Blog listing from the settings, wherever it is', async () => {
    const root = await render('de', {}, undefined, {
      blog: { view: 'grid', paths: { de: '/de/wissen', en: '/en/insights' } },
    });

    expect(root.querySelector('bx-tile a')?.getAttribute('href')).toBe('/de/wissen');
    expect(root.querySelector('.tiles')?.classList.contains('pair')).toBe(false);
  });

  it.each<[string, Pick<SitePublic, 'blog'> | null]>([
    [
      'the Blog has no listing in this language',
      { blog: { view: 'grid', paths: { en: '/en/insights' } } },
    ],
    ['Blog is off', { blog: { view: 'grid', paths: {} } }],
    ['the server does not know the address yet', { blog: { view: 'grid' } }],
    ['the settings cannot be read', null],
  ])('shows no Blog tile and no empty column when %s', async (_state, site) => {
    const root = await render('de', {}, undefined, site);

    expect(
      Array.from(root.querySelectorAll('bx-tile a')).map(link => link.getAttribute('href')),
    ).toEqual(['/de/kontakt', '/admin/login?lang=de']);
    expect(root.querySelector('.tiles')?.classList.contains('pair')).toBe(true);
    expect(root.querySelector('a[href$="/blog"]')).toBeNull();
  });

  it('keeps the heading levels in order: one h1, then level 2 only', async () => {
    const root = await render();
    const levels = Array.from(root.querySelectorAll('h1, h2, h3, [role=heading]')).map(h =>
      h.tagName === 'H1' ? 1 : Number(h.getAttribute('aria-level')),
    );

    expect(levels).toEqual([1, 2, 2, 2, 2, 2, 2]);
  });
});
