import { Directive, input } from '@angular/core';

/**
 * Paints a swatch with a color that is data, not a design decision (a role or palette tone from the token data). The
 * value goes to `color`; the stylesheet fills the swatch with `bg-current`, so no color literal sits in a stylesheet.
 */
@Directive({
  host: { '[style.color]': 'bxSwatch()' },
  selector: '[bxSwatch]',
})
export class Swatch {
  /** A CSS color value from the token data. */
  public readonly bxSwatch = input.required<string>();
}
