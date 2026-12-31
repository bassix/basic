import { type OperatorAdmin, type OperatorField, type OperatorRules } from './operator';

/** What the rule matrix decides for one record: the fields that must hold a value and the conditional ones shown. */
export interface OperatorRequirements {
  readonly required: ReadonlySet<OperatorField>;
  readonly shown: ReadonlySet<OperatorField>;
}

type Facts = Pick<OperatorAdmin, 'legalForm' | 'countryCode' | 'offering'>;

/**
 * Applies the matrix of `GET /api/admin/operator/rules` to legal form, country and offering, the way the server does
 * on `PUT`: required are the always-required fields plus the `require` of every rule whose `when` holds in full; a
 * conditional field is shown while an applying rule requires or releases it.
 */
export function operatorRequirements(rules: OperatorRules, facts: Facts): OperatorRequirements {
  // the country as `PUT` sends it: upper case
  const value = (key: keyof Facts): string =>
    key === 'countryCode' ? facts[key].trim().toUpperCase() : facts[key].trim();
  const applying = rules.rules.filter(rule =>
    Object.entries(rule.when).every(([key, values]) => values.includes(value(key as keyof Facts))),
  );
  const required = new Set([...rules.required, ...applying.flatMap(rule => rule.require ?? [])]);
  const opened = new Set(
    applying.flatMap(rule => [...(rule.require ?? []), ...(rule.release ?? [])]),
  );

  return {
    required,
    shown: new Set(
      (Object.keys(EMPTY_OPERATOR) as OperatorField[]).filter(
        field => !rules.conditional.includes(field) || opened.has(field),
      ),
    ),
  };
}

/** Whether a field holds a value in the sense of the matrix: text not blank, a list not empty, a person named. */
export function operatorFieldFilled(record: OperatorAdmin, field: OperatorField): boolean {
  const value = record[field];

  if (value === null) {
    return false;
  }

  if (typeof value === 'string') {
    return value.trim() !== '';
  }

  if ('name' in value) {
    return value.name.trim() !== '';
  }

  return 'sameAs' in value || value.length > 0;
}

/** A record without any value: the start of a new operator and the list of every field. */
export const EMPTY_OPERATOR: OperatorAdmin = {
  legalName: '',
  tradeName: null,
  legalForm: '',
  offering: '',
  owner: { name: '' },
  representatives: [],
  contactPerson: { sameAs: 'owner' },
  responsiblePerson: null,
  street: '',
  houseNumber: '',
  addressSuffix: null,
  postalCode: '',
  city: '',
  region: null,
  countryCode: '',
  publicEmail: '',
  publicPhone: '',
  mobile: null,
  whatsapp: null,
  fax: null,
  website: null,
  contactRecipients: [],
  systemRecipients: [],
  moderationRecipients: [],
  fromAddress: '',
  bounceAddress: '',
  publicReplyAddress: '',
  registerCourt: null,
  registerNumber: null,
  vatId: null,
  economicId: null,
  supervisoryAuthority: null,
  professionalInfo: null,
  dpoName: null,
  dpoEmail: null,
  responsibleAddress: null,
  hostingProvider: '',
  hostingCountry: '',
  developerCompany: null,
  developerStreet: null,
  developerPostalCode: null,
  developerCity: null,
  developerCountryCode: null,
  developerPhone: null,
  developerEmail: null,
  developerUrl: null,
};
