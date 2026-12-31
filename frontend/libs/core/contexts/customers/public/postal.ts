import type { Postal } from '@basic/contexts/customers/api';
import { INTL_LOCALES, isLocale } from '@basic/i18n';

import codes from '../countries.json';

export const PURPOSES = {
  name: 'name',
  company: 'organization',
  street: 'address-line1',
  line2: 'address-line2',
  postalCode: 'postal-code',
  city: 'address-level2',
  region: 'address-level1',
  country: 'country',
  phone: 'tel',
};
export const KEYS = Object.keys(PURPOSES) as (keyof Postal)[];
export const REQUIRED: readonly (keyof Postal)[] = [
  'name',
  'street',
  'postalCode',
  'city',
  'country',
];
export function blank(country: string): Postal {
  return {
    name: '',
    company: '',
    street: '',
    line2: '',
    postalCode: '',
    city: '',
    region: '',
    country,
    phone: '',
  };
}
export function countryNames(lang: string): Intl.DisplayNames {
  return new Intl.DisplayNames(INTL_LOCALES[isLocale(lang) ? lang : 'en'], { type: 'region' });
}
export function countries(lang: string): { value: string; label: string }[] {
  const names = countryNames(lang);
  const collator = new Intl.Collator(lang);
  return codes
    .map(value => ({ value, label: names.of(value) ?? '' }))
    .sort((a, b) => collator.compare(a.label, b.label));
}
export function limit(key: keyof Postal): number {
  return key === 'phone' ? 30 : key === 'postalCode' ? 20 : 100;
}
export function issue(key: keyof Postal, raw: string): string | undefined {
  const value = raw.trim();
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw)) return 'control';
  if (!value && REQUIRED.includes(key)) return 'required.' + key;
  if (key === 'country') return codes.includes(raw) ? undefined : 'invalidCountry';
  if ([...value].length > limit(key)) return 'tooLong';
  if (key === 'phone' && value) {
    if (!/^\+?[0-9 ()/.-]*$/u.test(value)) return 'invalidPhone';
    if (!/[0-9]/u.test(value)) return 'digits';
  }
  return undefined;
}
