import { type Provider } from '@angular/core';
import { CONTACT_KINDS, type ContactKind, OperatorApi, maskContact } from '@basic/api';
import { of } from 'rxjs';

/** Made-up values: nothing here is, or looks like, the data of a real operator. */
const FAKE_VALUES: Readonly<Record<ContactKind, string>> = {
  email: 'info@example.com',
  phone: '+00 000 000 0000',
  mobile: '+00 000 000 0001',
  whatsapp: '+00 000 000 0002',
  fax: '+00 000 000 0003',
};

/** The demo operator of the style guide: the made-up values in their masked form, as the API would deliver them. */
const DEMO_OPERATOR = {
  legalName: 'Example Studio',
  tradeName: null,
  contacts: Object.fromEntries(
    CONTACT_KINDS.map(kind => [kind, maskContact(kind, FAKE_VALUES[kind])]),
  ),
};

/**
 * Stands in for `GET /api/operator` in the style guide: the contact links of a section that provides it decode the
 * made-up values above, and no request is sent.
 */
export const DEMO_OPERATOR_PROVIDER: Provider = {
  provide: OperatorApi,
  useValue: { get: () => of(DEMO_OPERATOR) },
};
