import {
  type EnvironmentProviders,
  InjectionToken,
  type Type,
  makeEnvironmentProviders,
} from '@angular/core';
import { PAGE_FRAME_OPTIONS, type PageFrameOptions } from '@basic/components';

import { type LogoVariant } from '../logo/logo';

import { type ShellSlot } from './header-options';
import { type ShellLink } from './shell-links';

/** A quick link to a managed page: its path in the default language, as the Pages structure lists it (`about/team`). */
export interface FooterPageLink {
  readonly page: string;
}

/** The columns of the footer: the operator address, the contacts, the quick links and the legal links. */
export type FooterColumn = 'operator' | 'contact' | 'quick' | 'legal';

/**
 * The optional slots of the public footer. A website sets them once with `provideFooterOptions`; the default footer
 * (operator, contacts, legal links, copyright, language and appearance) stays as it is without them, and the legal
 * links remain mandatory whatever a slot holds.
 */
export interface FooterOptions {
  /** Replaces the whole footer; standalone, with no required inputs. Read live data from PUBLIC_SHELL. */
  readonly component?: Type<unknown> | null;
  /** A column of project links (project navigation) beside the legal links; paths are route keys like `NAV_ITEMS`. */
  readonly quickLinks?: readonly (ShellLink | FooterPageLink)[];
  /** A claim above the columns: a translation key or a project component. */
  readonly claim?: ShellSlot | null;
  /** Below md, move the claim after the columns; from md keep its existing brand placement. */
  readonly claimPosition?: 'default' | 'after-columns';
  readonly logo?: LogoVariant | null;
  /** Brand variant below sm; only used when logo is enabled, and the locale logo takes precedence. */
  readonly logoCompact?: LogoVariant | null;
  readonly surface?: 'default' | 'surface' | 'band-dark';
  /** One column below md, two from md, all present columns from lg; order still follows columnOrder. */
  readonly columns?: 'default' | 'row';
  /** Independent of the information-column density; compact keeps the existing control targets. */
  readonly barDensity?: 'default' | 'compact';
  readonly contactLabels?: 'text' | 'icons';
  readonly languagePlacement?: 'bar' | 'brand';
  readonly claimAlign?: 'start' | 'end';
  /**
   * Where the logo and the claim sit: `above` the columns (default) or, with `columns: 'row'` from a footer width of
   * 72rem, `row`: logo, columns and claim in one row (narrower, and without `columns: 'row'`, it is `above`).
   */
  readonly brand?: 'above' | 'row';
  /**
   * `muted`: smaller column headings and contact links in the look of the legal links (quiet colour, no underline,
   * underlined on hover).
   */
  readonly linkStyle?: 'default' | 'muted';
  readonly density?: 'default' | 'compact';
  /** Extra content of the bottom bar, after the copyright line: a translation key or a project component. */
  readonly bottom?: ShellSlot | null;
  /**
   * The order of the columns, for example `['operator', 'contact', 'quick', 'legal']`; columns left out follow in that
   * default order, absent ones are skipped. Equal cells from md, up to three per row from lg, all from xl.
   */
  readonly columnOrder?: readonly FooterColumn[];
  /**
   * Columns not to render, for example `['operator']` (the legal column is mandatory and cannot be hidden). The
   * remaining columns use the same responsive grid as with `columnOrder`.
   */
  readonly hideColumns?: readonly Exclude<FooterColumn, 'legal'>[];
  /** The bottom bar (copyright, extra content, languages): the default bar, or a full-width `dark` band. */
  readonly bar?: 'default' | 'dark' | 'band-dark';
  /** The footer navigation of a content set: a vertical `list` above the columns (default) or one compact `row`. */
  readonly navigation?: 'list' | 'row';
  /** The language links in the bottom bar: `plain` text links (default) or `inline` as `DE | EN | FR`. */
  readonly languageSwitch?: 'plain' | 'inline';
  /**
   * The frame of content pages (managed Pages, legal pages): dark head band, eyebrow, breadcrumb from the home page,
   * head on the content edge, subpage tiles under the head, a closing band. It sits here because this object is the
   * one project-wide options type of the seeded `shell.ts`; it does not change the footer.
   */
  readonly pageFrame?: PageFrameOptions;
  /** Core placements only; hand-placed sections are independent. */
  readonly newsletter?: { readonly placements?: readonly ('home' | 'contact')[] };
}

export const DEFAULT_FOOTER_OPTIONS: FooterOptions = {
  newsletter: { placements: ['home', 'contact'] },
  quickLinks: [],
  claim: null,
  logo: null,
  logoCompact: null,
  surface: 'default',
  columns: 'default',
  brand: 'above',
  linkStyle: 'default',
  barDensity: 'default',
  contactLabels: 'text',
  languagePlacement: 'bar',
  bottom: null,
  navigation: 'list',
  languageSwitch: 'plain',
};

export const FOOTER_OPTIONS = new InjectionToken<FooterOptions>('FOOTER_OPTIONS', {
  providedIn: 'root',
  factory: () => DEFAULT_FOOTER_OPTIONS,
});

/** Sets the footer slots for the whole website; slots left out stay empty. */
export function provideFooterOptions(options: FooterOptions): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: FOOTER_OPTIONS, useValue: { ...DEFAULT_FOOTER_OPTIONS, ...options } },
    { provide: PAGE_FRAME_OPTIONS, useValue: options.pageFrame ?? {} },
  ]);
}
