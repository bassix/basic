import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { Button, Dialog } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The search and the filters of an admin list, inside the `bx-action-bar` of a `bx-list-toolbar`. From `md` up they
 * stand in the bar as before. On a phone the list comes first (issue 2640): the search stays, everything else waits
 * behind one button that names how many filters are set. The dialog it opens shows the same fields. Each choice counts
 * at once, so closing the dialog, in whatever way, keeps what was chosen.
 *
 * Mark the search with `filter-search` and what stays beside the button, such as "Refresh", with `filter-tools`. All
 * other fields are the filters. Below the toolbar `bx-active-filters` shows what is set, also while the dialog is
 * closed.
 */
@Component({
  selector: 'bx-list-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Dialog, NgTemplateOutlet, TranslocoPipe],
  templateUrl: './list-filters.html',
  styleUrl: './list-filters.scss',
  host: {
    '[attr.data-folds]': 'folds() ? "" : null',
    '[attr.data-hinted]': 'hinted() ? "" : null',
  },
})
export class ListFilters {
  /** How many filters are set, as `bx-active-filters` shows them. */
  public readonly count = input(0);
  /**
   * From `md` up: a list that needs the width of its table for the filters (Contact, outbox) folds them under the same
   * button until it has that width. Mark the choice of the order with `filter-sort`; it then stands beside the button.
   */
  public readonly folds = input(false, { transform: booleanAttribute });
  /** The search has a hint below it: on a phone the button stands beside the field, not beside the hint. */
  public readonly hinted = input(false, { transform: booleanAttribute });
  /** "Clear filters" in the dialog. */
  public readonly cleared = output<void>();

  private readonly narrow = signal(false);
  /** Below `md`; the styles hide the fields there from the first paint on. */
  public readonly phone = this.narrow.asReadonly();
  /** On a phone the dialog, wider the fields folded under the button. Turning the device closes both. */
  protected readonly open = linkedSignal({ source: this.phone, computation: () => false });

  constructor() {
    const view = inject(DOCUMENT).defaultView;
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      const md = view
        ?.getComputedStyle(view.document.documentElement)
        .getPropertyValue('--bx-breakpoint-md')
        .trim();

      if (!view?.matchMedia || !md) return;
      const query = view.matchMedia(`(width < ${md})`);
      const update = (): void => this.narrow.set(query.matches);

      update();
      query.addEventListener('change', update);
      destroyRef.onDestroy(() => query.removeEventListener('change', update));
    });
  }
}
