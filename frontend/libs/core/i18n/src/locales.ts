// Language model of the product: English (starter default), German, Polish, French, Spanish, Dutch, Italian
// (plan/10-foundation/12-frontend-init.md R-12-04). Pure functions without Angular and browser globals, so the SSR
// server (language redirect) and the application share one implementation.

/** Every language the product ships texts for: the language of the admin interface and the upper bound of a site. */
export const KNOWN_LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as const;

export type Locale = (typeof KNOWN_LOCALES)[number];

/**
 * The languages this site offers: routable, in the language switch, hreflang and the content editors. All seven by
 * default; a build-out narrows and orders it once at start-up with `defineLocales` (`SITE_LOCALES` in
 * `libs/project/site.ts`). The array is changed in place, so every importer sees the configured list.
 */
export const SUPPORTED_LOCALES: Locale[] = [...KNOWN_LOCALES];

/** The default language of the site: target of `/` and of unknown prefixes, `x-default`. Changed by `defineLocales`. */
export let DEFAULT_LOCALE: Locale = 'en';

export interface LocaleConfig {
  readonly locales: readonly Locale[];
  readonly defaultLocale: Locale;
}

/**
 * Sets the languages of the site and their order (language switch, tabs of the editors, hreflang), once at the start of
 * the app and of the SSR server. The set must be non-empty, known and contain the default language, otherwise the
 * start fails loudly instead of serving a broken site.
 */
export function defineLocales(config: LocaleConfig): void {
  const locales = [...new Set(config.locales)];

  if (
    locales.length === 0 ||
    !locales.every(isKnownLocale) ||
    !locales.includes(config.defaultLocale)
  ) {
    throw new Error('The site languages must be known languages and contain the default language.');
  }

  SUPPORTED_LOCALES.splice(0, SUPPORTED_LOCALES.length, ...locales);
  DEFAULT_LOCALE = config.defaultLocale;
}

/**
 * The place of the language an editor opens in, among its language tabs (issue 3053): the one its address names, else
 * the first of the site, in which its contents are written. The language of the administration is no reason for a tab:
 * it only says how somebody reads the buttons.
 */
export function editorLanguage(
  tabs: readonly Locale[] = SUPPORTED_LOCALES,
  named?: string | null,
): number {
  return Math.max(
    0,
    tabs.findIndex(locale => locale === named),
  );
}

/**
 * The parameters for the address of a record that an editor has just created: they name the open language when the
 * editor would open another one there, so a language chosen by hand stays.
 */
export function editorLanguageQuery(
  open: Locale,
  tabs?: readonly Locale[],
  named?: string | null,
): { contentLocale?: Locale } {
  const list = tabs ?? SUPPORTED_LOCALES;

  return list[editorLanguage(list, named)] === open ? {} : { contentLocale: open };
}

/** Name of the cookie that remembers a manual language choice. */
export const LANGUAGE_COOKIE = 'bx_lang';

/** One year; the choice is a visitor preference, not a secret. */
export const LANGUAGE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Language names in the language itself (shown in the switcher, independent of the active language). */
export const LANGUAGE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  de: 'Deutsch',
  pl: 'Polski',
  fr: 'Français',
  es: 'Español',
  nl: 'Nederlands',
  it: 'Italiano',
};

/** True for a language this site offers; a disabled language is not routable. */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** True for any of the seven shipped languages, offered by the site or not (admin interface, user preference). */
export function isKnownLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (KNOWN_LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the best supported language from an `Accept-Language` header: highest quality value first, region subtags are
 * ignored (`de-AT` matches `de`), `q=0` and unsupported languages are skipped. Returns null if nothing matches.
 */
export function parseAcceptLanguage(header: string | undefined | null): Locale | null {
  if (!header) {
    return null;
  }

  const candidates = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const qParam = params.map(p => p.trim()).find(p => p.toLowerCase().startsWith('q='));
      const quality = qParam === undefined ? 1 : Number.parseFloat(qParam.slice(2));

      return {
        index,
        quality: Number.isNaN(quality) ? 0 : quality,
        primary: tag.trim().toLowerCase().split('-')[0] ?? '',
      };
    })
    .filter(candidate => candidate.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  for (const candidate of candidates) {
    if (isLocale(candidate.primary)) {
      return candidate.primary;
    }
  }

  return null;
}

/** Reads the remembered language from a `Cookie` request header; null if absent or not one of the seven. */
export function readLanguageCookie(cookieHeader: string | undefined | null): Locale | null {
  if (!cookieHeader) {
    return null;
  }

  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');

    if (separator > 0 && pair.slice(0, separator).trim() === LANGUAGE_COOKIE) {
      const value = pair.slice(separator + 1).trim();

      return isLocale(value) ? value : null;
    }
  }

  return null;
}

/** `Set-Cookie` / `document.cookie` string of a manual language choice. */
export function languageCookie(locale: Locale, https: boolean): string {
  return `${LANGUAGE_COOKIE}=${locale}; Path=/; Max-Age=${LANGUAGE_COOKIE_MAX_AGE}; SameSite=Lax${https ? '; Secure' : ''}`;
}

/**
 * Language for a request without a language prefix: a remembered manual choice wins over the browser's
 * `Accept-Language`; without either the default language.
 */
export function resolveLocale(input: {
  cookie?: string | undefined;
  acceptLanguage?: string | undefined;
}): Locale {
  return (
    readLanguageCookie(input.cookie) ?? parseAcceptLanguage(input.acceptLanguage) ?? DEFAULT_LOCALE
  );
}
