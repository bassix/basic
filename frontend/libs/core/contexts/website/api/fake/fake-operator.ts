import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiError, type ApiViolation } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { maskContact } from '../../../../api/masked-contact';
import {
  OPERATOR_LEGAL_FORMS,
  OPERATOR_OFFERINGS,
  type OperatorAdmin,
  OperatorAdminApi,
  type OperatorPreview,
  type OperatorRole,
  type OperatorRules,
} from '../admin/operator';
import { operatorFieldFilled, operatorRequirements } from '../admin/operator-rules';

const REGISTERED = ['partg', 'ohg', 'kg', 'gmbh', 'ug', 'gmbh_co_kg', 'ag', 'se', 'eg', 'ev'];

/** Sample of `config/operator-rules.yaml` (92): register details by legal form, the § 18 MStV person by offering. */
export const FAKE_OPERATOR_RULES: OperatorRules = {
  legalForms: OPERATOR_LEGAL_FORMS,
  offerings: OPERATOR_OFFERINGS,
  required: [
    'legalName',
    'legalForm',
    'offering',
    'owner',
    'street',
    'houseNumber',
    'postalCode',
    'city',
    'countryCode',
    'publicEmail',
    'publicPhone',
    'contactRecipients',
    'systemRecipients',
    'hostingProvider',
    'hostingCountry',
  ],
  released: [
    'vatId',
    'economicId',
    'supervisoryAuthority',
    'professionalInfo',
    'dpoName',
    'hostingProvider',
    'hostingCountry',
  ],
  conditional: ['responsiblePerson', 'responsibleAddress'],
  rules: [
    {
      when: { legalForm: REGISTERED },
      require: ['registerCourt', 'registerNumber'],
      release: ['registerCourt', 'registerNumber'],
    },
    {
      when: { offering: ['editorial'] },
      require: ['responsiblePerson'],
      release: ['responsiblePerson', 'responsibleAddress'],
    },
  ],
};

/** The demo operator of the fakes; every internal value is a canary that must never reach a preview. */
export const FAKE_OPERATOR: OperatorAdmin = {
  legalName: 'Demo Studio GmbH',
  tradeName: null,
  legalForm: 'gmbh',
  offering: 'company',
  owner: {
    name: 'Alex Demo',
    email: 'canary-owner-private@owner.invalid',
    phone: '+49 151 5550101',
  },
  representatives: [{ sameAs: 'owner' }],
  contactPerson: { sameAs: 'owner' },
  responsiblePerson: null,
  street: 'Meßweg',
  houseNumber: '7',
  addressSuffix: null,
  postalCode: '41542',
  city: 'Dormagen',
  region: null,
  countryCode: 'DE',
  publicEmail: 'hello@example.org',
  publicPhone: '+49 221 4710142',
  mobile: null,
  whatsapp: null,
  fax: null,
  website: 'https://example.org',
  contactRecipients: ['canary-contact-recipient@internal.invalid'],
  systemRecipients: ['canary-system-recipient@internal.invalid'],
  moderationRecipients: [],
  fromAddress: 'canary-from@internal.invalid',
  bounceAddress: 'canary-bounce@internal.invalid',
  publicReplyAddress: 'canary-public-reply@internal.invalid',
  registerCourt: 'Amtsgericht Neuss',
  registerNumber: 'HRB 000000',
  vatId: null,
  economicId: null,
  supervisoryAuthority: null,
  professionalInfo: null,
  dpoName: null,
  dpoEmail: 'canary-dpo@internal.invalid',
  responsibleAddress: null,
  hostingProvider: 'Demo Hosting',
  hostingCountry: 'DE',
  developerCompany: null,
  developerStreet: null,
  developerPostalCode: null,
  developerCity: null,
  developerCountryCode: null,
  developerPhone: null,
  developerEmail: null,
  developerUrl: null,
};

