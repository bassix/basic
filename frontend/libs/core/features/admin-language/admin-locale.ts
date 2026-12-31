import { DEFAULT_LOCALE, type Locale, isKnownLocale, parseAcceptLanguage } from '@basic/i18n';

/**
 * Browser storage key of the admin language: the website's language its links handed over last, or a choice in the
 * admin's language menu (R-32-03). The admin app has no language in its path, so it remembers it here.
 */
export const ADMIN_LOCALE_KEY = 'bx_admin_lang';

/**
 * The admin language: a remembered manual choice wins, otherwise the first of the browser languages (the list the
 * browser sends as `Accept-Language`) that is one of the seven, otherwise English.
 */
export function resolveAdminLocale(
  stored: string | null | undefined,
  browserLanguages: readonly string[],
): Locale {
  return isKnownLocale(stored)
    ? stored
    : (parseAcceptLanguage(browserLanguages.join(',')) ?? DEFAULT_LOCALE);
}

/**
 * The language an address asks for (R-32-16): `?lang=`, the way every link of the website into the admin (sign-in,
 * administration, own profile) hands over the website's language. Null without the parameter and for a value that is
 * not one of the seven, which then falls back to the remembered choice or the browser languages.
 */
export function requestedAdminLocale(address: { readonly search: string }): Locale | null {
  const requested = new URLSearchParams(address.search).get('lang');

  return isKnownLocale(requested) ? requested : null;
}
