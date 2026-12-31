import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { OperatorApi } from '@basic/api';
import { RadioGroup, type RadioOption } from '@basic/components';
import {
  CURRENT_YEAR,
  DEFAULT_FOOTER_OPTIONS,
  DEFAULT_HEADER_OPTIONS,
  FOOTER_OPTIONS,
  HEADER_OPTIONS,
  type FooterOptions,
  type HeaderOptions,
  OperatorBlock,
  DeveloperCredit,
  DeveloperImprint,
  PublicFooter,
  PublicHeader,
  type ShellLink,
} from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';
import { of } from 'rxjs';

import { injectLocale } from '../locale';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';

import { OPERATOR } from './operator-fixture';
import { StyleguideAccountEntry } from './styleguide-account-entry/styleguide-account-entry';

/** The options of the header with the values a visitor of the style guide can choose; the booleans as text. */
const CHOICES = {
  align: ['start', 'center'],
  navigation: ['true', 'false'],
  account: ['true', 'false'],
  logo: ['full', 'wordmark', 'mark'],
} as const;

type HeaderOption = keyof typeof CHOICES;

const OPTIONS = Object.keys(CHOICES) as HeaderOption[];
const VALUES = [...new Set(Object.values(CHOICES).flat())];

/** A value as the website writes it: booleans bare, strings quoted. */
const code = (value: string | boolean): string =>
  ['true', 'false'].includes(String(value)) ? String(value) : `'${value}'`;

