import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The bar above an admin list: search, filters, a status line and the primary actions on one line, sharing one bottom
 * edge so a field with a label and a button line up. It wraps on narrow screens and stacks on a phone.
 *
 * Project the search and the filters as they are (`bx-form-field`, `bx-search-field`, `bx-checkbox`), a status such as
 * "12 matches" with the attribute `bar-status` and the primary actions (buttons) with `bar-actions`; those go to the
 * end of the line. Bulk actions do not belong here: `bx-list-toolbar` wraps the bar and puts them in its place.
 * bar-summary follows all controls/actions at full width; bar-status remains short status text.
 * For layout="grouped", project related controls without slot attributes to keep them together from the start edge.
 * For layout="stacked", project the create button without a slot attribute, followed by bar-summary for count/help.
 * Put a `form` around the bar when the search is submitted; the bar has no behaviour of its own.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.grouped]': 'layout() === "grouped"',
    '[class.stacked]': 'layout() === "stacked"',
  },
  selector: 'bx-action-bar',
  styleUrl: './action-bar.scss',
  templateUrl: './action-bar.html',
})
export class ActionBar {
  public readonly layout = input<'default' | 'grouped' | 'stacked'>('default');
}
