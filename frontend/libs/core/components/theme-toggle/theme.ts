// Colour theme model of the product (R-21-60 to R-21-64): a complete design variant, chosen by the visitor and
// remembered in a cookie. Pure functions without Angular and browser globals, shared by the server and the browser.
import { APPEARANCE_COOKIE_MAX_AGE, readCookie, writeCookie } from './cookie';

import swatches from '#theme-swatches';

/** Every theme the starter knows. A project ships the ones its design/tokens.json declares (`THEMES`). */
export const ALL_THEMES = ['basic', 'indigo', 'terracotta', 'sunset'] as const;

export type ThemeId = (typeof ALL_THEMES)[number];

const declared = (swatches as readonly { id: string }[]).map(swatch => swatch.id);

/**
 * The themes of this project, in the order of the token file (the default first): the ones design/tokens.json declares
 * (`yarn tokens:build` writes them to theme-swatches.json). A build-out with one brand has `['basic']`; the switcher
 * offers no other theme and a stored preference for any other is ignored (issue 1099).
 */
export const THEMES: readonly ThemeId[] = ALL_THEMES.filter(id => declared.includes(id));

/** Name of the cookie that remembers the theme choice. */
export const THEME_COOKIE = 'bx_theme';

export const THEME_COOKIE_MAX_AGE = APPEARANCE_COOKIE_MAX_AGE;

export function isTheme(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** Reads the remembered theme from a `Cookie` header or `document.cookie`; null if absent or not allowed. */
export function readThemeCookie(cookieHeader: string | undefined | null): ThemeId | null {
  const value = readCookie(cookieHeader, THEME_COOKIE);

  return isTheme(value) ? value : null;
}

/** `document.cookie` string of a theme choice. */
export function themeCookie(theme: ThemeId, https: boolean): string {
  return writeCookie(THEME_COOKIE, theme, https);
}