const escape = (text: string): string =>
  text.replace(/[&<>"']/g, char => `&#${String(char.charCodeAt(0))};`);

function personName(role: OperatorRole | null, owner: OperatorAdmin['owner']): string | null {
  return role === null ? null : 'sameAs' in role ? owner.name : role.name;
}

/** The checks of the server that the fake repeats: the matrix, the country code and the https website. */
function violations(record: OperatorAdmin, rules: OperatorRules): ApiViolation[] {
  const { required } = operatorRequirements(rules, record);
  const missing = [...required]
    .filter(field => !operatorFieldFilled(record, field))
    .map((field): ApiViolation => ({ field, code: 'required' }));
  const invalid: ApiViolation[] = [];

  if (record.countryCode !== '' && !/^[A-Z]{2}$/.test(record.countryCode)) {
    invalid.push({ field: 'countryCode', code: 'invalid' });
  }

  if (record.website !== null && !record.website.startsWith('https://')) {
    invalid.push({ field: 'website', code: 'invalid' });
  }

  for (const [field, limit] of [
    ['developerCompany', 255],
    ['developerStreet', 255],
    ['developerPostalCode', 32],
    ['developerCity', 255],
    ['developerCountryCode', 2],
    ['developerPhone', 64],
    ['developerEmail', 254],
    ['developerUrl', 255],
  ] as const) {
    const value = record[field];
    if (value === null || value === '') continue;
    const controls = Array.from(value).some(
      character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    );
    const malformed =
      controls ||
      (field === 'developerCountryCode' && !/^[A-Z]{2}$/.test(value)) ||
      (field === 'developerPhone' &&
        !/^(?=[^0-9]*([0-9][^0-9]*){7,15}$)[0-9 +()./-]+$/.test(value)) ||
      (field === 'developerEmail' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) ||
      (field === 'developerUrl' && !/^https:\/\/\S+$/.test(value));
    if (malformed || value.length > limit) {
      invalid.push({
        field,
        code: malformed || field === 'developerPhone' ? 'invalid' : 'too_long',
      });
    }
  }

  return [...missing, ...invalid];
}

/**
 * The fake operator (R-32-23): the demo record in memory, the sample matrix, a `save` that refuses like the server
 * (422 with violations) and a preview that projects the draft through a public allowlist.
 */
@Injectable()
export class FakeOperatorAdminApi extends OperatorAdminApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private record = FAKE_OPERATOR;

  public get(): Observable<OperatorAdmin> {
    return fakeResponse(this.record, this.options);
  }

  public rules(): Observable<OperatorRules> {
    return fakeResponse(FAKE_OPERATOR_RULES, this.options);
  }

  public save(operator: OperatorAdmin): Observable<OperatorAdmin> {
    const country = operator.developerCountryCode?.trim().toUpperCase() ?? '';
    operator = { ...operator, developerCountryCode: country === '' ? null : country };
    const refused = violations(operator, FAKE_OPERATOR_RULES);

    if (refused.length > 0) {
      return fakeFailure(new ApiError(422, { violations: refused }), this.options);
    }

    this.record = operator;

    return fakeResponse(operator, this.options);
  }

  public preview(draft: OperatorAdmin, locale: Locale): Observable<OperatorPreview> {
    const { shown } = operatorRequirements(FAKE_OPERATOR_RULES, draft);
    const responsible = shown.has('responsiblePerson')
      ? personName(draft.responsiblePerson, draft.owner)
      : null;
    const contacts = Object.fromEntries(
      (['email', 'phone', 'mobile', 'whatsapp', 'fax'] as const)
        .map(
          kind =>
            [
              kind,
              (kind === 'email'
                ? draft.publicEmail
                : kind === 'phone'
                  ? draft.publicPhone
                  : draft[kind]) ?? '',
            ] as const,
        )
        .filter(([, value]) => value.trim() !== '')
        .map(([kind, value]) => [kind, maskContact(kind, value)]),
    );
    const rows = [
      draft.legalName,
      `${draft.street} ${draft.houseNumber}`,
      `${draft.postalCode} ${draft.city}`,
      draft.countryCode,
      responsible ?? '',
    ].filter(row => row.trim() !== '');

    return fakeResponse(
      {
        operator: {
          legalName: draft.legalName,
          tradeName: draft.tradeName,
          contactPerson: personName(draft.contactPerson, draft.owner),
          responsiblePerson: responsible,
          address: {
            street: draft.street,
            houseNumber: draft.houseNumber,
            addressSuffix: draft.addressSuffix,
            postalCode: draft.postalCode,
            city: draft.city,
            region: draft.region,
            countryCode: draft.countryCode,
          },
          developer: draft.developerCompany?.trim()
            ? {
                company: draft.developerCompany.trim(),
                street: draft.developerStreet,
                postalCode: draft.developerPostalCode,
                city: draft.developerCity,
                countryCode: draft.developerCountryCode?.toUpperCase() ?? null,
                phone: draft.developerPhone ? maskContact('phone', draft.developerPhone) : null,
                email: draft.developerEmail ? maskContact('email', draft.developerEmail) : null,
                url: draft.developerUrl,
              }
            : null,
          contacts,
          website: draft.website,
        },
        legalNotice: {
          slug: 'legal-notice',
          locale,
          title: 'Legal notice',
          bodyHtml: rows.map(row => `<p>${escape(row)}</p>`).join(''),
          updatedAt: '2026-10-29T00:00:00Z',
        },
      },
      this.options,
    );
  }
}
