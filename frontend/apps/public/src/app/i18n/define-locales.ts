import { defineLocales } from '@basic/i18n';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';

// Applies the build-out's languages (libs/project/site.ts) before anything reads the language lists. Imported first by
// every entry point; running it twice is harmless. The import is a bare side effect, so this file is listed under
// `sideEffects` in frontend/package.json: without that the production bundle drops the import and the site keeps all
// seven languages (issue 1093, guard: tools/ssr-locales.test.mjs).
defineLocales({ locales: SITE_LOCALES, defaultLocale: SITE_DEFAULT_LOCALE });
