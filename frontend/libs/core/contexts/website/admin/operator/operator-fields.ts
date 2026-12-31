import type { OperatorField } from '@basic/api';
import type { InputType } from '@basic/components';

export type PersonField = 'owner' | 'representatives' | 'contactPerson' | 'responsiblePerson';
export type ListField = 'contactRecipients' | 'systemRecipients' | 'moderationRecipients';
export type TextField = Exclude<OperatorField, PersonField | ListField>;

/** One text field of the form: the record key (also the text key of its label) and how it is typed. */
export interface TextFieldSpec {
  readonly key: TextField;
  readonly type?: InputType | 'select' | 'textarea';
  readonly autocomplete?: string;
  readonly hint?: string;
}

/** The sections of R-32-21 in their order; people and internal recipients have their own fieldsets. */
export const OPERATOR_SECTIONS = [
  'company',
  'people',
  'address',
  'publicContacts',
  'internal',
  'transport',
  'legal',
  'developer',
] as const;
export type OperatorSection = (typeof OPERATOR_SECTIONS)[number];

export const TEXT_SECTIONS: Readonly<Partial<Record<OperatorSection, readonly TextFieldSpec[]>>> = {
  developer: [
    { key: 'developerCompany' },
    { key: 'developerStreet' },
    { key: 'developerPostalCode' },
    { key: 'developerCity' },
    { key: 'developerCountryCode' },
    { key: 'developerPhone', type: 'tel', hint: 'admin.operator.hint.developerPhone' },
    { key: 'developerEmail', type: 'email' },
    { key: 'developerUrl', type: 'url', hint: 'admin.operator.hint.developerUrl' },
  ],
  company: [
    { key: 'legalName', autocomplete: 'organization' },
    { key: 'tradeName' },
    { key: 'legalForm', type: 'select' },
    { key: 'offering', type: 'select' },
  ],
  address: [
    { key: 'street', autocomplete: 'address-line1' },
    { key: 'houseNumber' },
    { key: 'addressSuffix', autocomplete: 'address-line2' },
    { key: 'postalCode', autocomplete: 'postal-code' },
    { key: 'city', autocomplete: 'address-level2' },
    { key: 'region', autocomplete: 'address-level1' },
    { key: 'countryCode', autocomplete: 'country' },
  ],
  publicContacts: [
    { key: 'publicEmail', type: 'email' },
    { key: 'publicPhone', type: 'tel' },
    { key: 'mobile', type: 'tel' },
    { key: 'whatsapp', type: 'tel' },
    { key: 'fax', type: 'tel' },
    { key: 'website', type: 'url' },
  ],
  transport: [
    { key: 'fromAddress', type: 'email' },
    { key: 'bounceAddress', type: 'email' },
    { key: 'publicReplyAddress', type: 'email' },
  ],
  legal: [
    { key: 'registerCourt' },
    { key: 'registerNumber' },
    { key: 'vatId' },
    { key: 'economicId' },
    { key: 'supervisoryAuthority' },
    { key: 'professionalInfo', type: 'textarea' },
    { key: 'dpoName' },
    { key: 'dpoEmail', type: 'email' },
    { key: 'responsibleAddress', type: 'textarea' },
    { key: 'hostingProvider' },
    { key: 'hostingCountry' },
  ],
};

export const TEXT_FIELDS: readonly TextFieldSpec[] = Object.values(TEXT_SECTIONS).flat();
