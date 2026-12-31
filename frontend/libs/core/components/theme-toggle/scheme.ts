// Colour scheme model of the product (R-93-06, R-23-10): light or dark, chosen as light, dark or system and remembered
// in a cookie. Pure functions without Angular and browser globals, so the server and the browser share one
// implementation (like the language model in @basic/i18n).
import { APPEARANCE_COOKIE_MAX_AGE, clearCookie, readCookie, writeCookie } from './cookie';

/** The effective schemes: what `data-scheme` on `<html>` holds. */
export const SCHEMES = ['light', 'dark'] as const;

export type Scheme = (typeof SCHEMES)[number];

/** The choices of a visitor: a fixed scheme or the system setting. */
export const CHOICES = ['light', 'dark', 'system'] as const;

export type SchemeChoice = (typeof CHOICES)[number];

/** Name of the cookie that remembers the scheme choice. */
export const SCHEME_COOKIE = 'bx_scheme';

export const SCHEME_COOKIE_MAX_AGE = APPEARANCE_COOKIE_MAX_AGE;

/** Media query of the system setting. */
export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export function isScheme(value: unknown): value is Scheme {
  return typeof value === 'string' && (SCHEMES as readonly string[]).includes(value);
}

export function isSchemeChoice(value: unknown): value is SchemeChoice {
  return typeof value === 'string' && (CHOICES as readonly string[]).includes(value);
}

/** Reads the remembered choice from a `Cookie` header or `document.cookie`; null if absent or not allowed. */
export function readSchemeCookie(cookieHeader: string | undefined | null): SchemeChoice | null {
  const value = readCookie(cookieHeader, SCHEME_COOKIE);

  return isSchemeChoice(value) ? value : null;
}

/**
 * `document.cookie` string of a scheme choice. "System" is the absence of a choice: its string expires the cookie, so
 * the server and the init script fall back to the system setting (`prefers-color-scheme`).
 */
export function schemeCookie(choice: SchemeChoice, https: boolean): string {
  return choice === 'system'
    ? clearCookie(SCHEME_COOKIE, https)
    : writeCookie(SCHEME_COOKIE, choice, https);
}
