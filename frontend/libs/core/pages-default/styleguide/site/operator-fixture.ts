import { type OperatorPublic, maskContact } from '@basic/api';

/**
 * An invented operator for the examples (`.invalid` and the 555 range never reach a real person). The page shows it
 * instead of `GET /api/operator`, so the contact card looks the same on every run and on every stack.
 */
export const OPERATOR: OperatorPublic = {
  legalName: 'Example Operator GmbH',
  tradeName: 'Example Operator',
  responsiblePerson: 'Ada Example',
  address: {
    street: 'Meßweg',
    houseNumber: '7',
    addressSuffix: null,
    postalCode: '41542',
    city: 'Dormagen',
    region: null,
    countryCode: 'DE',
  },
  developer: {
    company: 'Example Agency',
    street: 'Studio street 1',
    postalCode: '10115',
    city: 'Berlin',
    countryCode: 'DE',
    phone: maskContact('phone', '+49 30 5550182'),
    email: maskContact('email', 'agency@example.invalid'),
    url: 'https://agency.example.invalid/',
  },
  website: 'https://example.invalid/',
  contacts: {
    email: maskContact('email', 'hello@example.invalid'),
    phone: maskContact('phone', '+49 221 4710142'),
    whatsapp: maskContact('whatsapp', '+49 151 5550143'),
  },
};
