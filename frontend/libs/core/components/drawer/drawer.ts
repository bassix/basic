import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';

import { Dialog } from '../dialog/dialog';

/**
 * A drawer: the modal dialog (same focus trap, Escape and focus return) placed at the right edge for secondary content
 * such as filters or a menu on small screens. Project the content and the buttons (attribute `dialog-actions`) as for
 * `bx-dialog`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
  selector: 'bx-drawer',
  template: `<bx-dialog
    [heading]="heading()"
    [closeGuard]="closeGuard()"
    placement="end"
    [(open)]="open"
    (closed)="closed.emit()"
  >
    <ng-content />
    <ng-content select="[dialog-actions]" ngProjectAs="[dialog-actions]" />
  </bx-dialog>`,
})
export class Drawer {
  /** The title; it is the accessible name of the drawer. */
  public readonly heading = input.required<string>();
  public readonly open = model(false);
  /** Emitted after closing and restoring focus to the opener, as with bx-dialog. */
  public readonly closed = output<void>();
  public readonly closeGuard = input<(() => boolean | Promise<boolean>) | null>(null);
}
