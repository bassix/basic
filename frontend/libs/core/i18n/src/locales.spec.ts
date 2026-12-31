import {
  DEFAULT_LOCALE,
  KNOWN_LOCALES,
  LANGUAGE_COOKIE,
  LANGUAGE_NAMES,
  SUPPORTED_LOCALES,
  defineLocales,
  editorLanguage,
  editorLanguageQuery,
  isKnownLocale,
  isLocale,
  languageCookie,
  parseAcceptLanguage,
  readLanguageCookie,
  resolveLocale,
} from './locales';

describe('supported locales', () => {
  it('lists the seven languages with English as default', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']);
    expect(DEFAULT_LOCALE).toBe('en');
    expect(LANGUAGE_NAMES.it).toBe('Italiano');
  });

  it('accepts only the seven languages', () => {
    expect(isLocale('pl')).toBe(true);
    expect(isLocale('it')).toBe(true);
    expect(isLocale('sv')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});

describe('the language an editor opens in (issue 3053)', () => {
  it('is the one the address names, else the first tab', () => {
    expect(editorLanguage(['de', 'en'])).toBe(0);
    expect(editorLanguage(['de', 'en'], 'en')).toBe(1);
    expect(editorLanguage(['de', 'en'], 'it')).toBe(0);
    expect(editorLanguage()).toBe(0);
  });

  it('goes into the address of a new record only when another one would open there', () => {
    expect(editorLanguageQuery('de', ['de', 'en'])).toEqual({});
    expect(editorLanguageQuery('en', ['de', 'en'])).toEqual({ contentLocale: 'en' });
    expect(editorLanguageQuery('de', ['de', 'en'], 'en')).toEqual({ contentLocale: 'de' });
  });
});

describe('parseAcceptLanguage', () => {
  it('returns the language of a plain header', () => {
    expect(parseAcceptLanguage('de')).toBe('de');
  });

  it('ignores the region subtag', () => {
    expect(parseAcceptLanguage('de-AT,de;q=0.9')).toBe('de');
    expect(parseAcceptLanguage('pl-PL')).toBe('pl');
  });

  it('honours quality values over the order', () => {
    expect(parseAcceptLanguage('fr;q=0.4, nl;q=0.8, en;q=0.2')).toBe('nl');
  });

  it('skips unsupported languages and q=0', () => {
    expect(parseAcceptLanguage('sv, ja;q=0.9, es;q=0.5')).toBe('es');
    expect(parseAcceptLanguage('de;q=0, fr;q=0.1')).toBe('fr');
  });

  it('is case-insensitive', () => {
    expect(parseAcceptLanguage('ES-mx')).toBe('es');
  });

  it('returns null for nothing usable', () => {
    expect(parseAcceptLanguage(undefined)).toBeNull();
    expect(parseAcceptLanguage('')).toBeNull();
    expect(parseAcceptLanguage('*')).toBeNull();
    expect(parseAcceptLanguage('sv, ja')).toBeNull();
    expect(parseAcceptLanguage('it-IT')).toBe('it');
    expect(parseAcceptLanguage('de;q=abc')).toBeNull();
  });
});

describe('language cookie', () => {
  it('reads the remembered language from a Cookie header', () => {
    expect(readLanguageCookie(`a=1; ${LANGUAGE_COOKIE}=pl; b=2`)).toBe('pl');
    expect(readLanguageCookie(`${LANGUAGE_COOKIE}=it`)).toBe('it');
  });

  it('ignores unknown values and other cookies', () => {
    expect(readLanguageCookie(`${LANGUAGE_COOKIE}=xx`)).toBeNull();
    expect(readLanguageCookie('other_bx_lang=de')).toBeNull();
    expect(readLanguageCookie(undefined)).toBeNull();
  });

  it('builds a cookie that lasts a year and is sent on same-site navigation', () => {
    expect(languageCookie('fr', false)).toBe('bx_lang=fr; Path=/; Max-Age=31536000; SameSite=Lax');
  });
});

describe('resolveLocale', () => {
  it('prefers the remembered manual choice over Accept-Language', () => {
    expect(resolveLocale({ cookie: 'bx_lang=nl', acceptLanguage: 'de' })).toBe('nl');
  });

  it('uses Accept-Language without a cookie', () => {
    expect(resolveLocale({ acceptLanguage: 'pl,en;q=0.5' })).toBe('pl');
    expect(resolveLocale({ acceptLanguage: 'it-IT,it;q=0.9' })).toBe('it');
  });

  it('falls back to English', () => {
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale({ acceptLanguage: 'ja' })).toBe('en');
    expect(resolveLocale({ cookie: 'bx_lang=xx' })).toBe('en');
  });
});

describe('defineLocales', () => {
  afterEach(() => {
    defineLocales({ locales: KNOWN_LOCALES, defaultLocale: 'en' });
  });

  it('narrows the site to de, en, fr, it, nl in this order, with default de', () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });

    expect(SUPPORTED_LOCALES).toEqual(['de', 'en', 'fr', 'it', 'nl']);
    expect(DEFAULT_LOCALE).toBe('de');
    expect(isLocale('fr')).toBe(true);
    expect(isLocale('pl')).toBe(false);
    expect(isLocale('es')).toBe(false);
    // the admin interface still knows all seven
    expect(isKnownLocale('pl')).toBe(true);
  });

  it('matches the browser language only among the offered languages', () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });

    expect(parseAcceptLanguage('pl-PL,pl;q=0.9,fr;q=0.5')).toBe('fr');
    expect(parseAcceptLanguage('pl,es')).toBeNull();
    expect(resolveLocale({ acceptLanguage: 'pl,es' })).toBe('de');
    expect(resolveLocale({})).toBe('de');
    expect(readLanguageCookie('bx_lang=pl')).toBeNull();
    expect(readLanguageCookie('bx_lang=nl')).toBe('nl');
  });

  it('refuses an empty set, an unknown language and a default outside the set', () => {
    expect(() => defineLocales({ locales: [], defaultLocale: 'en' })).toThrow();
    expect(() => defineLocales({ locales: ['de', 'sv' as 'de'], defaultLocale: 'de' })).toThrow();
    expect(() => defineLocales({ locales: ['de', 'en'], defaultLocale: 'fr' })).toThrow();
    expect(SUPPORTED_LOCALES).toHaveLength(7);
  });
});

it('secures the language cookie on HTTPS', () => {
  expect(languageCookie('fr', true)).toBe(
    'bx_lang=fr; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
  );
});
