import {
  disabled,
  email,
  type FieldTree,
  maxLength,
  pattern,
  required,
  type SchemaPathTree,
  type ValidationError,
} from '@angular/forms/signals';
import { type ApiError } from '@basic/api';
import { type CustomerKind, type PersonFields } from '@basic/contexts/customers/api';
import { isKnownLocale } from '@basic/i18n';

import { PHONE } from './person-contacts/person-contact-form';

/** The form of a customer as staff enter it; an empty language means the default of the site. */
export interface PersonDraft {
  kind: CustomerKind;
  companyName: string;
  vatId: string;
  email: string;
  firstName: string;
  lastName: string;
  function: string;
  locale: string;
  /** Only a new customer has it; it becomes the first contact detail. */
  phone: string;
}
export type PersonField = keyof PersonDraft;
export const EMPTY_PERSON: PersonDraft = {
  kind: 'person',
  companyName: '',
  vatId: '',
  email: '',
  firstName: '',
  lastName: '',
  function: '',
  locale: '',
  phone: '',
};
// The same bounds the API applies (`PersonInput`), so a refusal of the server is the exception.
const NO_CONTROL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

/**
 * A private customer needs a last name or an address. A company needs its name. Its optional contact
 * person needs an address for an invitation and otherwise an address or a last name (R-31-113).
 */
export function personSchema(
  path: SchemaPathTree<PersonDraft>,
  invited: () => boolean = () => false,
  existing: () => boolean = () => false,
  kindLocked: () => boolean = () => false,
): void {
  disabled(path.kind, kindLocked);
  for (const field of [path.function, path.companyName, path.vatId]) {
    disabled(field, ({ valueOf }) => valueOf(path.kind) !== 'company');
  }
  required(path.companyName, { when: ({ valueOf }) => valueOf(path.kind) === 'company' });
  required(path.email, {
    when: invited,
  });
  required(path.lastName, {
    when: ({ valueOf }) =>
      !invited() &&
      !valueOf(path.email).trim() &&
      (valueOf(path.kind) !== 'company' ||
        existing() ||
        !!valueOf(path.firstName).trim() ||
        !!valueOf(path.function).trim()),
  });
  email(path.email);
  maxLength(path.email, 254);
  for (const name of [path.firstName, path.lastName, path.function, path.companyName, path.vatId]) {
    pattern(name, NO_CONTROL);
  }
  for (const name of [path.firstName, path.lastName, path.function, path.companyName])
    maxLength(name, 100);
  // With the separators the server removes (R-31-134).
  maxLength(path.vatId, 30);
  maxLength(path.phone, 30);
  pattern(path.phone, PHONE);
}

const KINDS: Readonly<Record<string, string>> = {
  required: 'admin.users.error.required',
  email: 'admin.users.error.email',
  maxLength: 'admin.users.error.too_long',
  too_long: 'admin.users.error.too_long',
  control: 'addresses.control',
  vat_format: 'admin.people.company.vatFormat',
  has_account: 'admin.people.hasAccount',
};
/** The text key for the first problem of a touched field. */
export function personFieldError(
  draft: FieldTree<PersonDraft>,
  field: PersonField,
  accounts = false,
): string | undefined {
  const state = draft[field]();
  if (!state.touched() || !state.invalid()) return undefined;
  const first = state.errors()[0];
  const rule = first?.kind === 'server' ? (first.message ?? '') : (first?.kind ?? '');
  if (rule === 'has_account' && !accounts) return 'admin.people.protectedEmail';
  if (rule === 'required' && field === 'lastName') return 'admin.people.number.identify';
  if (rule === 'pattern') return field === 'phone' ? 'addresses.invalidPhone' : 'addresses.control';
  return KINDS[rule] ?? 'admin.users.error.invalid';
}
/**
 * What the API gets: trimmed values and `null` for a cleared field. A private customer has no company details; a
 * company without any detail of a person gets none.
 */
export function personFields(draft: PersonDraft): PersonFields {
  const text = (value: string): string | null => value.trim() || null;
  const company = draft.kind === 'company';
  const person = {
    email: text(draft.email),
    firstName: text(draft.firstName),
    lastName: text(draft.lastName),
    ...(company ? { function: text(draft.function) } : {}),
  };
  const locale = isKnownLocale(draft.locale) ? { locale: draft.locale } : {};
  const phone = text(draft.phone);
  return {
    kind: draft.kind,
    ...(company ? { companyName: text(draft.companyName), vatId: text(draft.vatId) } : {}),
    ...(!company || Object.values(person).some(value => value !== null)
      ? { mainPerson: { ...person, ...locale } }
      : {}),
    ...(phone === null ? {} : { contacts: [{ kind: 'phone', value: phone, label: '' }] }),
  };
}
/** The refusal of an address that another customer has: what to say, and which customer it is. */
export interface TakenAddress {
  readonly legacy?: boolean;
  readonly text: string;
  readonly customer: string | null;
}
export function personTaken(failure: ApiError): TakenAddress | null {
  if (failure.code !== 'customer_exists') return null;
  const trashed = failure.violations[0]?.code === 'trash';
  return {
    text: trashed ? 'admin.people.create.trash' : 'admin.people.create.exists',
    legacy: failure.violations[0]?.code === 'account',
    customer: failure.customerId ?? null,
  };
}
/** The field refusals of a 422, as errors on their fields. */
export function personViolations(
  failure: ApiError,
  draft: FieldTree<PersonDraft>,
): ValidationError.WithOptionalFieldTree[] {
  return failure.violations.flatMap(violation => {
    const field = violation.field.startsWith('contacts')
      ? 'phone'
      : violation.field.replace(/^mainPerson\./, '');
    return field in EMPTY_PERSON
      ? [{ kind: 'server', message: violation.code, fieldTree: draft[field as PersonField] }]
      : [];
  });
}
