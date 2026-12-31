import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type OperatorPublic, PublicModuleState, maskContact } from '@basic/api';
import { ICON_PATHS } from '@basic/components';
import { of } from 'rxjs';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { OperatorBlock } from './operator-block';

const FULL: OperatorPublic = {
  legalName: 'Ada Studio GmbH',
  tradeName: 'Ada Studio',
  contactPerson: 'Alex Demo',
  responsiblePerson: 'Sam Editor',
  address: {
    street: 'Meßweg',
    houseNumber: '7',
    addressSuffix: null,
    postalCode: '41542',
    city: 'Dormagen',
    region: null,
    countryCode: 'DE',
  },
  website: 'https://example.org/',
  contacts: {
    email: maskContact('email', 'info@example.com'),
    phone: maskContact('phone', '+49 221 4710142'),
    whatsapp: maskContact('whatsapp', '+49 151 5550143'),
  },
};

interface Rendered {
  fixture: ComponentFixture<OperatorBlock>;
  http: HttpTestingController;
  root: HTMLElement;
}

async function render(
  answer: (request: ReturnType<HttpTestingController['expectOne']>) => void,
  options: { columns?: boolean; contactLabels?: 'text' | 'icons'; muted?: boolean } = {},
  active = true,
): Promise<Rendered> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withFetch()),
      provideHttpClientTesting(),
      provideCoreTexts(),
      { provide: PublicModuleState, useValue: { publicActive: () => of(active) } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(OperatorBlock);
  const http = TestBed.inject(HttpTestingController);
  for (const [key, value] of Object.entries(options)) {
    fixture.componentRef.setInput(key, value);
  }

  fixture.detectChanges();
  answer(http.expectOne('/api/operator'));
  await settle(fixture);
  await settle(fixture);

  return { fixture, http, root: fixture.nativeElement as HTMLElement };
}

const lines = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll('address > p')).map(line => line.textContent.trim());

