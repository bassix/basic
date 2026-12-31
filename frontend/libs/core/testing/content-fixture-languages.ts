import { type Locale } from '../i18n/src/locales';

/** Preserve the starter's three fixture slots, filling them only with enabled languages. */
export function contentFixtureLanguages(enabled: readonly Locale[]): readonly Locale[] {
  const first = enabled[0];
  if (first === undefined) return [];

  return [...new Set([first, ...(['en', 'de', 'fr', 'pl', 'es', 'nl', 'it'] as const)])]
    .filter(locale => enabled.includes(locale))
    .slice(0, 3);
}
