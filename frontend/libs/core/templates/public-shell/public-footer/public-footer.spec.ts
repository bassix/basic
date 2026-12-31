import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, type EnvironmentProviders, type Provider, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { type AdminMe, type OperatorPublic, SessionApi, SiteApi, maskContact } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { BRAND_CONFIG, ConsentState } from '@basic/components';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { type Observable, of } from 'rxjs';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { DEFAULT_FOOTER_OPTIONS, provideFooterOptions } from '../footer-options';
import { provideHeaderOptions } from '../header-options';
import { navigationLinks } from '../navigation-links';
import { type ShellLink } from '../shell-links';

import { CURRENT_YEAR, PublicFooter } from './public-footer';

const OPERATOR: OperatorPublic = {
  legalName: 'Example GmbH',
  tradeName: 'Example',
  address: {
    street: 'Meßweg',
    houseNumber: '7',
    addressSuffix: null,
    postalCode: '41542',
    city: 'Dormagen',
    region: null,
    countryCode: 'DE',
  },
  contacts: {
    email: maskContact('email', 'public@example.org'),
    mobile: maskContact('mobile', '0151 5550102'),
    whatsapp: maskContact('whatsapp', '+49 151 5550102'),
    fax: maskContact('fax', '+49 221 4710104'),
  },
};
const LEGAL: readonly ShellLink[] = [
  { labelKey: 'shell.legalNotice', path: 'legal-notice' },
  { labelKey: 'shell.privacy', path: 'privacy' },
];
const me = jest.fn<Observable<AdminMe>, []>();

async function render(
  options: {
    permissions?: Observable<AdminMe>;
    operator?: OperatorPublic;
    operatorFailed?: boolean;
    legal?: readonly ShellLink[];
    locale?: (typeof SUPPORTED_LOCALES)[number];
    providers?: (Provider | EnvironmentProviders)[];
  } = {},
): Promise<{ fixture: ComponentFixture<PublicFooter>; root: HTMLElement }> {
  me.mockReturnValue(options.permissions ?? of({ ...FAKE_ADMIN, permissions: [] }));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withFetch()),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', children: [] }]),
      provideCoreTexts(),
      { provide: CURRENT_YEAR, useValue: 2031 },
      ...(options.providers ?? []),
      {
        provide: SiteApi,
        useValue: { get: () => of({ modules: ['contact'], account: { headerLink: false } }) },
      },
      {
        provide: SessionApi,
        useValue: { me, get: () => of({ authenticated: false }), logout: () => of(undefined) },
      },
    ],
  });
  await useLanguage(options.locale ?? 'de');
  const fixture = TestBed.createComponent(PublicFooter);

  fixture.componentRef.setInput('siteName', 'Example');
  fixture.componentRef.setInput('locale', options.locale ?? 'de');
  fixture.componentRef.setInput('legalLinks', options.legal ?? LEGAL);
  fixture.detectChanges();
  const requested = TestBed.inject(HttpTestingController).expectOne('/api/operator');
  expect((fixture.nativeElement as HTMLElement).querySelector('bx-developer-credit')).toBeNull();
  if (options.operatorFailed) {
    requested.flush({}, { status: 503, statusText: 'Unavailable' });
  } else {
    requested.flush(options.operator ?? OPERATOR);
  }
  await settle(fixture);
  await settle(fixture);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

@Component({ selector: 'bx-test-slot', template: 'Slot component' })
class SlotComponent {}

afterEach(() => jest.clearAllMocks());

