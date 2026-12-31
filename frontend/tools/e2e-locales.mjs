import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { siteLocales } from './site-locales.mjs';

// The languages an E2E run uses (issue 2156). They come from the place the applications take theirs from,
// the literal `SITE_LOCALES` of libs/project/site.ts (a build-out narrows it there), so a run needs no
// variable of its own and cannot disagree with the installation. The module e2e/helpers/site-languages.ts
// applies it to the frontend it sits in: a journey that needs one language uses FIRST_LOCALE; a journey
// that is a language matrix loops over ENABLED_LOCALES. Never write `/en` or a list of languages into an
// inherited journey.

/** The seven languages of the starter: what a tree without libs/project/site.ts (a test fixture) offers. */
export const STARTER_LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

/**
 * Returns the enabled languages in site.ts order, their first entry, and the default language.
 * Throws when site.ts has no languages or its default is missing from those languages.
 */
export function enabledLocales(root) {
  let source;
  try {
    source = readFileSync(join(root, 'libs/project/site.ts'), 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return { locales: [...STARTER_LOCALES], first: STARTER_LOCALES[0], defaultLocale: 'en' };
  }
  const { locales, defaultLocale } = siteLocales(source);
  return { locales, first: locales[0], defaultLocale };
}