const notes = (part: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.site.notes.${part}.${key}`);

/**
 * The parts of the public page frame: the header as a live example of its options at real size (R-93-26), the footer
 * and its contact card as static examples with a fixed year and a fixed, invented operator, so nothing in them depends
 * on the clock or on the network.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    NgComponentOutlet,
    OperatorBlock,
    DeveloperCredit,
    DeveloperImprint,
    PublicFooter,
    PublicHeader,
    RadioGroup,
    StyleguideNotes,
    StyleguideSection,
    StyleguideAccountEntry,
    TranslocoPipe,
  ],
  providers: [
    { provide: FOOTER_OPTIONS, useValue: DEFAULT_FOOTER_OPTIONS },
    { provide: CURRENT_YEAR, useValue: 2026 },
    { provide: OperatorApi, useValue: { get: () => of(OPERATOR) } },
  ],
  selector: 'bx-styleguide-site',
  styleUrls: ['../styleguide-table.scss', './styleguide-site.scss'],
  templateUrl: './styleguide-site.html',
})
export class StyleguideSite {
  public readonly optionExamples = input(false, { transform: booleanAttribute });
  protected readonly compactPreviews = ['desktop', 'phone', 'menu'] as const;
  protected readonly locale = injectLocale();
  protected readonly siteName = 'basic';
  protected readonly developer = OPERATOR.developer;
  protected readonly navItems: readonly ShellLink[] = [
    { labelKey: 'shell.home', path: '' },
    { labelKey: 'shell.contact', path: 'contact' },
  ];
  protected readonly legalLinks: readonly ShellLink[] = [
    { labelKey: 'shell.legalNotice', path: 'legal-notice' },
    { labelKey: 'shell.privacy', path: 'privacy' },
  ];
  protected readonly headerComponent = PublicHeader;
  protected readonly compactHeaders = [
    { layout: 'single', navigation: true },
    { layout: 'two-row', navigation: true },
    { layout: 'single', navigation: false },
    {
      layout: 'two-row',
      navigation: true,
      rowBand: 'muted',
      rowAlign: 'center',
      claim: 'shell.home',
    },
  ].map((options, index) => ({
    index,
    injector: Injector.create({
      parent: inject(Injector),
      providers: [
        {
          provide: HEADER_OPTIONS,
          useValue: {
            ...DEFAULT_HEADER_OPTIONS,
            ...options,
            phoneHeight: 'compact',
            logoCompact: 'mark',
          },
        },
      ],
    }),
  }));
  protected readonly compactHeaderInputs = computed(() => ({
    siteName: this.siteName,
    locale: this.locale(),
    items: this.navItems,
    preview: 'phone',
  }));
  protected readonly phoneHeaderCode =
    "provideHeaderOptions({ phoneHeight: 'compact', logoCompact: 'mark' })";

  protected readonly footerComponent = PublicFooter;
  protected readonly footerExamples = [
    ...(['surface', 'band-dark'] as const).map(surface => ({
      key: surface,
      surface,
      options: {
        surface,
        columns: 'row',
        barDensity: 'compact',
        logo: 'full',
        logoCompact: 'mark',
        claim: 'shell.home',
        claimPosition: 'after-columns',
        contactLabels: 'icons',
        languagePlacement: 'brand',
        languageSwitch: 'inline',
        bar: surface === 'surface' ? 'band-dark' : 'dark',
        quickLinks: [{ labelKey: 'shell.contact', path: 'contact' }],
      } satisfies FooterOptions,
    })),
    {
      key: 'brand-row',
      surface: 'surface',
      options: {
        surface: 'surface',
        columns: 'row',
        brand: 'row',
        linkStyle: 'muted',
        density: 'compact',
        logo: 'full',
        logoCompact: 'mark',
        claim: 'styleguide.site.footerOptions.claim',
        claimPosition: 'after-columns',
        claimAlign: 'end',
        navigation: 'row',
        bar: 'band-dark',
        quickLinks: [{ labelKey: 'shell.contact', path: 'contact' }],
      } satisfies FooterOptions,
    },
  ].map(({ key, surface, options }) => ({
    key,
    surface,
    injector: Injector.create({
      parent: inject(Injector),
      providers: [{ provide: FOOTER_OPTIONS, useValue: { ...DEFAULT_FOOTER_OPTIONS, ...options } }],
    }),
  }));
  protected readonly footerInputs = computed(() => ({
    siteName: this.siteName,
    locale: this.locale(),
    legalLinks: this.legalLinks,
  }));
  /** The brand row example also shows a footer navigation, which sits directly above the columns. */
  protected readonly brandRowInputs = computed(() => ({
    ...this.footerInputs(),
    navigationItems: [
      { label: this.navLabels().services, href: `/${this.locale()}/styleguide/templates` },
      { label: this.navLabels().about, href: `/${this.locale()}/styleguide/templates` },
      { label: this.navLabels().journal, href: `/${this.locale()}/styleguide/templates` },
    ],
  }));
  protected readonly footerOptionsCode = `export const SITE_FOOTER: FooterOptions = {
  surface: 'band-dark', columns: 'row', barDensity: 'compact',
  logo: 'full', logoCompact: 'mark', contactLabels: 'icons',
  languagePlacement: 'brand', languageSwitch: 'inline', bar: 'dark',
  claim: 'project.footer.claim', claimPosition: 'after-columns',
  // the third example: logo, columns and claim in one row from a footer width of 72rem, quiet links
  // brand: 'row' (needs columns: 'row'), linkStyle: 'muted'
};`;

  /** The options of the header example; they start at the defaults of a website. */
  protected readonly options = signal<HeaderOptions>(DEFAULT_HEADER_OPTIONS);
  protected readonly table = OPTIONS.map(name => ({
    name,
    values: CHOICES[name].map(code).join(' | '),
    default: code(DEFAULT_HEADER_OPTIONS[name]),
  }));
  protected readonly choices = computed(() => {
    const labels = this.labels();

    return OPTIONS.map(name => ({
      name,
      value: String(this.options()[name]),
      items: CHOICES[name].map((value): RadioOption => ({ value, label: labels[value] })),
    }));
  });
  /** The phone bar, and the open menu while the header has a navigation (the focused header has no menu button). */
  protected readonly phonePreviews = computed(() =>
    this.options().navigation ? (['phone', 'menu'] as const) : (['phone'] as const),
  );
  protected readonly headerCode = computed(() =>
    [
      '// libs/project/site.ts; app.config.ts provides it once: provideHeaderOptions(SITE_HEADER)',
      'export const SITE_HEADER: HeaderOptions = {',
      '  logoCompact: null, // optional: mark or wordmark below sm',
      ...OPTIONS.map(name => `  ${name}: ${code(this.options()[name])},`),
      '};',
    ].join('\n'),
  );

  protected readonly headerNotes = notes('header', ['landmark', 'menu', 'focused', 'sizes']);
  protected readonly footerNotes = notes('footer', ['landmark', 'language']);
  protected readonly cardNotes = notes('card', ['links', 'noscript']);
  protected readonly footerCode =
    `<bx-public-footer siteName="basic" [locale]="locale" [legalLinks]="legalLinks" />`;
  protected readonly cardCode = `<bx-operator-block />`;

  private readonly labels = injectScopedTexts('site.header.values', VALUES);
  private readonly navLabels = injectScopedTexts('site.footerOptions.nav', [
    'services',
    'about',
    'journal',
  ]);

  protected choose(name: HeaderOption, value: string): void {
    // a value of CHOICES[name], offered by the radio group of that option; true and false as text
    const chosen = value === 'true' || value === 'false' ? value === 'true' : value;
    this.options.update(options => ({ ...options, [name]: chosen }));
  }
}
