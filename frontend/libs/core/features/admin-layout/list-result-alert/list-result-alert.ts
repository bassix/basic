import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Alert } from '@basic/components';

import { AdminListResultPipe, type ChangedLabel } from '../admin-list-result.pipe';
import { type AdminListResult } from '../admin-list-selection';
import { ListResultRows } from '../list-result-rows/list-result-rows';

/**
 * The result of an action on a page without a list, such as one open comment. A list hands its result to
 * `bx-list-toolbar`, which shows it without moving the rows.
 */
@Component({
  selector: 'bx-list-result-alert',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, AdminListResultPipe, ListResultRows],
  templateUrl: './list-result-alert.html',
  styleUrl: './list-result-alert.scss',
  host: { tabindex: '-1' },
})
export class ListResultAlert {
  public readonly result = input.required<AdminListResult>();
  public readonly changedLabel = input<ChangedLabel>('changed');

  protected readonly rows = computed(() =>
    this.result().rows.filter(row => row.outcome !== 'changed' || row.detail),
  );
}
