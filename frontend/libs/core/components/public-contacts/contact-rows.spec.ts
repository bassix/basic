import { type ContactKind, type OperatorPublic, maskContact } from '@basic/api';

import whitespaceNumbers from '../../testing/contact-phone-whitespace.json';
import { canonicalPhone } from '../contact-link/contact-link';

import { contactRows } from './contact-rows';

const PHONE = '+49 221 4710101';
const MOBILE = '+49 151 5550102';
const OTHER = '+49 151 5550103';

function operator(
  values: Partial<Record<ContactKind, string>>,
  countryCode = 'DE',
): OperatorPublic {
  return {
    legalName: 'Example',
    tradeName: null,
    address: {
      street: '',
      houseNumber: '',
      addressSuffix: null,
      postalCode: '',
      city: '',
      region: null,
      countryCode,
    },
    contacts: Object.fromEntries(
      Object.entries(values).map(([kind, value]) => [
        kind,
        maskContact(kind as ContactKind, value),
      ]),
    ),
  };
}

const cases: readonly [string, Partial<Record<ContactKind, string>>, readonly string[], number][] =
  [
    [
      'all different',
      { phone: PHONE, mobile: MOBILE, whatsapp: OTHER },
      ['phone', 'mobile', 'whatsapp'],
      1,
    ],
    [
      'mobile equals WhatsApp',
      { phone: PHONE, mobile: MOBILE, whatsapp: MOBILE },
      ['phone', 'mobile'],
      1,
    ],
    [
      'phone equals WhatsApp',
      { phone: PHONE, mobile: MOBILE, whatsapp: PHONE },
      ['phone', 'mobile'],
      1,
    ],
    ['phone equals mobile, no WhatsApp', { phone: PHONE, mobile: PHONE }, ['phoneMobile'], 0],
    [
      'phone equals mobile, other WhatsApp',
      { phone: PHONE, mobile: PHONE, whatsapp: OTHER },
      ['phoneMobile', 'whatsapp'],
      1,
    ],
    ['all equal', { phone: PHONE, mobile: PHONE, whatsapp: PHONE }, ['mobile'], 1],
    ['WhatsApp alone', { whatsapp: MOBILE }, ['whatsapp'], 0],
    [
      'international spellings',
      { phone: '+49 (0)221 / 4710101', mobile: '0049 221 4710101', whatsapp: '0221 4710101' },
      ['mobile'],
      1,
    ],
    [
      'different extensions',
      { phone: '+49 221 4710101-10', mobile: '+49 221 4710101-11' },
      ['phone', 'mobile'],
      0,
    ],
    [
      'explicit extension is ambiguous',
      { phone: '+49 221 4710101 ext. 10', mobile: '+49 221 4710101' },
      ['phone', 'mobile'],
      0,
    ],
    [
      'not normalizable',
      { phone: 'unknown', mobile: 'unknown', whatsapp: 'unknown' },
      ['phone', 'mobile', 'whatsapp'],
      1,
    ],
    [
      'misplaced plus is ambiguous',
      { phone: '+49 +221 4710101', mobile: PHONE },
      ['phone', 'mobile'],
      0,
    ],
    [
      'subscriber zero is significant',
      { phone: '+49 221 471(0)101', mobile: PHONE },
      ['phoneMobile'],
      0,
    ],
    ['no WhatsApp', { phone: PHONE, mobile: MOBILE }, ['phone', 'mobile'], 0],
    ['fax stays separate', { phone: PHONE, mobile: PHONE, fax: PHONE }, ['phoneMobile', 'fax'], 0],
    ['empty values', { email: ' ', phone: '', whatsapp: '' }, [], 0],
  ];

describe('contactRows', () => {
  it.each(whitespaceNumbers)('matches the server identity and merges Unicode spaces: %j', value => {
    expect(canonicalPhone(value, 'DE')).toBe('+491515550199');
    expect(contactRows(operator({ mobile: value, whatsapp: '0151 5550199' }))).toEqual([
      expect.objectContaining({ kind: 'mobile', whatsappHref: 'https://wa.me/491515550199' }),
    ]);
  });

  it.each(cases)('%s', (_name, values, labels, icons) => {
    const rows = contactRows(operator(values));

    expect(rows.map(row => row.label)).toEqual(labels);
    expect(rows.filter(row => row.whatsappHref !== null)).toHaveLength(icons);
  });

  it('puts tel on the number and wa.me on the separate icon', () => {
    const rows = contactRows(operator({ mobile: '0151 5550102', whatsapp: '0049 151 5550102' }));

    expect(rows).toEqual([
      {
        kind: 'mobile',
        label: 'mobile',
        value: '0151 5550102',
        href: 'tel:+491515550102',
        whatsappHref: 'https://wa.me/491515550102',
      },
    ]);
    expect(contactRows(operator({ whatsapp: MOBILE }))[0]?.href).toBe('https://wa.me/491515550102');
  });

  it('uses the configured country and leaves an unknown national format separate', () => {
    expect(contactRows(operator({ phone: '0221 4710101', mobile: PHONE }, 'DE'))).toHaveLength(1);
    expect(contactRows(operator({ phone: '0221 4710101', mobile: PHONE }, 'FR'))).toHaveLength(2);
    expect(contactRows(operator({ phone: '0221 4710101', mobile: PHONE }, 'ZZ'))).toHaveLength(2);
  });

  it('selects only public fields, ignores malformed masking and leaves stored data untouched', () => {
    const source = {
      ...operator({ email: 'public@example.org' }),
      contactRecipients: ['private@example.org'],
      fromAddress: 'smtp@example.org',
    };
    const before = JSON.stringify(source);
    const rows = contactRows(source);

    expect(rows.map(row => row.value)).toEqual(['public@example.org']);
    expect(JSON.stringify(rows)).not.toMatch(
      /private@example|smtp@example|contactRecipients|fromAddress/,
    );
    expect(JSON.stringify(source)).toBe(before);
    expect(
      contactRows({ ...source, contacts: { phone: { kind: 'phone', parts: ['%invalid%'] } } }),
    ).toEqual([]);
  });
});
