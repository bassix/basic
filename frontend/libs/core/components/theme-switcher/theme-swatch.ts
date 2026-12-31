import { Directive, input } from '@angular/core';

import { type ThemeId } from '../theme-toggle/theme';

import swatches from '#theme-swatches';

/**
 * Swatch colours per theme: the primary and the secondary seed of the theme, written by `yarn tokens:build` from
 * design/tokens.json (theme-swatches.json). A swatch only identifies the theme, it carries no meaning.
 */
export const THEME_SWATCHES = swatches as readonly {
  id: ThemeId;
  primary: string;
  secondary: string;
}[];

/**
 * Paints a swatch of the theme switcher with a colour that is data, not a design decision. The value goes to `color`;
 * the stylesheet fills the swatch with `bg-current`, so no colour literal sits in a stylesheet.
 */
@Directive({
  host: { '[style.color]': 'bxThemeSwatch()' },
  selector: '[bxThemeSwatch]',
})
export class ThemeSwatch {
  /** A CSS colour value. */
  public readonly bxThemeSwatch = input.required<string>();
}
