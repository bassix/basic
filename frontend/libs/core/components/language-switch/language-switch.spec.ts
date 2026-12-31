import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { LANGUAGE_COOKIE, DEFAULT_LOCALE, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';

import { orderedLocales } from './language-links';
import { LanguageSwitch } from './language-switch';

describe('LanguageSwitch', () => {
  it.each(['http:', 'https:'])(
    'writes language attributes for %s through the control',
    protocol => {
      const doc = new Proxy(document, {
        get(target, property): unknown {
          if (property === 'location') return new URL(`${protocol}//localhost/`);
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value): boolean {
          return Reflect.set(target, property, value, target);
        },
      });
      TestBed.overrideProvider(DOCUMENT, { useValue: doc });
      const write = jest.spyOn(document, 'cookie', 'set').mockImplementation(() => undefined);
      try {
        const root = render('en');
        find<HTMLAnchorElement>(root, 'a[lang="de"]').click();
        expect(write).toHaveBeenCalledWith(
          `bx_lang=de; Path=/; Max-Age=31536000; SameSite=Lax${protocol === 'https:' ? '; Secure' : ''}`,
        );
      } finally {
        write.mockRestore();
      }
    },
  );

  it('offers exactly the configured subset without English', () => {
    const locales = [...SUPPORTED_LOCALES];
    const defaultLocale = DEFAULT_LOCALE;
    try {
      defineLocales({ locales: ['de', 'fr'], defaultLocale: 'de' });
      const root = render('de');
      expect([...root.querySelectorAll('a')].map(link => link.getAttribute('hreflang'))).toEqual([
        'de',
        'fr',
      ]);
    } finally {
      defineLocales({ locales, defaultLocale });
    }
  });

  it('lists the languages in the order of the site, a chosen order first (issue 3053)', () => {
    const locales = [...SUPPORTED_LOCALES];
    const defaultLocale = DEFAULT_LOCALE;
    try {
      defineLocales({ locales: ['de', 'pl', 'en'], defaultLocale: 'de' });
      expect(orderedLocales([])).toEqual(['de', 'pl', 'en']);
      expect(orderedLocales(['en'])).toEqual(['en', 'de', 'pl']);
      expect(orderedLocales(['pl', 'fr', 'de'])).toEqual(['pl', 'de', 'en']);
      const root = render('en');
      expect([...root.querySelectorAll('a')].map(link => link.getAttribute('hreflang'))).toEqual([
        'de',
        'pl',
        'en',
      ]);
    } finally {
      defineLocales({ locales, defaultLocale });
    }
  });

  it('renders no language control for a German-only site', () => {
    const locales = [...SUPPORTED_LOCALES];
    const defaultLocale = DEFAULT_LOCALE;
    try {
      defineLocales({ locales: ['de'], defaultLocale: 'de' });
      const root = render('de');
      expect(root.querySelector('nav, button, a')).toBeNull();
    } finally {
      defineLocales({ locales, defaultLocale });
    }
  });

  function render(active: string): HTMLElement {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':lang', children: [] }]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', active);
    fixture.detectChanges();

    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => {
    document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`;
  });

  it('renders the inline bar variant with the codes, the same links and aria-current', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':lang', children: [] }]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', 'de');
    fixture.componentRef.setInput('inline', true);
    fixture.detectChanges();

    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a'));

    expect(links.map(link => link.querySelector('[aria-hidden]')?.textContent)).toEqual([
      'EN',
      'DE',
      'PL',
      'FR',
      'ES',
      'NL',
      'IT',
    ]);
    expect(links.map(link => link.getAttribute('href'))).toContain('/fr');
    expect(links.find(link => link.getAttribute('aria-current') === 'true')?.lang).toBe('de');
  });

  it('renders one link per language and marks the active one', () => {
    const links = Array.from(render('pl').querySelectorAll('a'));

    expect(links.map(link => link.getAttribute('href'))).toEqual([
      '/en',
      '/de',
      '/pl',
      '/fr',
      '/es',
      '/nl',
      '/it',
    ]);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'true',
      null,
      null,
      null,
      null,
    ]);
    expect(links.map(link => link.textContent.trim())).toEqual([
      'English',
      'Deutsch',
      'Polski',
      'Français',
      'Español',
      'Nederlands',
      'Italiano',
    ]);
  });

  it('keeps the links in one row only when nowrap is set (the header bar)', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':lang', children: [] }]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', 'en');
    fixture.detectChanges();

    const list = (fixture.nativeElement as HTMLElement).querySelector('ul');

    expect(list?.classList.contains('nowrap')).toBe(false);

    fixture.componentRef.setInput('nowrap', true);
    fixture.detectChanges();

    expect(list?.classList.contains('nowrap')).toBe(true);
    expect(list?.classList.contains('plain')).toBe(false);

    fixture.componentRef.setInput('plain', true);
    fixture.detectChanges();

    // the page footer: plain text links (#249)
    expect(list?.classList.contains('plain')).toBe(true);
  });

  it('takes the accessible name of the landmark from the label when one is given', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':lang', children: [] }]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', 'en');
    fixture.componentRef.setInput('label', 'Footer language');
    fixture.detectChanges();

    expect(find(fixture.nativeElement as HTMLElement, 'nav').getAttribute('aria-label')).toBe(
      'Footer language',
    );
  });

  it('remembers a manual choice in the language cookie', () => {
    const link = render('en').querySelector<HTMLAnchorElement>('a[lang="nl"]');

    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=nl`);
  });

  it('replaces a remembered German choice with Italian', () => {
    const root = render('pl');

    find<HTMLAnchorElement>(root, 'a[lang="de"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=de`);

    find<HTMLAnchorElement>(root, 'a[lang="it"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );

    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=it`);
  });
});

describe('LanguageSwitch keeps the page', () => {
  async function renderAt(url: string, active = 'en'): Promise<string[]> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':lang',
            children: [
              { path: 'styleguide', children: [] },
              { path: 'legal/privacy', children: [] },
              { path: 'privacy', children: [] },
              { path: 'nota-prawna', children: [] },
              { path: 'note-legali', children: [] },
              { path: 'informativa-privacy', children: [] },
              { path: 'termini-e-condizioni', children: [] },
              { path: 'impressum', children: [] },
              { path: '**', children: [] },
            ],
          },
          { path: '**', children: [] },
        ]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', active);
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
    fixture.detectChanges();

    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).map(
      link => link.getAttribute('href') ?? '',
    );
  }

  afterEach(() => {
    document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`;
  });

  it('links /en/styleguide to /de/styleguide and the other languages, not to the start page', async () => {
    expect(await renderAt('/en/styleguide')).toEqual([
      '/en/styleguide',
      '/de/styleguide',
      '/pl/styleguide',
      '/fr/styleguide',
      '/es/styleguide',
      '/nl/styleguide',
      '/it/styleguide',
    ]);
  });

  it('keeps the legal pages with their slug in each language: /en/privacy, /pl/nota-prawna, /de/impressum', async () => {
    expect(await renderAt('/en/privacy')).toEqual([
      '/en/privacy',
      '/de/datenschutz',
      '/pl/polityka-prywatnosci',
      '/fr/confidentialite',
      '/es/privacidad',
      '/nl/privacyverklaring',
      '/it/informativa-privacy',
    ]);
    TestBed.resetTestingModule();
    expect((await renderAt('/pl/nota-prawna', 'pl'))[3]).toBe('/fr/mentions-legales');
    TestBed.resetTestingModule();
    expect(await renderAt('/de/impressum#section-2', 'de')).toEqual([
      '/en/legal-notice#section-2',
      '/de/impressum#section-2',
      '/pl/nota-prawna#section-2',
      '/fr/mentions-legales#section-2',
      '/es/aviso-legal#section-2',
      '/nl/juridische-informatie#section-2',
      '/it/note-legali#section-2',
    ]);
  });

  it('keeps a deeper sub-path', async () => {
    expect((await renderAt('/pl/legal/privacy', 'pl'))[1]).toBe('/de/legal/privacy');
  });

  it('keeps the query string and the fragment', async () => {
    const hrefs = await renderAt('/en/styleguide?page=2&sort=name#navigation');

    expect(hrefs[1]).toBe('/de/styleguide?page=2&sort=name#navigation');
    expect(hrefs[5]).toBe('/nl/styleguide?page=2&sort=name#navigation');
  });

  it('links the start page of a language to the start page of the others', async () => {
    expect(await renderAt('/en')).toEqual(['/en', '/de', '/pl', '/fr', '/es', '/nl', '/it']);
  });

  it('falls back to the root of each language on a page that does not exist, also with a query string', async () => {
    expect(await renderAt('/en/no-such-page?x=1#top')).toEqual([
      '/en',
      '/de',
      '/pl',
      '/fr',
      '/es',
      '/nl',
      '/it',
    ]);
  });

  it('falls back to the root of each language on a path without a language prefix', async () => {
    const hrefs = await renderAt('/no-such-page');

    expect(hrefs[1]).toBe('/de');
    expect(hrefs[6]).toBe('/it');
  });

  it('still remembers the choice in the cookie when the link keeps the sub-path', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':lang', children: [{ path: 'styleguide', children: [] }] }]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);

    fixture.componentRef.setInput('active', 'en');
    await TestBed.inject(Router).navigateByUrl('/en/styleguide');
    await fixture.whenStable();
    fixture.detectChanges();
    find<HTMLAnchorElement>(fixture.nativeElement as HTMLElement, 'a[lang="de"]').click();

    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=de`);
  });

  it('follows later navigation', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':lang',
            children: [
              { path: 'styleguide', children: [] },
              { path: 'about', children: [] },
            ],
          },
        ]),
        provideTransloco({ config: { availableLangs: ['en'] } }),
      ],
    });
    const fixture = TestBed.createComponent(LanguageSwitch);
    const router = TestBed.inject(Router);
    const german = (): string | null =>
      find(fixture.nativeElement as HTMLElement, 'a[lang="de"]').getAttribute('href');

    fixture.componentRef.setInput('active', 'en');
    await router.navigateByUrl('/en/styleguide');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(german()).toBe('/de/styleguide');

    await router.navigateByUrl('/en/about#team');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(german()).toBe('/de/about#team');
  });
});
