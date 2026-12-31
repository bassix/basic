import {
  type ContactKind,
  type CustomerContact,
  type PersonCustomer,
} from '@basic/contexts/customers/api';
import { type TranslocoService } from '@jsverse/transloco';

import { personName } from '../person-data';

export const CONTACT_KIND_LABELS: Readonly<Record<ContactKind, string>> = {
  email: 'admin.people.contacts.kind.email',
  phone: 'admin.people.contacts.kind.phone',
  mobile: 'admin.people.contacts.kind.mobile',
  fax: 'admin.people.contacts.kind.fax',
};

/**
 * One contact detail as a whole sentence: what a share gives the customer (kind, value, label) and, at a company, whose
 * it is.
 */
export function contactLine(
  texts: TranslocoService,
  contact: CustomerContact,
  customer: PersonCustomer,
): string {
  const owner = contact.personId === null ? 'company' : 'person';
  const shape = customer.kind === 'company' ? owner : 'plain';
  const labelled = shape === 'plain' ? 'labelled' : shape + 'Labelled';
  return texts.translate<string>(
    'admin.people.contacts.line.' + (contact.label ? labelled : shape),
    {
      kind: texts.translate<string>(CONTACT_KIND_LABELS[contact.kind]),
      value: contact.value,
      label: contact.label,
      name: personName({ mainPerson: customer.mainPerson }),
    },
  );
}
