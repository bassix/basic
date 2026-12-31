import { Directive, input } from '@angular/core';
/** Paint a named pair from resolved fixture data without introducing document-level categorical roles. */
@Directive({
  selector: '[bxPalettePair]',
  host: {
    '[style.background-color]': 'bxPalettePair().background',
    '[style.color]': 'bxPalettePair().foreground',
  },
})
export class PalettePair {
  public readonly bxPalettePair = input.required<{ background: string; foreground: string }>();
}
