import {
  type FieldTree,
  maxLength,
  pattern,
  required,
  type SchemaPathTree,
} from '@angular/forms/signals';
import type { PersonAddress, PersonPostal } from '@basic/contexts/customers/api';

export const POSTAL_KEYS = [
  'firstName',
  'lastName',
  'company',
  'street',
  'line2',
  'postalCode',
  'city',
  'region',
  'country',
  'phone',
] as const;
export type PostalKey = (typeof POSTAL_KEYS)[number];
export type PostalDraft = { -readonly [K in keyof PersonPostal]: string };

export const REQUIRED_KEYS: readonly PostalKey[] = ['street', 'postalCode', 'city', 'country'];
/** The countries whose postal code format the API knows (`AddressInput::CODES`); only there is a code required. */
export const WITH_POSTAL_CODES: readonly string[] = [
  ...['AT', 'BE', 'CA', 'CH', 'CZ', 'DE', 'DK', 'ES', 'FI', 'FR', 'GB', 'GR'],
  ...['HU', 'IE', 'IT', 'LU', 'NL', 'NO', 'PL', 'PT', 'SE', 'SI', 'SK', 'US'],
];

/** As the API: a stored address without a code needs none until the code or the country changes. */
export function needsPostalCode(country: string, code: string, stored?: PersonPostal): boolean {
  const unchanged = stored?.postalCode === '' && stored.country === country && !code.trim();
  return WITH_POSTAL_CODES.includes(country) && !unchanged;
}

export const PURPOSES: Readonly<Record<PostalKey, string>> = {
  firstName: 'given-name',
  lastName: 'family-name',
  company: 'organization',
  street: 'address-line1',
  line2: 'address-line2',
  postalCode: 'postal-code',
  city: 'address-level2',
  region: 'address-level1',
  country: 'country',
  phone: 'tel',
};

export function postalDraft(country: string, address?: PersonAddress): PostalDraft {
  const draft = Object.fromEntries(POSTAL_KEYS.map(key => [key, ''])) as PostalDraft;
  draft.country = country;
  if (address) for (const key of POSTAL_KEYS) draft[key] = address[key];
  return draft;
}

export function postalLimit(key: PostalKey): number {
  return key === 'phone' ? 30 : key === 'postalCode' ? 20 : 100;
}

// The same bounds the API applies (`PostalInput`); the postal code of a country is checked there alone.
const NO_CONTROL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;
const PHONE = /^\+?[0-9 ()/.-]*[0-9][0-9 ()/.-]*$/;

export function postalSchema(
  path: SchemaPathTree<PostalDraft>,
  stored: () => PersonPostal | undefined,
): void {
  // One of company and last name names the address, for a private customer and a company alike (R-31-137).
  required(path.lastName, { when: ({ valueOf }) => !valueOf(path.company).trim() });
  for (const key of POSTAL_KEYS) {
    if (key === 'postalCode')
      required(path[key], {
        when: ({ value, valueOf }) =>
          needsPostalCode(valueOf(path.country), String(value()), stored()),
      });
    else if (REQUIRED_KEYS.includes(key)) required(path[key]);
    maxLength(path[key], postalLimit(key));
    pattern(path[key], key === 'phone' ? PHONE : NO_CONTROL);
  }
}

/** The text key for the first problem of a touched field. */
export function postalError(draft: FieldTree<PostalDraft>, key: PostalKey): string | undefined {
  const state = draft[key]();
  if (!state.touched() || !state.invalid()) return undefined;
  const first = state.errors()[0];
  const rule = first?.kind === 'server' ? (first.message ?? '') : (first?.kind ?? '');
  if (rule === 'required') return 'admin.users.error.required';
  if (rule === 'maxLength' || rule === 'too_long') return 'admin.users.error.too_long';
  if (key === 'phone') return 'addresses.invalidPhone';
  if (rule === 'pattern' || rule === 'control') return 'addresses.control';
  if (key === 'postalCode') return 'admin.people.addresses.invalidPostalCode';
  return 'admin.users.error.invalid';
}