describe('OperatorBlock', () => {
  it('compiles a single content threshold for the list and keeps the chat beside the value', () => {
    const css = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
        import * as sass from 'sass';
        import postcss from 'postcss';
        import tailwind from '@tailwindcss/postcss';
        for (const path of process.argv.slice(1)) {
          const result = await postcss([tailwind({ optimize: false })])
            .process(sass.compile(path).css, { from: path });
          process.stdout.write(result.css);
        }
      `,
        join(__dirname, 'operator-block.scss'),
        join(__dirname, 'operator-block-columns.scss'),
        join(__dirname, '../public-footer/public-footer.scss'),
      ],
      { encoding: 'utf8' },
    );
    expect(css).toContain('minmax(0, max-content) minmax(0, 1fr)');
    expect(css).toMatch(/\.measure \{[^}]*margin-left: calc/);
    expect(css).toMatch(/\.remaining \{[^}]*100cqi[^}]*container-type: inline-size/);
    for (const selector of ['measure', 'details']) {
      expect(css).toMatch(
        new RegExp(
          '\\.' + selector + ' \\{[^}]*grid-template-columns: max-content minmax\\(0, 1fr\\)',
        ),
      );
    }
    expect(css).toMatch(/\.detail \{[^}]*display: contents/);
    expect(css).toMatch(/dt \{[^}]*justify-self: (?:flex-)?end[^}]*text-align: right/);
    expect(css).toMatch(/\.measured-value \{[^}]*display: flex[^}]*column-gap:/);
    expect(css).toMatch(/dd \{[^}]*column-gap: calc\(var\(--bx-space-unit\) \* 2\)/);
    expect(css).toMatch(/\.chat \{[^}]*height: calc\(var\(--bx-space-unit\) \* 10\)/);
    expect(css).toMatch(/\.chat \{[^}]*align-items: center[^}]*justify-content: flex-start/);
    expect(css).toMatch(/\.chat-space \{[^}]*width: calc\(var\(--bx-space-unit\) \* 6\)/);
    expect(css).toMatch(
      /dd \.chat \{[^}]*flex-grow: 1[^}]*flex-basis: calc\(var\(--bx-space-unit\) \* 6\)/,
    );
    expect(css).toContain('--credit: 1ch');
    const stacked = css.split('@container contact-space (width < calc(1ch - 0.03125rem))')[1] ?? '';
    expect(stacked).toMatch(
      /\.details \{[^}]*grid-template-columns: repeat\(1, minmax\(0, 1fr\)\)/,
    );
    expect(stacked).toMatch(/dt \{[^}]*justify-self: (?:flex-)?start[^}]*text-align: start/);
    expect(stacked).toMatch(/dd \{[^}]*width: 100%/);
    expect(css).toMatch(/dd \{[^}]*flex-wrap: nowrap/);
    expect(css).not.toContain('width < 16rem');
    expect(css).toMatch(/\.main \{[^}]*container-name: public-footer/);
    expect(css).toContain('container-name: contact-space');
    const brand = css.split('@container public-footer (width >= 72rem)')[1] ?? '';
    expect(brand).toMatch(/\.remaining \{[^}]*container-type: normal/);
    expect(brand).toMatch(/\.remaining \{[^}]*display: contents/);
    expect(brand).toMatch(/\.measure \{[^}]*display: none/);
    expect(brand).toMatch(
      /\.details \{[^}]*--footer-details: max-content max-content[^}]*grid-template-columns: var\(--footer-details\)/,
    );
    expect(brand).toMatch(/\.number \{[^}]*white-space: nowrap/);
  });

  it.each(['text', 'icons'] as const)(
    'uses inert sizing text only for text labels (mode %s)',
    async contactLabels => {
      const { root } = await render(request => request.flush(FULL), {
        columns: true,
        contactLabels,
      });
      if (contactLabels === 'icons') {
        expect(root.querySelector('.measure')).toBeNull();
        expect(root.querySelectorAll('.detail dt bx-icon')).toHaveLength(4);
        return;
      }
      const measure = find(root, '.measure[aria-hidden="true"][inert]');
      expect(measure.querySelector('a, button')).toBeNull();
      expect(measure.querySelectorAll('.chat-space')).toHaveLength(1);
      const text = (element: Element): string => element.textContent.replaceAll(/\s/g, '');
      expect(Array.from(measure.children, text)).toEqual(
        Array.from(root.querySelectorAll('.detail'), text),
      );
    },
  );

  it('sizes the brand row even without a chat target and keeps a single accessible list', async () => {
    const { fixture, root } = await render(
      request => request.flush({ ...FULL, contacts: { phone: FULL.contacts.phone } }),
      { columns: true },
    );
    fixture.componentRef.setInput('row', true);
    fixture.componentRef.setInput('brandRow', true);
    await settle(fixture);
    expect(root.querySelectorAll('dl')).toHaveLength(1);
    expect(root.querySelectorAll('.chat, .chat-space')).toHaveLength(0);
    expect(root.querySelectorAll('.measure')).toHaveLength(1);
    expect(find(root, '.contact-fit .measure').textContent).toContain(
      find(root, '.number').textContent.trim(),
    );
  });

  it('bounds address lines and nested contact lists before resolving link percentage widths', () => {
    // JSDOM has no layout engine; release reflow tests exercise long values at 320 px and 200% text.
    const card = readFileSync(join(__dirname, 'operator-block.scss'), 'utf8');
    const columns = readFileSync(join(__dirname, 'operator-block-columns.scss'), 'utf8');
    const hostRules = /:host \{\s*@apply ([^;]+);/.exec(card)?.[1]?.split(/\s+/) ?? [];
    expect(hostRules).toContain('min-w-0');
    expect(hostRules.some(rule => rule.startsWith('max-w-'))).toBe(false);
    for (const selector of ['.card', 'p', '.contacts', 'li', '.link']) {
      const rules =
        new RegExp(`${selector.replaceAll('.', '\\.')} \\{[^@]*@apply ([^;]+);`).exec(card)?.[1] ??
        '';
      expect(rules.split(/\s+/)).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full']));
    }
    expect(card).toMatch(/\.contacts \{\s*@apply [^;]*\bw-full\b/);
    expect(card).not.toMatch(/wrap-break-word|max-sm:wrap-anywhere|overflow-hidden|truncate/);
    expect(columns).toMatch(/\.value \{\s*@apply min-w-0 max-w-full wrap-anywhere;/);
  });

  it.each([15, 16, 17, 18, 24, 64])(
    'measures every phone kind in full at length %i',
    async length => {
      const phone = '+49 151 5550144'.padEnd(length, '1');
      const mobile = '+49 151 5550145'.padEnd(length, '2');
      const whatsapp = '+49 151 5550146'.padEnd(length, '3');
      const fax = '+49 151 5550147'.padEnd(length, '4');
      const { root } = await render(
        request =>
          request.flush({
            ...FULL,
            contacts: {
              email: maskContact('email', 'a@b.de'),
              phone: maskContact('phone', phone),
              mobile: maskContact('mobile', mobile),
              whatsapp: maskContact('whatsapp', whatsapp),
              fax: maskContact('fax', fax),
            },
          }),
        { columns: true },
      );
      for (const selector of ['.value', '.contact-fit .measured-value']) {
        expect(
          Array.from(root.querySelectorAll(selector), link => link.textContent.trim()),
        ).toEqual(['a@b.de', phone, mobile, whatsapp, fax]);
      }
      expect(Array.from(root.querySelectorAll('.number'), link => link.textContent.trim())).toEqual(
        [phone, mobile, whatsapp, fax],
      );
      expect(find(root, '.chat').previousElementSibling?.classList.contains('value')).toBe(true);
    },
  );

  it('marks the muted link style and keeps every href and accessible name', async () => {
    const answer = (request: ReturnType<HttpTestingController['expectOne']>): void =>
      request.flush(FULL);
    const normal = await render(answer, { columns: true });
    const hrefs = (root: HTMLElement): (string | null)[] =>
      Array.from(root.querySelectorAll('a')).map(link => link.getAttribute('href'));
    const names = (root: HTMLElement): (string | null)[] =>
      Array.from(root.querySelectorAll('a')).map(
        link => link.getAttribute('aria-label') ?? link.textContent.trim(),
      );
    expect(normal.root.hasAttribute('data-link-style')).toBe(false);
    const before = { hrefs: hrefs(normal.root), names: names(normal.root) };
    TestBed.resetTestingModule();
    const muted = await render(answer, { columns: true, muted: true });
    expect(muted.root.getAttribute('data-link-style')).toBe('muted');
    expect(
      Array.from(muted.root.querySelectorAll('.value[href^="tel:"]')).map(n =>
        n.getAttribute('href'),
      ),
    ).toEqual(['tel:+492214710142', 'tel:+491515550143']);
    expect(hrefs(muted.root)).toEqual(before.hrefs);
    expect(names(muted.root)).toEqual(before.names);
  });

  it('pairs decorative contact icons with localized kind alternatives and visible linked values', async () => {
    const { root } = await render(
      request =>
        request.flush({
          ...FULL,
          contacts: {
            ...FULL.contacts,
            mobile: maskContact('mobile', '+49 151 5550144'),
            fax: maskContact('fax', '+49 221 4710145'),
          },
        }),
      { columns: true, contactLabels: 'icons' },
    );
    expect(
      Array.from(root.querySelectorAll('dt .contact-label')).map(node => node.textContent),
    ).toEqual(['Website:', 'E-mail:', 'Tel.:', 'Mobile:', 'WhatsApp:', 'Fax:']);
    expect(root.querySelectorAll('dl.details > .detail')).toHaveLength(6);
    expect(
      Array.from(root.querySelectorAll('dt bx-icon svg')).map(node =>
        node.getAttribute('aria-hidden'),
      ),
    ).toEqual(Array(6).fill('true'));
    expect(
      Array.from(root.querySelectorAll('dd > a:first-child')).map(node =>
        node.getAttribute('href'),
      ),
    ).toEqual([
      'https://example.org/',
      'mailto:info@example.com',
      'tel:+492214710142',
      'tel:+491515550144',
      'tel:+491515550143',
      'tel:+492214710145',
    ]);
    expect(find(root, '.chat').getAttribute('href')).toBe('https://wa.me/491515550143');
    expect(root.querySelector('dt [aria-label]')).toBeNull();
  });

  it('draws WhatsApp once per row in the icon presentation, with the chat link keeping its name', async () => {
    const { root } = await render(request => request.flush(FULL), {
      columns: true,
      contactLabels: 'icons',
    });
    const glyphs = (row: Element): string[] =>
      Array.from(row.querySelectorAll('bx-icon path')).map(node => node.getAttribute('d') ?? '');
    const rows = Array.from(root.querySelectorAll('.detail'));

    expect(
      rows.map(row => glyphs(row).filter(path => path === ICON_PATHS.whatsapp).length),
    ).toEqual([0, 0, 0, 1]);
    const whatsapp = find(root, '.detail:last-child');
    expect(glyphs(whatsapp)).toEqual([ICON_PATHS.call, ICON_PATHS.whatsapp]);
    // the phone glyph is the catalogue glyph (outlined, weight 300), not a filled drawing
    expect(ICON_PATHS.call).toMatch(/^M775\.38-140Q669-140/);
    expect(find(whatsapp, '.chat').getAttribute('aria-label')).toBe('Open WhatsApp chat');
  });

  it('keeps the combined phone/mobile alternative and omits empty icon slots', async () => {
    const { fixture, root } = await render(
      request =>
        request.flush({
          ...FULL,
          website: null,
          contacts: {
            phone: maskContact('phone', '+49 221 4710142'),
            mobile: maskContact('mobile', '+49 221 4710142'),
          },
        }),
      { columns: true, contactLabels: 'icons' },
    );
    expect(root.querySelectorAll('dt')).toHaveLength(1);
    expect(find(root, 'dt .contact-label').textContent).toBe('Tel. / Mobile:');
    await useLanguage('de');
    await settle(fixture);
    expect(find(root, 'dt .contact-label').textContent).toBe('Tel. / Handy:');
    TestBed.resetTestingModule();
    const empty = await render(request => request.flush({ legalName: 'Example', contacts: {} }), {
      columns: true,
      contactLabels: 'icons',
    });
    expect(empty.root.querySelector('dt, dd, bx-icon')).toBeNull();
    expect(find(empty.root, '.form-link').getAttribute('href')).toBe('/en/contact#contact-form');
  });

  it('does not decode masked contacts into SSR markup in the icon presentation', async () => {
    const server = globalThis as { ngServerMode?: boolean };
    server.ngServerMode = true;
    try {
      const { root } = await render(request => request.flush(FULL), {
        columns: true,
        contactLabels: 'icons',
      });
      expect(root.innerHTML).not.toMatch(/info@example|mailto:|tel:|wa\.me|555014[23]/);
      expect(root.querySelectorAll('dt')).toHaveLength(1);
      expect(find(root, 'dt .contact-label').textContent).toBe('Website:');
      expect(root.querySelector('noscript')).not.toBeNull();
    } finally {
      delete server.ngServerMode;
    }
  });
  it('shows the complete card: company, person, street, city, website, e-mail, phone, WhatsApp', async () => {
    const { http, root } = await render(request => request.flush(FULL));

    expect(lines(root)).toEqual([
      'Ada Studio',
      'Contact: Sam Editor',
      'Meßweg 7',
      '41542 Dormagen',
      'example.org',
    ]);
    expect(find(root, 'p.website a').getAttribute('href')).toBe('https://example.org/');
    expect(
      Array.from(root.querySelectorAll('ul.contacts a')).map(link => [
        link.getAttribute('href'),
        link.textContent.trim(),
      ]),
    ).toEqual([
      ['mailto:info@example.com', 'info@example.com'],
      ['tel:+492214710142', '+49 221 4710142'],
      ['tel:+491515550143', '+49 151 5550143'],
      ['https://wa.me/491515550143', ''],
    ]);
    expect(find(root, 'ul.contacts').getAttribute('aria-label')).toBe('Contact details');
    expect(find(root, 'ul.contacts').getAttribute('role')).toBe('list');
    expect(root.querySelectorAll('ul.contacts > li')).toHaveLength(3);
    const chat = find(root, 'ul.contacts li:last-child .chat');
    expect(chat.getAttribute('href')).toBe('https://wa.me/491515550143');
    expect(chat.getAttribute('aria-label')).toBe('Open WhatsApp chat');
    expect(chat.querySelector('bx-icon')).not.toBeNull();
    // one request for the block and its three links
    http.verify();
  });

  it.each([null, '', '  '])('shows the legal name when the trade name is %p', async tradeName => {
    const { root } = await render(request => request.flush({ ...FULL, tradeName }));

    expect(find(root, 'p.name').textContent.trim()).toBe('Ada Studio GmbH');
  });

  it('names the contact person when there is no responsible person', async () => {
    const { root } = await render(request => request.flush({ ...FULL, responsiblePerson: null }));

    expect(find(root, 'p.person').textContent.trim()).toBe('Contact: Alex Demo');
  });

  it('omits every empty field instead of showing an empty line', async () => {
    const { root } = await render(request =>
      request.flush({
        legalName: 'Ada Studio GmbH',
        tradeName: null,
        contactPerson: ' ',
        responsiblePerson: null,
        address: { ...FULL.address, street: '', houseNumber: '', postalCode: '', city: '' },
        website: null,
        contacts: {},
      }),
    );

    expect(lines(root)).toEqual(['Ada Studio GmbH']);
    expect(root.querySelector('ul')).toBeNull();
    expect(root.querySelector('noscript')).toBeNull();
  });

  it('keeps the note for visitors without JavaScript when there are contact values', async () => {
    const { root } = await render(request => request.flush(FULL));

    // the text of a noscript element is raw text with scripting on; the markup of the note is what counts
    expect(find(root, 'noscript').innerHTML).toContain('Contact details require JavaScript.');
  });

  it('shows the contact person in every language', async () => {
    const { fixture, root } = await render(request => request.flush(FULL));

    await useLanguage('de');
    await settle(fixture);

    expect(find(root, 'p.person').textContent.trim()).toBe('Ansprechperson: Sam Editor');
    expect(find(root, 'ul.contacts').getAttribute('aria-label')).toBe('Kontaktangaben');
  });

  it.each([404, 500, 0])(
    'shows the neutral line when loading fails with status %i',
    async status => {
      const { root } = await render(request =>
        status === 0
          ? request.error(new ProgressEvent('error'))
          : request.flush(null, { status, statusText: 'Error' }),
      );

      expect(find(root, 'p').textContent.trim()).toBe('Operator details are added here.');
      expect(root.querySelector('address')).toBeNull();
      expect(root.querySelector('bx-contact-link')).toBeNull();
      expect(root.querySelector('noscript')).toBeNull();
    },
  );

  it('shows the neutral line while the operator is loading', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withFetch()),
        provideHttpClientTesting(),
        provideCoreTexts(),
        { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(OperatorBlock);

    await settle(fixture);

    expect(find(fixture.nativeElement as HTMLElement, 'p').textContent.trim()).toBe(
      'Operator details are added here.',
    );
  });
});

it('keeps core operator contacts and removes only the form link while Contact is off', async () => {
  const { root, http } = await render(request => request.flush(FULL), { columns: true }, false);
  expect(root.querySelector('.form-link, noscript a')).toBeNull();
  expect(root.querySelector('bx-public-contacts')).not.toBeNull();
  expect(root.textContent).toContain('Ada Studio');
  expect(root.textContent).toContain('Meßweg 7');
  expect(root.textContent).toContain('41542 Dormagen');
  expect(
    Array.from(root.querySelectorAll('dd > a:first-child'), link => link.getAttribute('href')),
  ).toEqual([
    'https://example.org/',
    'mailto:info@example.com',
    'tel:+492214710142',
    'tel:+491515550143',
  ]);
  http.expectNone('/api/forms/token');
  http.expectNone('/api/contact');
  http.verify();
});
