import { TestBed } from '@angular/core/testing';
import { OperatorApi, type OperatorPublic, maskContact } from '@basic/api';
import { type Locale } from '@basic/i18n';
import { of, throwError } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { PublicContacts } from './public-contacts';

const OPERATOR: OperatorPublic = {
  legalName: 'Example',
  tradeName: null,
  contacts: {
    email: maskContact('email', 'canary-list@example.invalid'),
    phone: maskContact('phone', '+49 221 4710142'),
    mobile: maskContact('mobile', '+49 151 5550199'),
    whatsapp: maskContact('whatsapp', '0049 151 5550199'),
  },
};

declare const globalThis: { ngServerMode?: boolean };

async function render(
  locale: Locale = 'en',
  operator: OperatorPublic | null = OPERATOR,
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      {
        provide: OperatorApi,
        useValue: {
          get: () =>
            operator === null ? throwError(() => new Error('unavailable')) : of(operator),
        },
      },
    ],
  });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(PublicContacts);
  await settle(fixture);
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

describe('PublicContacts', () => {
  it('keeps masked values and contact URLs out of server HTML', async () => {
    globalThis.ngServerMode = true;
    try {
      const root = await render();
      expect(root.querySelector('a')).toBeNull();
      expect(root.textContent.trim()).toBe('');
      expect(root.innerHTML).not.toMatch(/canary-list|@|mailto:|tel:|wa\.me|5550199/);
      for (const contact of Object.values(OPERATOR.contacts)) {
        for (const part of contact.parts) expect(root.innerHTML).not.toContain(part);
      }
    } finally {
      delete globalThis.ngServerMode;
    }
  });

  it('links every channel after hydration and attaches WhatsApp once to the mobile number', async () => {
    const root = await render();
    expect(Array.from(root.querySelectorAll('dt'), node => node.textContent)).toEqual([
      'E-mail:',
      'Tel.:',
      'Mobile:',
    ]);
    expect(Array.from(root.querySelectorAll('a'), node => node.getAttribute('href'))).toEqual([
      'mailto:canary-list@example.invalid',
      'tel:+492214710142',
      'tel:+491515550199',
      'https://wa.me/491515550199',
    ]);
    expect(find(root, '.chat').getAttribute('aria-label')).toBe('Open WhatsApp chat');
    expect(find(root, '.chat').previousElementSibling?.textContent).toBe('+49 151 5550199');
  });

  it.each([
    ['de', 'Handy:', 'Handy +49 151 5550199 anrufen'],
    ['en', 'Mobile:', 'Call mobile +49 151 5550199'],
    ['fr', 'Portable :', 'Appeler le portable +49 151 5550199'],
    ['pl', 'Komórka:', 'Zadzwoń na komórkę +49 151 5550199'],
    ['es', 'Móvil:', 'Llamar al móvil +49 151 5550199'],
    ['nl', 'Mobiel:', 'Mobiel +49 151 5550199 bellen'],
    ['it', 'Cellulare:', 'Chiama il cellulare +49 151 5550199'],
  ] as const)('uses the consistent mobile label in %s', async (locale, label, name) => {
    const root = await render(locale);
    expect(find(root, '.detail:last-child dt').textContent).toBe(label);
    expect(find(root, 'a[href^="tel:+49151"]').getAttribute('aria-label')).toBe(name);
  });

  it.each([null, { ...OPERATOR, contacts: {} }])(
    'omits empty and unavailable contact lists',
    async operator => {
      const root = await render('en', operator);
      expect(root.querySelector('dl, a')).toBeNull();
    },
  );
});