describe('PublicFooter options', () => {
  it.each(['bar', 'brand'] as const)(
    'renders no language list or empty settings/brand row for one language in the %s',
    async languagePlacement => {
      const locales = [...SUPPORTED_LOCALES];
      const defaultLocale = DEFAULT_LOCALE;
      try {
        defineLocales({ locales: ['de'], defaultLocale: 'de' });
        const { root } = await render({
          providers: [
            provideHeaderOptions({ appearance: false }),
            provideFooterOptions({ languagePlacement }),
          ],
        });
        expect(root.querySelector('bx-language-switch, .settings, .brand-row')).toBeNull();
        expect(root.querySelectorAll('.legal-column a')).toHaveLength(2);
      } finally {
        defineLocales({ locales, defaultLocale });
      }
    },
  );

  it('has no extra slot by default and keeps the legal links', async () => {
    // pinned to the starter options, so a build-out that fills SITE_FOOTER (quick links) keeps this guard valid
    const { fixture, root } = await render({
      providers: [provideFooterOptions(DEFAULT_FOOTER_OPTIONS)],
    });

    fixture.componentRef.setInput('navigationItems', [{ label: 'A', href: '/de/a' }]);
    await settle(fixture);
    expect(find(root, 'footer .main > bx-navigation').getAttribute('orientation')).toBe('side');

    expect(root.querySelector('.claim, .bottom, .quick-column')).toBeNull();
    expect(root.querySelectorAll('.legal-column a')).toHaveLength(2);
    expect(find(root, '.settings bx-language-switch').hasAttribute('plain')).toBe(true);
    expect(root.querySelector('bx-operator-block[data-count]')).toBeNull();
    expect(root.querySelector('bx-operator-block.row, bx-operator-block.icon-labels')).toBeNull();
    expect(root.classList.contains('compact-bar')).toBe(false);
  });

  it.each(
    (['above', 'row'] as const).flatMap(brand =>
      [true, false].map(present => ({ brand, present })),
    ),
  )(
    'moves only a present claim across md with brand $brand, present=$present',
    async ({ brand, present }) => {
      const oldMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
      const oldMd = document.documentElement.style.getPropertyValue('--bx-breakpoint-md');
      let update = (): void => undefined;
      const query = {
        matches: true,
        addEventListener: jest.fn((_type: string, listener: () => void) => {
          update = listener;
        }),
        removeEventListener: jest.fn(),
      };
      const matchMedia = jest.fn(() => query);
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia });
      document.documentElement.style.setProperty('--bx-breakpoint-md', '48rem');
      try {
        const { fixture, root } = await render({
          providers: [
            provideFooterOptions({
              brand,
              columns: 'row',
              logo: 'mark',
              claim: present ? SlotComponent : null,
              claimPosition: 'after-columns',
            }),
          ],
        });
        expect(matchMedia).toHaveBeenCalledWith('(width < 48rem)');
        const columns = find(root, 'bx-operator-block');
        const expectClaim = (afterColumns: boolean): void => {
          expect(root.querySelectorAll('bx-test-slot')).toHaveLength(present ? 1 : 0);
          expect(root.querySelectorAll('.brand-row')).toHaveLength(present && afterColumns ? 2 : 1);
          expect(root.querySelectorAll('.brand-row:has(> .claim)')).toHaveLength(present ? 1 : 0);
          if (present) {
            const claim = find(root, '.claim');
            const before = afterColumns ? columns : claim;
            const after = afterColumns ? claim : columns;
            expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
              Node.DOCUMENT_POSITION_FOLLOWING,
            );
          } else {
            expect(root.querySelector('.claim')).toBeNull();
          }
        };
        expectClaim(true);
        expect(root.querySelector('.brand-grid .claim')).toBeNull();

        query.matches = false;
        update();
        await settle(fixture);
        expectClaim(false);

        query.matches = true;
        update();
        await settle(fixture);
        expectClaim(true);
        fixture.destroy();
        expect(query.removeEventListener).toHaveBeenCalledWith('change', update);
      } finally {
        document.documentElement.style.setProperty('--bx-breakpoint-md', oldMd);
        if (oldMatchMedia) Object.defineProperty(window, 'matchMedia', oldMatchMedia);
        else Reflect.deleteProperty(window, 'matchMedia');
      }
    },
  );

  it.each([
    { hidden: ['operator', 'contact', 'quick'] as const, quick: [], count: 1 },
    { hidden: ['operator'] as const, quick: [], count: 2 },
    { hidden: [] as const, quick: [], count: 3 },
    { hidden: [] as const, quick: [{ labelKey: 'shell.home', path: '' }], count: 4 },
  ])(
    'resolves $count row columns in DOM order without absent quick-link slots',
    async ({ hidden, quick, count }) => {
      const { root } = await render({
        providers: [
          provideFooterOptions({
            columns: 'row',
            hideColumns: hidden,
            quickLinks: quick,
            columnOrder: ['legal', 'quick'],
          }),
        ],
      });
      const block = find(root, 'bx-operator-block');
      expect(block.classList).toContain('row');
      expect(block.getAttribute('data-count')).toBe(String(count));
      expect(Array.from(block.children).map(node => node.getAttribute('data-pos'))).toEqual(
        Array.from({ length: count }, (_, index) => String(index + 1)),
      );
      expect(block.firstElementChild?.querySelector('a')?.getAttribute('href')).toBe(
        '/de/impressum',
      );
      expect(root.querySelectorAll('.quick-column')).toHaveLength(quick.length);
      const lists = Array.from(root.querySelectorAll('ul.legal-links'));
      expect(lists).toHaveLength(quick.length + 1);
      expect(lists.map(list => list.getAttribute('role'))).toEqual(lists.map(() => 'list'));
      expect(lists.map(list => list.querySelectorAll(':scope > li').length)).toEqual(
        quick.length ? [2, 1] : [2],
      );
    },
  );

  it.each([
    ['default', 'band-dark', 'brand', 'plain', false, false],
    ['surface', 'dark', 'brand', 'inline', false, false],
    ['band-dark', 'dark', 'brand', 'inline', true, false],
    ['band-dark', 'dark', 'bar', 'plain', false, true],
    ['band-dark', 'default', 'bar', 'inline', true, false],
    ['surface', 'band-dark', 'bar', 'inline', true, false],
  ] as const)(
    'uses the language location surface for %s / %s / %s / %s',
    async (surface, bar, languagePlacement, languageSwitch, dark, inverse) => {
      const { fixture, root } = await render({
        providers: [
          provideHeaderOptions({ languageOrder: ['de', 'en', 'fr'] }),
          provideFooterOptions({ surface, bar, languagePlacement, languageSwitch }),
        ],
      });
      fixture.componentRef.setInput('navigationItems', [{ label: 'A', href: '/de/a' }]);
      await settle(fixture);
      expect(root.getAttribute('data-footer-surface')).toBe(surface);
      expect(find(root, '.main').getAttribute('data-surface')).toBe(
        surface === 'band-dark' ? 'band-dark' : null,
      );
      expect(root.getAttribute('data-bar')).toBe(bar);
      expect(root.querySelectorAll('bx-language-switch')).toHaveLength(1);
      const languages = find(root, 'bx-language-switch');
      const list = find(languages, 'ul');
      expect(list.classList.contains(languageSwitch)).toBe(true);
      expect(list.classList.contains('band-dark')).toBe(dark);
      expect(list.classList.contains('inverse')).toBe(inverse);
      expect(find(languages, 'a[aria-current="true"]').getAttribute('hreflang')).toBe('de');
      expect(
        Array.from(languages.querySelectorAll('a'))
          .slice(0, 3)
          .map(a => a.hreflang),
      ).toEqual(['de', 'en', 'fr']);
      expect(languages.closest('.brand-row') !== null).toBe(languagePlacement === 'brand');
      expect(root.querySelectorAll('.settings bx-appearance-menu')).toHaveLength(
        bar === 'default' ? 1 : 0,
      );
      if (languagePlacement === 'brand') {
        expect(find(root, '.main').firstElementChild?.classList).toContain('brand-row');
        expect(find(root, '.brand-row').nextElementSibling?.tagName).toBe('BX-NAVIGATION');
        expect(root.querySelector('.brand-row bx-logo, .brand-row .claim')).toBeNull();
      }
    },
  );

  it('places brand languages after the logo and claim, and forwards icon contact labels', async () => {
    const { root } = await render({
      providers: [
        provideFooterOptions({
          logo: 'full',
          claim: 'shell.home',
          languagePlacement: 'brand',
          contactLabels: 'icons',
        }),
      ],
    });
    expect(Array.from(find(root, '.brand-row').children).map(node => node.tagName)).toEqual([
      'BX-LOGO',
      'P',
      'BX-LANGUAGE-SWITCH',
    ]);
    expect(find(root, 'bx-operator-block').classList).toContain('icon-labels');
    expect(find(root, 'dt .contact-label').textContent).toBe('E-Mail:');
    expect(find(root, 'dd .value').textContent).toBe('public@example.org');
  });

  it('skips absent quick/legal/contact details while retaining the available contact-form column', async () => {
    const { root } = await render({
      operator: { legalName: 'Example', tradeName: null, contacts: {} },
      legal: [],
      providers: [
        provideFooterOptions({
          columns: 'row',
          hideColumns: ['operator'],
          contactLabels: 'icons',
          quickLinks: [{ page: 'missing' }],
        }),
      ],
    });
    expect(find(root, 'bx-operator-block').getAttribute('data-count')).toBe('1');
    expect(root.querySelector('.legal-column, .operator-column, dt, dd, .chat')).toBeNull();
    expect(find(root, '.contact-column .form-link').getAttribute('href')).toBe(
      '/de/kontakt#contact-form',
    );
  });

  it('adds no brand or link style marks by default', async () => {
    const { root } = await render();
    expect(root.hasAttribute('data-brand')).toBe(false);
    expect(root.hasAttribute('data-link-style')).toBe(false);
    expect(root.querySelector('.brand-grid, .columns-region, .brand-in-row')).toBeNull();
    expect(find(root, 'bx-operator-block').hasAttribute('data-link-style')).toBe(false);
  });

  it('marks brand row only together with columns row and keeps the DOM order logo, claim, language, columns', async () => {
    const own = { logo: 'full', claim: 'shell.home', languagePlacement: 'brand' } as const;
    const plain = await render({ providers: [provideFooterOptions({ ...own, brand: 'row' })] });
    expect(plain.root.hasAttribute('data-brand')).toBe(false);
    expect(plain.root.querySelector('.brand-grid')).toBeNull();
    TestBed.resetTestingModule();
    const { root } = await render({
      providers: [provideFooterOptions({ ...own, columns: 'row', brand: 'row' })],
    });
    expect(root.getAttribute('data-brand')).toBe('row');
    const grid = find(root, '.brand-grid');
    expect(root.style.getPropertyValue('--footer-brand-cols')).toBe(
      'auto minmax(min-content, max-content) minmax(min-content, max-content)',
    );
    expect(root.style.getPropertyValue('--footer-brand-region')).toBe('2');
    expect(root.style.getPropertyValue('--footer-brand-claim')).toBe('3');
    expect(
      Array.from(
        grid.querySelectorAll('bx-logo, .claim, bx-language-switch, bx-operator-block'),
      ).map(node => (node.tagName === 'P' ? 'claim' : node.tagName.toLowerCase())),
    ).toEqual(['bx-logo', 'claim', 'bx-language-switch', 'bx-operator-block']);
  });

  it('reaches the footer headings and the operator block with linkStyle muted', async () => {
    const { root } = await render({
      providers: [provideFooterOptions({ columns: 'row', linkStyle: 'muted' })],
    });
    expect(root.getAttribute('data-link-style')).toBe('muted');
    expect(find(root, 'bx-operator-block').getAttribute('data-link-style')).toBe('muted');
  });

  it.each([
    ['default', 'compact', false, true],
    ['compact', 'default', true, false],
    ['compact', 'compact', true, true],
  ] as const)(
    'keeps column and bar density independent: %s / %s',
    async (density, barDensity, main, bar) => {
      const { root } = await render({ providers: [provideFooterOptions({ density, barDensity })] });
      expect(root.classList.contains('compact')).toBe(main);
      expect(root.classList.contains('compact-bar')).toBe(bar);
      expect(find(root, 'bx-operator-block').classList.contains('compact')).toBe(main);
    },
  );

  it.each([false, true])(
    'uses the full brand fallback for a missing compact variant; locale override %s',
    async override => {
      const { root } = await render({
        providers: [
          {
            provide: BRAND_CONFIG,
            useValue: { logo: { full: { light: 'full.svg', width: 200, height: 40 } }, icons: {} },
          },
          provideHeaderOptions(
            override ? { logoByLocale: { de: { light: 'de.svg', width: 180, height: 40 } } } : {},
          ),
          provideFooterOptions({ logo: 'full', logoCompact: 'mark' }),
        ],
      });
      expect(find(root, '.brand-row img').getAttribute('src')).toBe(
        `assets/brand/${override ? 'de' : 'full'}.svg`,
      );
      expect(root.querySelectorAll('.brand-row source[media="(width < 40rem)"]')).toHaveLength(
        override ? 0 : 1,
      );
      if (!override) {
        expect(find(root, '.brand-row source').getAttribute('srcset')).toBe(
          'assets/brand/full.svg',
        );
      }
    },
  );

  it('selects the compact brand artwork below sm, and requires an enabled logo', async () => {
    const { root } = await render({
      providers: [provideFooterOptions({ logo: 'full', logoCompact: 'mark' })],
    });
    expect(find(root, '.brand-row svg.compact').getAttribute('viewBox')).toBe('118 336 403 306');
    expect(find(root, '.brand-row svg.regular').getAttribute('viewBox')).toBe('118 336 1300 306');
    TestBed.resetTestingModule();
    expect(
      (
        await render({ providers: [provideFooterOptions({ logoCompact: 'mark' })] })
      ).root.querySelector('.brand-row'),
    ).toBeNull();
  });

  it('shows a quick-links column with route keys that follow the language, before the legal links', async () => {
    const { root } = await render({
      providers: [
        provideFooterOptions({ quickLinks: [{ labelKey: 'shell.contact', path: 'contact' }] }),
      ],
    });
    const column = find(root, '.quick-column');

    expect(column.querySelector('h2')?.textContent.trim()).toBe('Schnellzugriff');
    expect(find(column, 'nav').getAttribute('aria-label')).toBe('Schnellzugriff');
    expect(find(column, 'a').getAttribute('href')).toBe('/de/kontakt');
    expect(root.querySelectorAll('.legal-column a')).toHaveLength(3);
  });

  it('shows a claim as a translation key and as a component, and the bottom-bar content', async () => {
    const key = await render({
      providers: [provideFooterOptions({ claim: 'shell.home', bottom: 'shell.contact' })],
    });

    expect(find(key.root, 'footer .main > .brand-row > .claim').textContent.trim()).toBe('Start');
    expect(find(key.root, '.credits .bottom').textContent.trim()).toBe('Kontakt');
    TestBed.resetTestingModule();

    const part = await render({
      providers: [provideFooterOptions({ claim: SlotComponent, bottom: SlotComponent })],
    });

    expect(find(part.root, 'footer .main > .brand-row > .claim').textContent.trim()).toBe(
      'Slot component',
    );
    expect(find(part.root, '.credits .bottom').textContent.trim()).toBe('Slot component');
  });

  it('renders the footer navigation as one row and the languages inline on request', async () => {
    const { fixture, root } = await render({
      providers: [provideFooterOptions({ navigation: 'row', languageSwitch: 'inline' })],
    });

    fixture.componentRef.setInput('navigationItems', [{ label: 'A', href: '/de/a' }]);
    await settle(fixture);

    expect(find(root, 'footer .main > bx-navigation').getAttribute('orientation')).toBe('top');
    expect(find(root, '.settings ul').classList.contains('inline')).toBe(true);
  });

  it('resolves a quick link to a managed page through the structure and skips an unknown one', async () => {
    const { fixture, root } = await render({
      providers: [
        provideFooterOptions({
          quickLinks: [
            { page: 'ueber-uns' },
            { labelKey: 'shell.contact', path: 'contact' },
            { page: 'missing' },
          ],
        }),
      ],
    });

    fixture.componentRef.setInput('pages', [
      { label: 'Über uns', href: '/de/ueber-uns', key: 'ueber-uns' },
    ]);
    await settle(fixture);

    expect(
      Array.from(root.querySelectorAll('.quick-column a')).map(a => a.getAttribute('href')),
    ).toEqual(['/de/ueber-uns', '/de/kontakt']);
  });

  it('omits a managed quick link until that page is published in the footer language', async () => {
    const { fixture, root } = await render({
      providers: [provideFooterOptions({ quickLinks: [{ page: 'about' }] })],
    });
    const page = {
      labels: { en: 'About', de: 'Über uns' },
      path: 'about',
      paths: { en: '/en/about' },
      external: false,
      newTab: false,
      children: [],
    };
    fixture.componentRef.setInput('pages', navigationLinks([page], 'de', 'en', '/de'));
    await settle(fixture);
    expect(root.querySelectorAll('.quick-column a')).toHaveLength(0);

    fixture.componentRef.setInput(
      'pages',
      navigationLinks(
        [{ ...page, paths: { ...page.paths, de: '/de/ueber-uns' } }],
        'de',
        'en',
        '/de',
      ),
    );
    await settle(fixture);
    expect(find(root, '.quick-column a').getAttribute('href')).toBe('/de/ueber-uns');
  });

  it('keeps quick links in array order, route keys between managed pages', async () => {
    const { fixture, root } = await render({
      providers: [
        provideFooterOptions({
          quickLinks: [
            { labelKey: 'shell.contact', path: 'contact' },
            { page: 'ueber-uns' },
            { labelKey: 'shell.home', path: '' },
          ],
        }),
      ],
    });

    fixture.componentRef.setInput('pages', [
      { label: 'Über uns', href: '/de/ueber-uns', key: 'ueber-uns' },
    ]);
    await settle(fixture);

    expect(
      Array.from(root.querySelectorAll('.quick-column a')).map(a => a.getAttribute('href')),
    ).toEqual(['/de/kontakt', '/de/ueber-uns', '/de']);
  });

  it('renders the quick links of a build-out in array order, the path link last, once', async () => {
    const pages = ['produkte', 'projektloesungen', 'angebot', 'kataloge', 'unternehmen'];
    const { fixture, root } = await render({
      providers: [
        provideFooterOptions({
          quickLinks: [
            ...pages.map(page => ({ page })),
            { labelKey: 'shell.contact', path: 'contact' },
          ],
          columnOrder: ['quick', 'legal', 'contact', 'operator'],
          bar: 'dark',
          languageSwitch: 'inline',
        }),
      ],
    });

    fixture.componentRef.setInput(
      'pages',
      pages.map(key => ({ label: key, href: `/de/${key}`, key })),
    );
    await settle(fixture);

    expect(
      Array.from(root.querySelectorAll('.quick-column a')).map(a => a.getAttribute('href')),
    ).toEqual([...pages.map(key => `/de/${key}`), '/de/kontakt']);
  });

  it('lists the inline footer languages in the order of the header option languageOrder', async () => {
    const { root } = await render({
      providers: [
        provideHeaderOptions({ languageOrder: ['de', 'en', 'fr', 'it', 'nl'] }),
        provideFooterOptions({ languageSwitch: 'inline' }),
      ],
    });

    expect(
      Array.from(root.querySelectorAll('.settings a[hreflang]'))
        .map(a => a.getAttribute('hreflang'))
        .slice(0, 5),
    ).toEqual(['de', 'en', 'fr', 'it', 'nl']);
  });

  it('leaves out the columns named in hideColumns', async () => {
    const { root } = await render({
      providers: [provideFooterOptions({ hideColumns: ['operator'] })],
    });

    expect(root.querySelector('.operator-column')).toBeNull();
    expect(find(root, '.contact-column').getAttribute('data-pos')).toBe('1');
    expect(find(root, '.legal-column').getAttribute('data-pos')).toBe('2');
  });

  it('orders the columns, shares one row and puts the bottom bar on a dark band', async () => {
    const { root } = await render({
      providers: [
        provideFooterOptions({
          quickLinks: [{ labelKey: 'shell.contact', path: 'contact' }],
          columnOrder: ['legal', 'quick'],
          bar: 'dark',
        }),
      ],
    });

    expect(find(root, 'bx-operator-block').getAttribute('data-count')).toBe('4');
    expect(find(root, '.operator-column').getAttribute('data-pos')).toBe('3');
    expect(find(root, '.quick-column').getAttribute('data-pos')).toBe('2');
    expect(find(root, '.legal-column:not(.quick-column)').getAttribute('data-pos')).toBe('1');
    expect(root.getAttribute('data-bar')).toBe('dark');
    expect(find(root, 'footer > .bar-band .base .copyright')).not.toBeNull();
    expect(root.querySelectorAll('footer')).toHaveLength(1);
    expect(root.querySelector('.main .base, bx-appearance-menu')).toBeNull();
  });

  it('renders the requested columns in DOM and Tab order, skipping hidden columns', async () => {
    const { root } = await render({
      providers: [
        provideFooterOptions({
          columnOrder: ['quick', 'legal', 'contact', 'operator'],
          hideColumns: ['operator'],
          quickLinks: [{ labelKey: 'shell.home', path: '' }],
        }),
      ],
    });
    expect(
      Array.from(root.querySelectorAll('bx-operator-block > section')).map(node =>
        node.getAttribute('data-pos'),
      ),
    ).toEqual(['1', '2', '3']);
    expect(
      Array.from(root.querySelectorAll('bx-operator-block a')).map(node =>
        node.getAttribute('href'),
      ),
    ).toEqual([
      '/de',
      '/de/impressum',
      '/de/datenschutz',
      'mailto:public@example.org',
      'tel:+491515550102',
      'https://wa.me/491515550102',
      'tel:+492214710104',
      '/de/kontakt#contact-form',
    ]);
    expect(root.querySelector('.operator-column')).toBeNull();
  });

  it.each([
    [{ claimAlign: 'end' }, 0, 0],
    [{ logo: 'full' }, 1, 0],
    [{ claim: 'shell.home', claimAlign: 'end' }, 0, 1],
    [{ logo: 'mark', claim: SlotComponent }, 1, 1],
  ] as const)('renders only the populated brand slots for %j', async (options, logos, claims) => {
    const { root } = await render({ providers: [provideFooterOptions(options)] });
    expect(root.querySelectorAll('.brand-row')).toHaveLength(logos || claims ? 1 : 0);
    expect(root.querySelectorAll('.brand-row bx-logo')).toHaveLength(logos);
    expect(root.querySelectorAll('.brand-row .claim')).toHaveLength(claims);
    expect(root.querySelector('.brand-row a')).toBeNull();
  });

  it('uses the locale logo and keeps the brand-dark bar in the footer landmark', async () => {
    const { root } = await render({
      providers: [
        provideHeaderOptions({
          logoByLocale: { de: { light: 'header/de.svg', width: 200, height: 40 } },
        }),
        provideFooterOptions({
          logo: 'full',
          bar: 'band-dark',
          density: 'compact',
          languageSwitch: 'inline',
        }),
      ],
    });
    expect(find(root, '.brand-row img').getAttribute('src')).toBe('assets/brand/header/de.svg');
    expect(find(root, '.brand-row img').getAttribute('alt')).toBe('Example');
    expect(root.classList).toContain('compact');
    expect(root.getAttribute('data-bar')).toBe('band-dark');
    expect(find(root, 'footer > .bar-band ul').classList).toContain('band-dark');
    expect(root.querySelector('bx-appearance-menu, .main .base')).toBeNull();
  });

  it('hides the appearance menu when the header option says so', async () => {
    expect((await render()).root.querySelector('bx-appearance-menu')).not.toBeNull();
    TestBed.resetTestingModule();

    const { root } = await render({ providers: [provideHeaderOptions({ appearance: false })] });

    expect(root.querySelector('bx-appearance-menu')).toBeNull();
  });
});

