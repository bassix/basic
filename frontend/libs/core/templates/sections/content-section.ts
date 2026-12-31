import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Template of the content section: a heading and a text beside a medium (an illustration or an image). `textSide`
 * puts the text left or right of the medium; stack sections with alternating sides. On small screens the text comes
 * first and the medium below it. Slots: `heading` (an `h2` unless `level` says otherwise), `text` and `media`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-text-side]': 'textSide()' },
  selector: 'bx-content-section',
  styleUrl: './content-section.scss',
  templateUrl: './content-section.html',
})
export class ContentSection {
  public readonly textSide = input<'left' | 'right'>('left');
  /** Level of the heading (2 to 6), one below the heading of the page. */
  public readonly level = input<2 | 3 | 4 | 5 | 6>(2);
}
