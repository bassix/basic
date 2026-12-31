// Stands in for libs/project/site.ts in the build of tools/ssr-locales.test.mjs: a build-out that narrows its languages
// to de, en, fr, it, nl with German as the default. Everything else is the project's own site configuration.
import { type Locale } from '@basic/i18n';

export * from '../../libs/project/site';

export const SITE_LOCALES: readonly Locale[] = ['de', 'en', 'fr', 'it', 'nl'];

export const SITE_DEFAULT_LOCALE: Locale = 'de';
