import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type OperatorPublic, maskContact } from '@basic/api';
import { type Locale } from '@basic/i18n';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { RichText } from './rich-text';

const MOBILE = '+49 151 5550199';
const OTHER = '+49 151 5550143';
const marker = (kind: string): string => `<span class="bx-contact" data-kind="${kind}"></span>`;
const SEPARATE_TABLE = `<table><tbody>
  <tr><td>Mobiltelefon</td><td>${marker('mobile')}</td></tr>
  <tr><td>WhatsApp</td><td>${marker('whatsapp')}</td></tr>
  </tbody></table>`;
// The API has already merged equal numbers; no browser-side row removal is allowed.
const TABLE = `<table><tbody><tr><td>Mobiltelefon</td><td>
  <span class="bx-contact" data-kind="mobile" data-whatsapp="true"></span>
  </td></tr></tbody></table>`;

@Component({ imports: [RichText], template: '<bx-rich-text [html]="html()" />' })
class Host {
  public readonly html = signal(TABLE);
}

declare const globalThis: { ngServerMode?: boolean };

async function render(
  whatsapp: string,
  html = TABLE,
  locale: Locale = 'de',
): Promise<{
  root: HTMLElement;
  update: (html: string) => Promise<void>;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: PLATFORM_ID, useValue: globalThis.ngServerMode ? 'server' : 'browser' },
    ],
  });
  await useLanguage(locale);
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.html.set(html);
  await settle(fixture);
  const http = TestBed.inject(HttpTestingController);
  const operator: OperatorPublic = {
    legalName: 'Example',
    tradeName: null,
    contacts: {
      mobile: maskContact('mobile', MOBILE),
      whatsapp: maskContact('whatsapp', whatsapp),
    },
  };
  http.expectOne('/api/operator').flush(operator);
  await settle(fixture);
  await settle(fixture);
  http.verify();
  return {
    root: fixture.nativeElement as HTMLElement,
    update: async value => {
      fixture.componentInstance.html.set(value);
      await settle(fixture);
      await settle(fixture);
    },
  };
}

describe('legal contact table rendering', () => {
  it.each([
    ['de', ['Mobiltelefon', 'Handy'], 'Handy'],
    ['en', ['Mobile'], 'Mobile'],
    ['pl', ['Telefon komórkowy', 'Komórka'], 'Komórka'],
    ['fr', ['Téléphone mobile', 'Portable'], 'Portable'],
    ['es', ['Móvil'], 'Móvil'],
    ['nl', ['Mobiel'], 'Mobiel'],
    ['it', ['Cellulare'], 'Cellulare'],
  ] as const)(
    'normalizes only plain default mobile labels in %s',
    async (locale, defaults, expected) => {
      const table = (label: string): string => TABLE.replace('Mobiltelefon', label);
      const { root, update } = await render(MOBILE, table(defaults[0]), locale);
      for (const label of defaults) {
        await update(table(label));
        expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
        expect(find(root, 'tr td').textContent).toBe(expected);
        expect(find(root, 'a.chat').getAttribute('href')).toBe('https://wa.me/491515550199');
      }
    },
  );

  it.each(['Mobile (emergencies only)', 'Handy (Notfälle)', 'On-call team'])(
    'preserves the operator mobile label "%s" while appending the WhatsApp icon',
    async label => {
      const { root } = await render(MOBILE, TABLE.replace('Mobiltelefon', label));
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(find(root, 'tr td').textContent).toBe(label);
      expect(find(root, 'a.value').getAttribute('href')).toBe('tel:+491515550199');
      expect(find(root, 'a.chat').getAttribute('href')).toBe('https://wa.me/491515550199');
    },
  );

  it.each(['WhatsApp (nur Text)', 'WhatsApp, if offered', '<strong>WhatsApp</strong>'])(
    'retains a WhatsApp row with its own label "%s" even for equivalent numbers',
    async label => {
      const { root } = await render(
        '0049 151 5550199',
        SEPARATE_TABLE.replace('>WhatsApp<', `>${label}<`),
      );
      expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
      expect(find(root, 'tr:last-child td').innerHTML).toBe(label);
      expect(find(root, 'tr:last-child a').getAttribute('href')).toBe('https://wa.me/491515550199');
    },
  );

  it('preserves formatting in a qualified mobile label when merging', async () => {
    const label = '<strong>Mobile</strong> (emergencies only)';
    const { root } = await render(MOBILE, TABLE.replace('Mobiltelefon', label));
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(find(root, 'tr td').innerHTML).toBe(label);
    expect(root.querySelectorAll('a.chat')).toHaveLength(1);
  });

  it('merges equivalent numbers into the Handy row with distinct telephone and WhatsApp targets', async () => {
    const { root, update } = await render('0049 151 5550199');
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(find(root, 'tr td').textContent).toBe('Handy');
    expect(find(root, 'a.value').textContent).toBe(MOBILE);
    expect(find(root, 'a.value').getAttribute('href')).toBe('tel:+491515550199');
    expect(find(root, 'a.value').getAttribute('aria-label')).toBe(`Handy ${MOBILE} anrufen`);
    expect(find(root, 'a.chat').getAttribute('href')).toBe('https://wa.me/491515550199');
    expect(find(root, 'a.chat').getAttribute('aria-label')).toBe('WhatsApp-Chat öffnen');
    expect(root.querySelectorAll('bx-icon')).toHaveLength(1);
    expect(root.querySelectorAll('noscript')).toHaveLength(1);

    await update(`<h2>Updated</h2>${TABLE}`);
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelectorAll('a.chat')).toHaveLength(1);
  });

  it('keeps a different WhatsApp number in its own row', async () => {
    const { root } = await render(OTHER, SEPARATE_TABLE);
    expect(
      Array.from(root.querySelectorAll('tr > td:first-child'), cell => cell.textContent),
    ).toEqual(['Handy', 'WhatsApp']);
    expect(Array.from(root.querySelectorAll('td a'), link => link.getAttribute('href'))).toEqual([
      'tel:+491515550199',
      'tel:+491515550143',
      'https://wa.me/491515550143',
    ]);
  });

  it('leaves editorial prose and rows with other disclosures intact', async () => {
    const html = `<p>${marker('mobile')} or ${marker('whatsapp')}</p>
      <table><tbody><tr><td>Handy</td><td>${marker('mobile')} extension</td></tr>
      <tr><td>WhatsApp</td><td>${marker('whatsapp')}</td></tr></tbody></table>`;
    const { root } = await render(MOBILE, html);
    expect(root.querySelectorAll('bx-public-contacts')).toHaveLength(0);
    expect(root.querySelectorAll('bx-contact-link')).toHaveLength(4);
    expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(root.textContent).toContain('extension');
  });

  it('renders the final merged row and inert icon on the server without decoded values', async () => {
    globalThis.ngServerMode = true;
    try {
      const { root } = await render(MOBILE);
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(root.querySelectorAll('bx-public-contacts')).toHaveLength(1);
      expect(root.querySelectorAll('bx-icon')).toHaveLength(1);
      expect(find(root, '.chat').getAttribute('aria-hidden')).toBe('true');
      expect(root.querySelector('bx-public-contacts .value')).toBeNull();
      expect(find(root, 'bx-public-contacts').textContent?.trim()).toBe('');
      expect(root.querySelector('bx-public-contacts a')).toBeNull();
      expect(root.innerHTML).not.toMatch(/5550199|mailto:|tel:|wa\.me/);
      expect(root.querySelector('noscript')).not.toBeNull();
    } finally {
      delete globalThis.ngServerMode;
    }
  });
});
