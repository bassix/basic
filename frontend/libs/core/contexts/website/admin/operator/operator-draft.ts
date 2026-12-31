import {
  EMPTY_OPERATOR,
  type OperatorAdmin,
  type OperatorField,
  type OperatorPerson,
  type OperatorRole,
} from '@basic/api';

import type { ListField, TextField } from './operator-fields';

/** A person role in the form: its own details, or the owner's while `sameAsOwner` is ticked. */
export interface PersonDraft {
  sameAsOwner: boolean;
  name: string;
  address: string;
  email: string;
  phone: string;
}

export const PERSON_DETAILS = ['name', 'address', 'email', 'phone'] as const;

/** The form model: every text as a string, every list with at least one row to type into. */
export type OperatorDraft = Record<TextField, string> &
  Record<'owner' | 'contactPerson' | 'responsiblePerson', PersonDraft> &
  Record<ListField, string[]> & { representatives: PersonDraft[] };

export const LIST_FIELDS: readonly ListField[] = [
  'contactRecipients',
  'systemRecipients',
  'moderationRecipients',
];
const ROLES = ['contactPerson', 'responsiblePerson'] as const;

export function personDraft(role: OperatorRole | null): PersonDraft {
  if (role !== null && 'sameAs' in role) {
    return { sameAsOwner: true, name: '', address: '', email: '', phone: '' };
  }

  return {
    sameAsOwner: false,
    name: role?.name ?? '',
    address: role?.address ?? '',
    email: role?.email ?? '',
    phone: role?.phone ?? '',
  };
}

export function toDraft(record: OperatorAdmin): OperatorDraft {
  const draft: Record<string, unknown> = {};

  for (const [field, value] of Object.entries(record)) {
    draft[field] = value ?? '';
  }

  for (const field of LIST_FIELDS) {
    draft[field] = record[field].length > 0 ? [...record[field]] : [''];
  }

  return {
    ...(draft as OperatorDraft),
    owner: personDraft(record.owner),
    representatives: record.representatives.map(personDraft),
    contactPerson: personDraft(record.contactPerson),
    responsiblePerson: personDraft(record.responsiblePerson),
  };
}

function person(draft: PersonDraft): OperatorPerson {
  const details = PERSON_DETAILS.map(key => [key, draft[key].trim()] as const);

  return Object.fromEntries(
    details.filter(([key, value]) => key === 'name' || value !== ''),
  ) as unknown as OperatorPerson;
}

function role(draft: PersonDraft): OperatorRole | null {
  if (draft.sameAsOwner) {
    return { sameAs: 'owner' };
  }

  return PERSON_DETAILS.some(key => draft[key].trim() !== '') ? person(draft) : null;
}

/** For each list of the record: the form row behind every entry it sends (empty rows are not sent). */
export type RowMap = Readonly<Record<ListField | 'representatives', readonly number[]>>;

const kept = <T>(rows: readonly T[], keep: (row: T) => boolean): number[] =>
  rows.flatMap((row, index) => (keep(row) ? [index] : []));

export function rowMap(draft: OperatorDraft): RowMap {
  const lists = Object.fromEntries(
    LIST_FIELDS.map(field => [field, kept(draft[field], entry => entry.trim() !== '')]),
  ) as Record<ListField, number[]>;

  return { ...lists, representatives: kept(draft.representatives, entry => role(entry) !== null) };
}

/**
 * The record `PUT` sends: texts trimmed, empty optional texts `null`, empty rows and empty representatives dropped, a
 * conditional field the matrix does not show `null` (the server decides; the form only prepares).
 */
export function toRecord(draft: OperatorDraft, shown: ReadonlySet<OperatorField>): OperatorAdmin {
  const record: Record<string, unknown> = {};

  for (const [field, empty] of Object.entries(EMPTY_OPERATOR)) {
    const value = (draft as unknown as Record<string, unknown>)[field];

    if (typeof value === 'string') {
      record[field] = value.trim() === '' && empty === null ? null : value.trim();
    }
  }

  for (const field of LIST_FIELDS) {
    record[field] = draft[field].map(entry => entry.trim()).filter(entry => entry !== '');
  }

  for (const field of ROLES) {
    record[field] = role(draft[field]);
  }

  for (const field of Object.keys(EMPTY_OPERATOR) as OperatorField[]) {
    if (!shown.has(field)) {
      record[field] = null;
    }
  }

  return {
    ...(record as unknown as OperatorAdmin),
    countryCode: draft.countryCode.trim().toUpperCase(),
    developerCountryCode: draft.developerCountryCode.trim().toUpperCase() || null,
    owner: person(draft.owner),
    representatives: draft.representatives.flatMap(entry => role(entry) ?? []),
    contactPerson: role(draft.contactPerson) ?? { name: '' },
  };
}
