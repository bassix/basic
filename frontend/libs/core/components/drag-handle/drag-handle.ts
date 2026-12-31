import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

import { Icon } from '../icon/icon';

/** Pointer drag affordance. Consumers attach cdkDragHandle; the row menu provides the keyboard alternative. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-drag-handle',
  styleUrl: './drag-handle.scss',
  templateUrl: './drag-handle.html',
})
export class DragHandle {
  public readonly label = input.required<string>();
  public readonly disabled = input(false, { transform: booleanAttribute });
}
