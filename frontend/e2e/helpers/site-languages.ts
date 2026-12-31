import { join } from 'node:path';

import { isKnownLocale, type Locale } from '../../libs/core/i18n/src/locales';
import { enabledLocales } from '../../tools/e2e-locales.mjs';

// The languages of this run (issue 2156): the ones this installation enables in libs/project/site.ts, the place the
// applications take theirs from. Where a journey needs one language it opens `/${FIRST_LOCALE}...`; where it is a
// language matrix it loops over ENABLED_LOCALES. The starter (seven languages) behaves as it always did. A one-language
// run needs no variable: narrow SITE_LOCALES, as a build-out does. See tools/e2e-locales.mjs.
const enabled = enabledLocales(join(__dirname, '../..'));
if (!enabled.locales.every(isKnownLocale) || !isKnownLocale(enabled.first)) {
  throw new Error('Unknown configured site language.');
}
if (!isKnownLocale(enabled.defaultLocale)) throw new Error('Unknown configured default language.');

/** The installation's default, including in the Node test process before Angular starts. */
export const SITE_DEFAULT_LOCALE: Locale = enabled.defaultLocale;

/** The enabled languages, in the order of libs/project/site.ts. */
export const ENABLED_LOCALES: readonly Locale[] = enabled.locales;
/** The first enabled language: the language of a journey that needs one. */
export const FIRST_LOCALE: Locale = enabled.first;
