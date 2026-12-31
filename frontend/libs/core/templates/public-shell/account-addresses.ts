import { type Locale } from '@basic/i18n';

// Staff links carry the page language into the administration. SSR resolves the neutral login address.
export function administrationAddress(locale: Locale): string {
  return `/admin/?lang=${locale}`;
}

export function administrationSignInAddress(locale: Locale): string {
  return `/admin/login?lang=${locale}`;
}

export function signInAddress(locale: Locale): string {
  return `/${locale}/login`;
}
