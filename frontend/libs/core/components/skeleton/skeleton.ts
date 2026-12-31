import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

export type SkeletonShape = 'text' | 'block' | 'circle';
/** The height of a block: the default picture or card, a form control, an action button, or that of its box. */
export type SkeletonHeight = 'default' | 'control' | 'action' | 'fill';

/**
 * A placeholder in the shape of the content that is loading: lines of text, a block (picture, card) or a circle
 * (avatar). The host is `aria-busy` and the shapes are hidden from screen readers; a visually hidden `status` says
 * "Loading content" once. The shapes pulse; with reduced motion they stand still.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-busy': 'true', '[attr.data-shape]': 'shape()', '[attr.data-height]': 'height()' },
  imports: [TranslocoPipe],
  selector: 'bx-skeleton',
  styleUrl: './skeleton.scss',
  templateUrl: './skeleton.html',
})
export class Skeleton {
  public readonly shape = input<SkeletonShape>('text');
  /** The height of a block, so a placeholder reserves the room of the control it stands for. */
  public readonly height = input<SkeletonHeight>('default');
  /** Number of lines of a text skeleton; the last line is shorter. */
  public readonly lines = input(3);

  protected readonly rows = computed(() =>
    Array.from({ length: this.shape() === 'text' ? Math.max(1, this.lines()) : 1 }, (_, i) => i),
  );
}
