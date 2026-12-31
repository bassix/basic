import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';

import { Icon } from '../icon/icon';

/**
 * One accordion item: a native `details` with a `summary`, so the browser handles Enter, Space and the open state.
 * Items that share a `name` form an exclusive group: opening one closes the others (the browser does it, no script).
 * The projected content is the panel.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-accordion-item',
  styleUrl: './accordion-item.scss',
  templateUrl: './accordion-item.html',
})
export class AccordionItem {
  /** Text of the summary. */
  public readonly heading = input.required<string>();
  /** Group name: items with the same name are never open together. */
  public readonly name = input<string>();
  public readonly open = model(false);

  protected sync(event: Event): void {
    this.open.set((event.target as HTMLDetailsElement).open);
  }
}
