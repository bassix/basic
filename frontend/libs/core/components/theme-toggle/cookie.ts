// Cookie helpers of the appearance model (scheme and theme): one parser and one writer, shared by the server and the
// browser. Pure functions without Angular and browser globals.

/** One year; the choices are visitor preferences, not secrets. */
export const APPEARANCE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The raw value of the cookie `name` in a `Cookie` header or `document.cookie`; null if absent. */
export function readCookie(cookieHeader: string | undefined | null, name: string): string | null {
  for (const pair of (cookieHeader ?? '').split(';')) {
    const separator = pair.indexOf('=');

    if (separator > 0 && pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }

  return null;
}

/** `document.cookie` string that expires the cookie `name` (same path and attributes as the one it replaces). */
export function clearCookie(name: string, https: boolean): string {
  return `${name}=; Path=/; Max-Age=0; SameSite=Lax${https ? '; Secure' : ''}`;
}

/** `document.cookie` string of a choice (the script sets it, so no HttpOnly). */
export function writeCookie(name: string, value: string, https: boolean): string {
  return `${name}=${value}; Path=/; Max-Age=${APPEARANCE_COOKIE_MAX_AGE}; SameSite=Lax${https ? '; Secure' : ''}`;
}
