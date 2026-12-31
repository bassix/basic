import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

/**
 * The empty state: what the visitor sees where a list, table or search has no content (yet). A heading that says
 * what is empty, the projected explanation and, in the `actions` slot, the next step (a button). The icon is
 * decorative. It is not a live region: it replaces content the visitor asked for, and the heading is read when the
 * visitor reaches it. The heading level is the owner's choice (`level`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-empty-state',
  styleUrl: './empty-state.scss',
  templateUrl: './empty-state.html',
})
export class EmptyState {
  public readonly heading = input.required<string>();
  public readonly level = input<2 | 3 | 4 | 5 | 6>(3);
  public readonly icon = input<IconName>('inbox');
}
