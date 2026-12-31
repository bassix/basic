import { definePageSlugs, type PageSlugs } from '@basic/i18n';

/**
 * The localized addresses of the build-out's own pages (R-41-02, issue 423), one entry per page and its path below the
 * language prefix in each of the seven languages: lower-case ASCII, no umlauts, never a path of another page. The
 * starter's pages (legal notice, privacy, terms, contact and its thanks page) have theirs in `@basic/i18n`. Importing
 * this file registers the table, so `routes.ts` can build routes with `localizedRoutes('<page>', {...})` before the app
 * entry points run (issue 2604); links go through `localizeSegments`.
 * Example: `about: { en: 'about', de: 'ueber-uns', pl: 'o-nas', fr: 'a-propos', es: 'sobre-nosotros', nl: 'over-ons',
 * it: 'chi-siamo' }`.
 */
export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {};

definePageSlugs(PROJECT_PAGE_SLUGS);
