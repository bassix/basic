import {
  type EnvironmentProviders,
  InjectionToken,
  type Type,
  makeEnvironmentProviders,
} from '@angular/core';
import { type LogoImage } from '@basic/components';
import { type Locale } from '@basic/i18n';

import { type LogoVariant } from '../logo/logo';

/** A highlighted action button of the header (a call to action), shown on the desktop bar and in the mobile menu. */
export interface HeaderCta {
  /** Key of the label in the translations (a build-out adds it to its project texts). */
  readonly labelKey: string;
  /** Path below the language prefix, like a `ShellLink`; a page id is localized (`contact` becomes `kontakt`). */
  readonly path: string;
  /** Optional query parameters of the target, for example `{ topic: 'quote' }`. */
  readonly query?: Readonly<Record<string, string>>;
  /** Optional trailing icon (an icon name, for example `arrow_forward`); decorative, the label names the link. */
  readonly icon?: string;
  /** Replace the matching navigation leaf wherever this button appears. Defaults to false. */
  readonly replacesEntry?: boolean;
}

/**
 * A short slot of the header or footer: a key of the translations (a build-out adds the text to its project texts, so
 * the claim follows the language) or a project component (standalone, no required inputs).
 */
export type ShellSlot = string | Type<unknown>;

/**
 * The options of the public header (R-21-20, R-93-26). A website sets them once with `provideHeaderOptions` in its app
 * configuration; every page shares them. The style guide sets them per example through the inputs of the header.
 */
export interface HeaderOptions {
  /** Replaces the whole header; standalone, with no required inputs. Read live data from PUBLIC_SHELL. */
  readonly component?: Type<unknown> | null;
  /** Where the main navigation sits in the desktop bar: beside the logo (`start`) or in the middle (`center`). */
  readonly align: 'start' | 'center';
  /**
   * Whether the header shows the main navigation. Without it the header is the focused variant (logo, language,
   * appearance, no menu button), for sign-in and similar pages.
   */
  readonly navigation: boolean;
  /** Whether the header shows the account entry; hidden, it leaves no gap. The site settings can still hide it. */
  readonly account: boolean;
  /** Reserved outer action slot for a build-out's cart; empty in the starter. */
  readonly cart?: Type<unknown> | null;
  /** Which logo of the brand set the bar shows; its height is `layout.logoHeight`. */
  readonly logo: LogoVariant;
  readonly logoCompact?: LogoVariant | null;
  /** Below sm, use layout.headerHeightPhoneCompact; the regular height resumes from sm. */
  readonly phoneHeight?: 'default' | 'compact';
  /** The call to action button; `null` shows none. */
  readonly cta?: HeaderCta | null;
  /** A claim beside the logo: a translation key or a project component; `null` shows none. */
  readonly claim?: ShellSlot | null;
  /**
   * `single`: one bar (default). `two-row`: logo, claim and actions on row 1, the full-width navigation on row 2
   * (from 64rem of available header space at the current root text size; below it the navigation sits in the overlay).
   */
  readonly layout?: 'single' | 'two-row';
  /**
   * How the languages are offered in the bar: a `menu` button (default) or `inline` as `DE | EN | FR`, the same links.
   */
  readonly languageSwitch?: 'menu' | 'inline';
  /** Two-row layout: where the navigation sits in row 2, at the `start` (default) or in the `center`. */
  readonly rowAlign?: 'start' | 'center';
  /** Two-row layout: `muted` puts row 2 on a full-width muted band (default: none). */
  readonly rowBand?: 'none' | 'muted';
  /**
   * The order of the languages in the inline switch and in the menu overlay, for example `['de', 'en']`; languages left
   * out follow in the order of `SITE_LOCALES`, languages the site does not offer are ignored.
   */
  readonly languageOrder?: readonly Locale[];
  /** One logo image per language (files and size as in `brand.json`); a language left out uses the brand logo. */
  readonly logoByLocale?: Readonly<Partial<Record<Locale, LogoImage>>>;
  /** `false` hides the appearance menu (scheme and theme) in the header, the menu overlay and the footer. */
  readonly appearance?: boolean;
}

export const DEFAULT_HEADER_OPTIONS: HeaderOptions = {
  align: 'start',
  navigation: true,
  account: true,
  logo: 'full',
  logoCompact: null,
  phoneHeight: 'default',
  cta: null,
  claim: null,
  layout: 'single',
  languageSwitch: 'menu',
  rowAlign: 'start',
  rowBand: 'none',
  languageOrder: [],
  logoByLocale: {},
  appearance: true,
};

export const HEADER_OPTIONS = new InjectionToken<HeaderOptions>('HEADER_OPTIONS', {
  providedIn: 'root',
  factory: () => DEFAULT_HEADER_OPTIONS,
});

/** Sets the options of the public header for the whole website; options left out keep their defaults. */
export function provideHeaderOptions(options: Partial<HeaderOptions>): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: HEADER_OPTIONS, useValue: { ...DEFAULT_HEADER_OPTIONS, ...options } },
  ]);
}
