import { readCookie } from '../theme-toggle/cookie';

export const CONSENT_COOKIE = 'bx_consent';
export const CONSENT_MAX_AGE = 60 * 60 * 24 * 180;

/** Only the policy version and one category bit. Damaged, extra or obsolete values are no choice. */
export function readConsent(header: string | null | undefined, version: string): boolean | null {
  if (!/^v-[a-p]{64}$/.test(version)) return null;
  const value = readCookie(header, CONSENT_COOKIE);
  if (value === `${version}.0`) return false;
  if (value === `${version}.1`) return true;
  return null;
}

export function consentCookie(version: string, external: boolean): string {
  return `${CONSENT_COOKIE}=${version}.${external ? 1 : 0}; Path=/; Max-Age=${CONSENT_MAX_AGE}; SameSite=Lax`;
}
