import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';

/**
 * A text link: a native `a` with the states normal, hover, focus, active, visited and current. An external link opens
 * in a new tab, carries the open-in-new icon and says so to screen readers. The `data-state` attribute forces a state
 * for the style guide; real pages leave it out.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe],
  selector: 'bx-link',
  styleUrl: './link.scss',
  templateUrl: './link.html',
})
export class Link {
  public readonly href = input.required<string>();
  /** Opens in a new tab with `noopener noreferrer` and shows the external icon. */
  public readonly external = input(false);
  /** The link points to the page the visitor is on: sets `aria-current="page"`. */
  public readonly current = input(false);
}
