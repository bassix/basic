import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Decorative abstract composition of a statement on the start page: simple shapes in token colors, no text and no
 * stock photo (R-21-21). `code` nests blocks and brackets, `languages` overlaps six circles, `colors` stacks tonal
 * bars. The colors come from the stylesheet (`fill-*` and `stroke-*` utilities), so the artwork follows light and dark.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-statement-art',
  styleUrl: './statement-art.scss',
  templateUrl: './statement-art.html',
})
export class StatementArt {
  public readonly variant = input.required<'code' | 'languages' | 'colors'>();
}
