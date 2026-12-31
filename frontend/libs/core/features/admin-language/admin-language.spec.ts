import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { LANGUAGE_COOKIE, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { type Translation, TranslocoService, provideTransloco } from '@jsverse/transloco';
import { Observable } from 'rxjs';

import { AdminLanguage } from './admin-language';
import { ADMIN_LOCALE_KEY } from './admin-locale';
import { AdminTranslationLoader } from './admin-translation-loader';

function setup(languages: readonly string[]): AdminLanguage {
  jest.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });

  return TestBed.inject(AdminLanguage);
}

/** Opens the address, as the browser does before the app starts. */
const visit = (address: string): void => history.replaceState(null, '', address);

const signInTitle = (locale: Locale): string =>
  (
    JSON.parse(readFileSync(join(__dirname, '..', '..', 'i18n', locale, 'core.json'), 'utf8')) as {
      auth: { login: { title: string } };
    }
  ).auth.login.title;

afterEach(() => {
  localStorage.clear();
  visit('/');
  jest.restoreAllMocks();
});

describe('AdminLanguage', () => {
  it.each([
    ['nl', 'Contactaanvraag openen'],
    ['pl', 'Otwórz zapytanie kontaktowe'],
  ] as const)('names the contact request in the %s outbox link', async (locale, label) => {
    await setup([locale]).choose(locale);
    expect(TestBed.inject(TranslocoService).translate('mail.sourceOpen')).toBe(label);
  });

  it.each(SUPPORTED_LOCALES)('uses the request list name across the admin in %s', async locale => {
    await setup([locale]).choose(locale);
    const texts = TestBed.inject(TranslocoService);
    const names: Record<Locale, string> = {
      de: 'Kontaktanfragen',
      en: 'Contact requests',
      es: 'Solicitudes de contacto',
      fr: 'Demandes de contact',
      it: 'Richieste di contatto',
      nl: 'Contactaanvragen',
      pl: 'Zapytania kontaktowe',
    };
    const name = names[locale];

    expect(texts.translate('admin.contact.caption', { status: 'test' })).toBe(
      `${name}${locale === 'fr' ? ' ' : ''}: test`,
    );
    expect(texts.translate('admin.nav.contact')).toBe(name);
    expect(texts.translate('admin.dashboard.kpi.contact.title')).toBe(name);
    expect(texts.translate('palette.enquiries')).toBe(name);
  });

  it('keeps the latest choice when the texts of an earlier one arrive late', async () => {
    const language = setup(['en']);
    const transloco = TestBed.inject(TranslocoService);
    const load = transloco.load.bind(transloco);
    const release: (() => void)[] = [];

    await language.init();
    jest.spyOn(transloco, 'load').mockImplementation((lang: string) =>
      lang === 'pl'
        ? new Observable<Translation>(subscriber => {
            release.push(() =>
              load(lang).subscribe({
                next: v => subscriber.next(v),
                complete: () => subscriber.complete(),
              }),
            );
          })
        : load(lang),
    );

    const first = language.choose('pl');
    const second = language.choose('en');

    await second;
    release.forEach(run => run());
    await first;

    expect(language.locale()).toBe('en');
    expect(transloco.getActiveLang()).toBe('en');
    expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe('en');
  });

  it('starts in Italian from a regional browser preference and loads Italian texts', async () => {
    const language = setup(['it-IT', 'en']);

    await language.init();

    expect(language.locale()).toBe('it');
    expect(document.documentElement.getAttribute('lang')).toBe('it');
    expect(TestBed.inject(TranslocoService).translate('auth.login.title')).toBe('Accedi');
  });

  it('starts in the browser language and renders the admin texts in it', async () => {
    const language = setup(['de-DE', 'en']);

    await language.init();

    expect(language.locale()).toBe('de');
    expect(document.documentElement.getAttribute('lang')).toBe('de');
    expect(TestBed.inject(TranslocoService).translate('admin.nav.contact')).toBe('Kontaktanfragen');
  });

  it('remembers a manual choice in browser storage, which wins at the next start', async () => {
    await setup(['de-DE']).choose('pl');

    expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe('pl');

    TestBed.resetTestingModule();
    const next = setup(['de-DE']);

    await next.init();
    expect(next.locale()).toBe('pl');
  });

  it.each(SUPPORTED_LOCALES)(
    'opens /admin/login?lang=%s in that language, over the stored and the browser language',
    async locale => {
      const other: Locale = locale === 'pl' ? 'fr' : 'pl';

      visit(`/admin/login?lang=${locale}`);
      localStorage.setItem(ADMIN_LOCALE_KEY, other);
      const language = setup([other]);

      await language.init();

      expect(language.locale()).toBe(locale);
      expect(document.documentElement.getAttribute('lang')).toBe(locale);
      expect(TestBed.inject(TranslocoService).translate('auth.login.title')).toBe(
        signInTitle(locale),
      );
      expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe(locale);
    },
  );

  it('remembers the language of the link for the next visit without the parameter', async () => {
    visit('/admin/login?lang=nl');
    await setup(['en']).init();

    TestBed.resetTestingModule();
    visit('/admin/login');
    const next = setup(['en']);

    await next.init();

    expect(next.locale()).toBe('nl');
  });

  it.each(['xx', '', '//evil.example'])('ignores the unsupported value "%s"', async value => {
    visit(`/admin/login?lang=${encodeURIComponent(value)}`);
    localStorage.setItem(ADMIN_LOCALE_KEY, 'pl');
    const language = setup(['de']);

    await language.init();

    expect(language.locale()).toBe('pl');
    expect(language.website()).toBe('/pl');
    expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe('pl');
  });

  it('takes the website language over on a page behind the sign-in and drops it from the address', async () => {
    visit('/admin/settings?tab=1&lang=de#top');
    const language = setup(['fr']);

    await language.init();

    expect(language.locale()).toBe('de');
    expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe('de');
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(
      '/admin/settings?tab=1#top',
    );
  });

  it('keeps the website language after login while the account did not fix one', async () => {
    visit('/admin/?lang=de');
    const language = setup(['en']);

    await language.init();
    await language.followAccount('fr', false);

    expect(language.locale()).toBe('de');
    expect(language.website()).toBe('/de');
  });

  it('lets a language fixed in the profile win over the website and keeps the stored choice', async () => {
    visit('/admin/login?lang=de');
    const language = setup(['en']);

    await language.init();
    await language.followAccount('fr', true);

    expect(language.locale()).toBe('fr');
    expect(localStorage.getItem(ADMIN_LOCALE_KEY)).toBe('de');
  });

  it('takes the account language when neither the website nor this browser gave one', async () => {
    const language = setup(['en']);

    await language.init();
    await language.followAccount('it', false);

    expect(language.locale()).toBe('it');
  });

  it('falls back to the remembered language for an unsupported one in the link', async () => {
    localStorage.setItem(ADMIN_LOCALE_KEY, 'nl');
    visit('/admin/?lang=sv');
    const language = setup(['de']);

    await language.init();

    expect(language.locale()).toBe('nl');
  });

  it('applies the language of the link when the browser refuses storage', async () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    visit('/admin/login?lang=es');
    const language = setup(['en']);

    await language.init();

    expect(language.locale()).toBe('es');
  });

  it('leads to the website in the language of the page', async () => {
    const language = setup(['de']);

    await language.init();
    expect(language.website()).toBe('/de');

    await language.choose('pl');
    expect(language.website()).toBe('/pl');
  });

  it('leaves the language cookie of the website alone', async () => {
    await setup(['en']).choose('fr');

    expect(document.cookie).not.toContain(LANGUAGE_COOKIE);
  });

  it('keeps working when the browser refuses storage', async () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const language = setup(['en']);

    await language.choose('es');

    expect(language.locale()).toBe('es');
  });
});
