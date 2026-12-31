import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';

import { UniqueId } from '../form-field/unique-id';

/** One panel of `bx-tabs`; without scripting its label precedes the readable panel. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'tabpanel',
    tabindex: '0',
    '[id]': 'id',
    '[attr.aria-labelledby]': 'tabId',
    '[class.inactive]': '!selected()',
  },
  selector: 'bx-tab',
  styleUrl: './tab.scss',
  template: `<h3 class="bx-no-js fallback">{{ label() }} {{ badge() }}</h3><ng-content />`,
})
export class Tab {
  public readonly label = input.required<string>();
  /** Short count or text, visually before the label and included in its accessible name. */
  public readonly badge = input<string | number>();

  /** Id of the panel; the tab controls it. */
  public readonly id = inject(UniqueId).next('bx-tab-panel');
  /** Id of the tab that names the panel. */
  public readonly tabId = `${this.id}-tab`;
  /** Set by the surrounding `bx-tabs`. */
  public readonly selected = signal(false);
}