describe('PublicFooter', () => {
  it('shows operator, public contacts and legal links in DOM order with compact settings', async () => {
    const { root } = await render();

    expect(Array.from(root.querySelectorAll('h2')).map(node => node.textContent.trim())).toEqual([
      'Betreiber',
      'Kontakt',
      'Rechtliches',
    ]);
    expect(find(root, 'address .name').textContent).toBe('Example');
    expect(Array.from(root.querySelectorAll('dt')).map(node => node.textContent.trim())).toEqual([
      'E-Mail:',
      'Handy:',
      'Fax:',
    ]);
    expect(find(root, 'a[href^="mailto:"]').getAttribute('href')).toBe('mailto:public@example.org');
    expect(find(root, '.value[href^="tel:"]').getAttribute('href')).toBe('tel:+491515550102');
    expect(find(root, '.chat').getAttribute('href')).toBe('https://wa.me/491515550102');
    expect(find(root, '.chat').getAttribute('aria-label')).toBe('WhatsApp-Chat öffnen');
    expect(root.querySelector('a a')).toBeNull();
    expect(find(root, '.copyright').textContent.trim()).toBe('© 2031 Example');
    expect(root.querySelectorAll('.settings a[hreflang]')).toHaveLength(SUPPORTED_LOCALES.length);
    expect(find(root, '.settings').firstElementChild?.tagName).toBe('BX-APPEARANCE-MENU');
  });

  it('renders only available legal links and marks the active page', async () => {
    const { fixture, root } = await render();

    await TestBed.inject(Router).navigateByUrl('/de/datenschutz');
    await settle(fixture);
    expect(
      Array.from(root.querySelectorAll('.legal-column a')).map(a => a.getAttribute('href')),
    ).toEqual(['/de/impressum', '/de/datenschutz']);
    expect(find(root, '.legal-column a[aria-current="page"]').getAttribute('href')).toBe(
      '/de/datenschutz',
    );
    expect(root.querySelector('a[href$="/agb"]')).toBeNull();
  });

  it('keeps the contact form link without public contact fields and omits empty legal links', async () => {
    const { root } = await render({
      operator: { legalName: 'Example', tradeName: null, contacts: {} },
      legal: [],
    });

    expect(find(root, '.contact-column .form-link').getAttribute('href')).toBe(
      '/de/kontakt#contact-form',
    );
    expect(root.querySelector('.legal-column')).toBeNull();
    expect(root.querySelector('dt, dd, .chat')).toBeNull();
  });

  it.each([
    ['de', 'kontakt', 'Kontaktformular'],
    ['en', 'contact', 'Contact form'],
    ['pl', 'kontakt', 'Formularz kontaktowy'],
    ['fr', 'contact', 'Formulaire de contact'],
    ['es', 'contacto', 'Formulario de contacto'],
    ['nl', 'contact', 'Contactformulier'],
    ['it', 'contatti', 'Modulo di contatto'],
  ] as const)('links to the localized form in %s', async (locale, slug, label) => {
    const { root } = await render({ locale });
    const link = find(root, '.contact-column .form-link');

    expect(link.textContent.trim()).toBe(label);
    expect(link.getAttribute('href')).toBe(`/${locale}/${slug}#contact-form`);
    expect(link.closest('noscript')).toBeNull();
  });

  it.each([
    { permissions: [] },
    { permissions: ['me.read'] },
    { permissions: ['unknown.permission'] },
  ])('does not render a style guide link with permissions %j', async ({ permissions }) => {
    const { root } = await render({ permissions: of({ ...FAKE_ADMIN, permissions }) });

    expect(root.querySelector('.base a[href$="/styleguide"]')).toBeNull();
  });

  it('does not duplicate the account-menu link even for administrators', async () => {
    const { root } = await render({ permissions: of(FAKE_ADMIN) });

    expect(root.querySelector('a[href$="/styleguide"]')).toBeNull();
    expect(me).not.toHaveBeenCalled();
  });

  it('keeps SSR anonymous: no permission request, style guide link or decoded contacts', async () => {
    const server = globalThis as { ngServerMode?: boolean };

    server.ngServerMode = true;
    try {
      const { root } = await render({ permissions: of(FAKE_ADMIN) });

      expect(me).not.toHaveBeenCalled();
      expect(root.querySelector('noscript')).not.toBeNull();
      expect(root.querySelector('a[href$="/styleguide"]')).toBeNull();
      expect(root.innerHTML).not.toMatch(/public@example|mailto:|tel:|wa\.me/);
    } finally {
      delete server.ngServerMode;
    }
  });
});

