import { maskedParts } from './contact-mask';

const footer = (inner: string): string =>
  `<bx-public-footer><bx-operator-block></bx-operator-block>${inner}</bx-public-footer>`;

describe('SSR contact masking', () => {
  it('passes the geometry of an inline icon', () => {
    const parts = maskedParts(
      footer('<svg viewBox="0 -960 960 960"><path d="M479.23-100 Q400 200 300.5-120 Z"/></svg>'),
    );
    expect(parts.every(part => part.phone === undefined)).toBe(true);
  });

  it.each([
    '<svg viewBox="0 0 24 24" aria-label="+49 221 4710456"></svg>',
    '<svg viewBox="0 0 24 24"><text>+49 221 4710456</text></svg>',
  ])('still finds a phone number in %s', icon => {
    expect(maskedParts(footer(icon))[0]?.phone).toBe('49 221 4710456');
  });

  it('checks footer, transfer state and metadata for addresses and links', () => {
    const parts = maskedParts(
      footer('<a href="mailto:public@example.invalid">Mail</a>') +
        '<meta name="description" content="tel:+49 221 4710456">' +
        '<script id="ng-state">{"cache":{"email":"private@example.invalid"}}</script>',
    );
    expect(parts).toEqual([
      { name: 'footer', email: 'public@example.invalid', phone: undefined, scheme: 'mailto:' },
      {
        name: 'transfer state',
        email: 'private@example.invalid',
        phone: undefined,
        scheme: undefined,
      },
      { name: 'meta', email: undefined, phone: '49 221 4710456', scheme: 'tel:' },
    ]);
  });

  it('distinguishes the Acme fixture collision from an exposed phone in transfer state', () => {
    const scan = (registerNumber: string, phone?: string): string | undefined => {
      const operator = { details: { registerNumber }, contacts: { phone } };
      const state = JSON.stringify({ cache: { b: operator } });
      return maskedParts(`<script id="ng-state">${state}</script>`).find(
        part => part.name === 'transfer state',
      )?.phone;
    };
    expect(scan('HRB 000000')).toBe('000000');
    expect(scan('HRB 12345')).toBeUndefined();
    expect(scan('HRB 12345', '+49 221 4710000')).toBe('49 221 4710000');
  });

  it('ignores hydration ids, dates and form-token metadata', () => {
    const html =
      footer('<span _ngcontent-ng-c2323266181="">2026-11-03T10:00:00+00:00</span>') +
      '<script id="ng-state">{"__nghData__":[12345678],"cache":{"ts0":1793780000,"ts":1793780000,"nonce":"12345678","sig":"87654321"}}</script>';
    expect(maskedParts(html).every(part => part.phone === undefined)).toBe(true);
  });
});
