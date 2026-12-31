import {
  email,
  maxLength,
  pattern,
  required,
  type SchemaPathTree,
  type ValidationError,
} from '@angular/forms/signals';
import { type ContactKind } from '@basic/contexts/customers/api';

export interface ContactDraft {
  kind: ContactKind;
  value: string;
  label: string;
  /** Whom the detail belongs to; chosen when it is added, at a company with a contact person. */
  owner: string;
}
export const EMPTY_CONTACT: ContactDraft = {
  kind: 'phone',
  value: '',
  label: '',
  owner: 'customer',
};

// The same bounds the API applies to a person's address and to a postal telephone (plan 31, 25.6).
const NO_CONTROL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;
export const PHONE = /^\+?[0-9 ()/.-]*[0-9][0-9 ()/.-]*$/;

export function contactSchema(path: SchemaPathTree<ContactDraft>): void {
  const mail = ({ valueOf }: { valueOf: (field: typeof path.kind) => ContactKind }): boolean =>
    valueOf(path.kind) === 'email';
  required(path.value);
  email(path.value, { when: mail });
  maxLength(path.value, ({ valueOf }) => (valueOf(path.kind) === 'email' ? 254 : 30));
  pattern(path.value, ({ valueOf }) => (valueOf(path.kind) === 'email' ? NO_CONTROL : PHONE));
  maxLength(path.label, 60);
  pattern(path.label, NO_CONTROL);
}

/** The text key of the first problem of a field. */
export function contactProblem(
  errors: readonly ValidationError[],
  field: 'value' | 'label',
  kind: ContactKind,
): string {
  const first = errors[0];
  const rule = first?.kind === 'server' ? (first.message ?? '') : (first?.kind ?? '');
  if (rule === 'required') return 'admin.users.error.required';
  if (rule === 'maxLength' || rule === 'too_long') return 'admin.users.error.too_long';
  if (field === 'value' && kind === 'email') return 'admin.users.error.email';
  if (field === 'value') return rule === 'digits' ? 'addresses.digits' : 'addresses.invalidPhone';
  return 'addresses.control';
}