describe('Developer credit', () => {
  const credit = {
    company: 'Agency',
    street: null,
    postalCode: null,
    city: null,
    countryCode: null,
    phone: null,
    email: null,
    url: 'https://agency.example.org',
  };

  it('links the entire phrase with the approved footer rel and comes last in the credits', async () => {
    const { root } = await render({ operator: { ...OPERATOR, developer: credit } });
    const link = find(root, '.credit a');
    expect(link.textContent?.replace(/\s+/g, ' ').trim()).toBe('Entwickelt von Agency');
    expect(find(link, 'span:first-child').textContent).toBe('Entwickelt von ');
    expect(find(link, '.name').textContent).toBe('Agency');
    expect(link.getAttribute('rel')).toBe('nofollow noopener');
    expect(link.getAttribute('target')).toBeNull();
    expect(find(root, '.credits').lastElementChild?.tagName).toBe('BX-DEVELOPER-CREDIT');
  });

  it('shows company-only credit as plain text', async () => {
    const { root } = await render({
      operator: { ...OPERATOR, developer: { ...credit, url: null } },
    });
    expect(find(root, '.credit').textContent).toContain('Agency');
    expect(root.querySelector('.credit a')).toBeNull();
  });

  it.each([null, { ...credit, company: '  ' }])(
    'leaves no element or gap for an empty company (%s)',
    async developer => {
      const { root } = await render({ operator: { ...OPERATOR, developer } });
      expect(root.querySelector('bx-developer-credit')).toBeNull();
    },
  );
});

it('keeps the footer credit absent when the operator request fails', async () => {
  const { root } = await render({ operatorFailed: true });
  expect(root.querySelector('bx-developer-credit')).toBeNull();
});

it('offers cookie settings only while eligible and reopens the existing choice', async () => {
  const eligible = signal(false);
  const open = jest.fn();
  const { root, fixture } = await render({
    locale: 'en',
    providers: [{ provide: ConsentState, useValue: { eligible, open } }],
  });
  const settings = (): HTMLButtonElement | undefined =>
    [...root.querySelectorAll('button')].find(
      button => button.textContent?.trim() === 'Cookie settings',
    );
  expect(settings()).toBeUndefined();
  eligible.set(true);
  await settle(fixture);
  expect(settings()).toBeDefined();
  settings()?.click();
  expect(open).toHaveBeenCalledTimes(1);
});
