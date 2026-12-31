import { type ThemeId } from '@basic/components';
import { type Locale } from '@basic/i18n';
import { type HeaderOptions, type ShellLink } from '@basic/templates';

/** The name of the site: wordmark in the header and copyright line of the footer. A build-out sets its own. */
export const SITE_NAME = 'basic';

/**
 * The start page of the plain starter explains the project. `bin/starter-init.sh` sets this to `false` in a
 * build-out, which keeps its own start page (content model v3) or its managed home page (v4).
 */
export const STARTER_PRESENTATION = true;

/**
 * The colour theme of a visitor without a valid `bx_theme` cookie (R-21-64). A build-out constant today; later it comes
 * from the site settings (`Settings.theme.default`, set in the admin or the setup wizard, R-93-07).
 */
export const SITE_DEFAULT_THEME: ThemeId = 'basic';

/**
 * The options of the public header (R-93-26), set once for every page: navigation beside the logo or in the middle, or
 * no navigation (the focused header); the account entry shown or hidden; the logo of the brand set.
 */
export const SITE_HEADER: HeaderOptions = {
  align: 'start',
  navigation: true,
  account: true,
  logo: 'full',
};

/** Entries of the main navigation in the header: home, blog and contact. Labels are keys of the `core` texts. */
export const NAV_ITEMS: readonly ShellLink[] = [
  { labelKey: 'shell.home', path: '' },
  { labelKey: 'blog.title', path: 'blog' },
  { labelKey: 'shell.contact', path: 'contact' },
];

/**
 * The languages the public site and the content editors offer (a subset of the seven shipped languages) and the one
 * `/`, unknown prefixes and `x-default` lead to. A build-out narrows them here, for example
 * `['de', 'en', 'fr', 'it', 'nl']` with `'de'`; the default language must be one of them. Pages, texts and addresses
 * are then required for exactly these languages. The apps apply the values at start-up (`define-locales.ts`).
 */
export const SITE_LOCALES: readonly Locale[] = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

export const SITE_DEFAULT_LOCALE: Locale = 'en';
