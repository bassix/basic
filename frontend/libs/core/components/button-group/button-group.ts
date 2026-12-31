import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A set of related buttons laid out in a row (it wraps on narrow screens). It is a `group` with a name, so a screen
 * reader announces what the buttons belong to; each button keeps its own tab stop.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'label()' },
  selector: 'bx-button-group',
  styleUrl: './button-group.scss',
  template: '<ng-content />',
})
export class ButtonGroup {
  /** Accessible name of the group, such as "Message actions". */
  public readonly label = input.required<string>();
}
