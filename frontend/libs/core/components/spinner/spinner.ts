import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';

export type SpinnerSize = 'sm' | 'md' | 'lg';

/**
 * A spinner for a wait of unknown length. The host is `aria-busy`; a visually hidden `status` says what is loading
 * ("Loading" or the `label`). With reduced motion the icon stands still and the text remains. Where the wait has a
 * known length use `bx-progress`, where a shape of the content is known use `bx-skeleton`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-busy': 'true', '[attr.data-size]': 'size()' },
  imports: [Icon, TranslocoPipe],
  selector: 'bx-spinner',
  styleUrl: './spinner.scss',
  templateUrl: './spinner.html',
})
export class Spinner {
  /** What is loading, such as "Loading messages"; the default is "Loading". */
  public readonly label = input<string>();
  public readonly size = input<SpinnerSize>('md');
}
