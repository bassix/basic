import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type ContactKind, OperatorApi, type OperatorPublic, maskContact } from '@basic/api';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { type Observable, of, throwError } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { ContactLink, contactHref, contactText, dialDigits } from './contact-link';

const VALUES: Record<Exclude<ContactKind, 'fax'>, string> = {
  email: 'info@example.com',
  phone: '+49  221 4710142',
  mobile: '0049 151 5550199',
  whatsapp: '+49 151 5550143',
};
const OPERATOR: OperatorPublic = {
  legalName: 'Ada Studio GmbH',
  tradeName: null,
  contacts: {
    email: maskContact('email', VALUES.email),
    phone: maskContact('phone', VALUES.phone),
    mobile: maskContact('mobile', VALUES.mobile),
    whatsapp: maskContact('whatsapp', VALUES.whatsapp),
  },
};

@Component({
  imports: [ContactLink],
  template: `<bx-contact-link [kind]="kind()" [linkStyle]="linkStyle()" />`,
})
class Host {
  public readonly kind = signal<ContactKind>('email');
  public readonly linkStyle = signal<'default' | 'plain'>('default');
}

declare const globalThis: { ngServerMode?: boolean };

async function render(
  kind: ContactKind,
  operator: Observable<OperatorPublic> = of(OPERATOR),
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement; calls: () => number }> {
  let calls = 0;

  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      {
        provide: OperatorApi,
        useValue: {
          get: (): Observable<OperatorPublic> => {
            calls += 1;

            return operator;
          },
        },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.kind.set(kind);
  await settle(fixture);
  await settle(fixture);

  return { fixture, root: fixture.nativeElement as HTMLElement, calls: () => calls };
}

describe('ContactLink on the server', () => {
  afterEach(() => {
    delete globalThis.ngServerMode;
  });

  it('renders the empty element with its kind: no value, no link, no encoded part', async () => {
    globalThis.ngServerMode = true;
    const { root } = await render('email');
    const host = find(root, 'bx-contact-link');

    expect(host.getAttribute('data-kind')).toBe('email');
    expect(host.querySelector('a')).toBeNull();
    expect(host.textContent.trim()).toBe('');
    expect(root.innerHTML).not.toMatch(/@|mailto:|tel:|wa\.me|5550/);

    for (const part of OPERATOR.contacts.email?.parts ?? []) {
      expect(root.innerHTML).not.toContain(part);
    }
  });
});

describe('ContactLink after hydration', () => {
  it('keeps the existing decoration class for the default style', async () => {
    const { root } = await render('email');

    expect(find(root, 'a').className).toBe('link');
  });

  it('switches the plain decoration class on and off without changing the contact target', async () => {
    const { fixture, root } = await render('email');

    fixture.componentInstance.linkStyle.set('plain');
    await settle(fixture);

    expect(find(root, 'a').className).toBe('link plain');
    expect(find(root, 'a').getAttribute('href')).toBe('mailto:info@example.com');

    fixture.componentInstance.linkStyle.set('default');
    await settle(fixture);

    expect(find(root, 'a').className).toBe('link');
  });

  it('decodes the e-mail address and shows it as a mailto link with a complete name, without a click', async () => {
    const { root, calls } = await render('email');
    const link = find<HTMLAnchorElement>(root, 'bx-contact-link a');

    expect(link.getAttribute('href')).toBe('mailto:info@example.com');
    expect(link.textContent.trim()).toBe('info@example.com');
    expect(link.getAttribute('aria-label')).toBe('Send e-mail to info@example.com');
    expect(root.querySelector('button')).toBeNull();
    expect(calls()).toBe(1);
  });

  it.each([
    ['phone', 'tel:+492214710142', '+49 221 4710142', 'Call +49 221 4710142'],
    ['mobile', 'tel:+491515550199', '0049 151 5550199', 'Call mobile 0049 151 5550199'],
    [
      'whatsapp',
      'https://wa.me/491515550143',
      '+49 151 5550143',
      'Open WhatsApp chat with +49 151 5550143',
    ],
  ] as const)('shows %s with E.164 digits in the href', async (kind, href, text, label) => {
    const { root } = await render(kind);
    const link = find<HTMLAnchorElement>(root, 'bx-contact-link a');

    expect(link.getAttribute('href')).toBe(href);
    expect(link.textContent.trim()).toBe(text);
    expect(link.getAttribute('aria-label')).toBe(label);
  });

  it('puts the WhatsApp icon with the name "WhatsApp" after the number, and no icon on other kinds', async () => {
    const { root } = await render('whatsapp');
    const link = find(root, 'bx-contact-link a');
    const icon = find(link, 'bx-icon svg');

    expect(icon.getAttribute('role')).toBe('img');
    expect(icon.getAttribute('aria-label')).toBe('WhatsApp');
    expect(link.lastElementChild?.localName).toBe('bx-icon');
    expect(link.firstElementChild?.className).toBe('value');
    expect(link.firstElementChild?.textContent).toBe('+49 151 5550143');

    TestBed.resetTestingModule();
    const phone = await render('phone');

    expect(phone.root.querySelector('bx-icon')).toBeNull();
  });

  it('follows a change of the kind', async () => {
    const { fixture, root } = await render('email');

    fixture.componentInstance.kind.set('phone');
    await settle(fixture);

    expect(find(root, 'bx-contact-link').getAttribute('data-kind')).toBe('phone');
    expect(find(root, 'a').getAttribute('href')).toBe('tel:+492214710142');
  });

  it.each([
    ['a kind the operator has not made public', of({ ...OPERATOR, contacts: {} })],
    ['an operator that cannot be loaded', throwError(() => new Error('down'))],
    [
      'a part that is not Base64',
      of({ ...OPERATOR, contacts: { email: { kind: 'email' as const, parts: ['%%%'] } } }),
    ],
  ])('stays empty for %s', async (_case, operator) => {
    const { root } = await render('email', operator);

    expect(root.querySelector('a')).toBeNull();
    expect(find(root, 'bx-contact-link').textContent.trim()).toBe('');
  });

  it('labels the link in the active language', async () => {
    const { fixture, root } = await render('phone');

    await useLanguage('de');
    await settle(fixture);

    expect(find(root, 'a').getAttribute('aria-label')).toBe('+49 221 4710142 anrufen');
  });
});

describe('contact values', () => {
  it('lets a long value shrink and wrap inside the link before the trailing icon moves to another line', () => {
    // JSDOM cannot measure reflow; the layout-shift suite measures this at 320 px with 200% text.
    const scss = readFileSync(join(__dirname, 'contact-link.scss'), 'utf8');
    const host = /:host \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';
    const link = /\.link \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';
    const value = /\.value \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';

    for (const rules of [host, link, value]) {
      expect(rules.split(/\s+/)).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full']));
    }
    expect(link.split(/\s+/)).toContain('flex-wrap');
    expect(value.split(/\s+/)).toContain('wrap-anywhere');
    expect(scss).not.toMatch(/truncate|overflow-hidden|whitespace-nowrap/);
  });

  it('dials a leading plus or 00 as plus and drops every separator', () => {
    expect(dialDigits('+49 (0) 221 / 4710-234')).toBe('+4902214710234');
    expect(dialDigits('0049 221 4710234')).toBe('+492214710234');
    expect(dialDigits('0221 4710234')).toBe('02214710234');
  });

  it('builds mailto, tel and wa.me links', () => {
    expect(contactHref('email', ' info@example.com ')).toBe('mailto:info@example.com');
    expect(contactHref('phone', '+49 (0) 221 / 4710-234')).toBe('tel:+4902214710234');
    expect(contactHref('whatsapp', '+49 (0) 171 234')).toBe('https://wa.me/490171234');
    expect(contactHref('whatsapp', '0049 171 234')).toBe('https://wa.me/49171234');
  });

  it('shows the value as written, with white space collapsed', () => {
    expect(contactText('  +49   221\t4710142 ')).toBe('+49 221 4710142');
  });
});

describe('contact texts', () => {
  const texts = (locale: string): { label: Record<string, string>; noscript: string } =>
    (
      JSON.parse(
        readFileSync(join(__dirname, '..', '..', 'i18n', locale, 'core.json'), 'utf8'),
      ) as { contact: { label: Record<string, string>; noscript: string } }
    ).contact;

  it.each(SUPPORTED_LOCALES)('%s has a label for every kind and the noscript note', locale => {
    for (const kind of ['email', 'phone', 'mobile', 'whatsapp']) {
      expect(texts(locale).label[kind]).toContain('{{value}}');
    }

    expect(texts(locale).noscript.trim().length).toBeGreaterThan(10);
    // The Contact context owns page and summary in its scoped catalogue.
    expect(Object.keys(texts(locale)).sort()).toEqual([
      'attachments',
      'channel',
      'error',
      'form',
      'label',
      'noscript',
      'noscriptLink',
      'thanks',
    ]);
  });

  it.each(SUPPORTED_LOCALES.filter(locale => locale !== 'en'))(
    '%s translates the noscript note',
    locale => {
      expect(texts(locale).noscript).not.toBe(texts('en').noscript);
    },
  );
});
