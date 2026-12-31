import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type SchemeName } from '@basic/basics';
import { TranslocoService } from '@jsverse/transloco';
import { TranslocoPipe } from '@jsverse/transloco';

import { Swatch } from '../../swatch/swatch';
import { examplePalette } from '../palette-data';
import { PalettePair } from '../palette-pair';
/** Contained example: data and changes belong only to this preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Swatch, PalettePair],
  selector: 'bx-build-out-palette-demo',
  templateUrl: './build-out-palette-demo.html',
  styleUrl: './build-out-palette-demo.scss',
})
export class BuildOutPaletteDemo {
  public readonly scheme = input.required<SchemeName>();
  private readonly texts = inject(TranslocoService);
  private readonly lang = toSignal(this.texts.langChanges$);
  protected readonly colors = computed(() => examplePalette(this.scheme()));
  protected ratio(value: number): string {
    this.lang();
    return (
      new Intl.NumberFormat(this.texts.getActiveLang(), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value) + ':1'
    );
  }
}
