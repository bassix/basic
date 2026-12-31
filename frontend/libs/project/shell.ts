import { type provideTheme } from '@basic/components';
import { DEFAULT_FOOTER_OPTIONS, type FooterOptions } from '@basic/templates';

/**
 * The optional slots of the public footer (quick links, claim, bottom bar), set once for every page. The default is the
 * empty starter options, so the starter footer stays as it is; a build-out fills the slots it needs.
 */
export const SITE_FOOTER: FooterOptions = DEFAULT_FOOTER_OPTIONS;

/**
 * Light only: `{ scheme: 'light' }` pins the colour scheme (and drops the appearance and theme menus, see
 * docs/extension-points.md). The default is no pin: visitors choose light or dark as in the starter.
 */
export const SITE_THEME_OPTIONS: NonNullable<Parameters<typeof provideTheme>[1]> = {};
