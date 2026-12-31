import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Button, Dialog, Icon } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminListResultPipe, type ChangedLabel } from '../../admin-list-result.pipe';
import { type AdminListResult } from '../../admin-list-selection';
import { ListResultRows } from '../../list-result-rows/list-result-rows';

/**
 * What a person should know after a bulk action: the numbers in the place of the bulk bar, and in a dialog every entry
 * that was not changed with its reason, or was changed with a remark ("published, but its date lies in the future").
 * It stays until the person closes it. `bx-list-toolbar` shows it; a list only hands over its result.
 */
@Component({
  selector: 'bx-list-report',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminListResultPipe, Button, Dialog, Icon, ListResultRows, TranslocoPipe],
  templateUrl: './list-report.html',
  styleUrl: './list-report.scss',
})
export class ListReport {
  public readonly result = input.required<AdminListResult>();
  public readonly summary = input.required<string>();
  public readonly changedLabel = input<ChangedLabel>('changed');
  public readonly closed = output<void>();

  protected readonly open = signal(false);
  protected readonly refused = computed(() =>
    this.result().rows.filter(row => row.outcome !== 'changed'),
  );
  protected readonly remarks = computed(() =>
    this.result().rows.filter(row => row.outcome === 'changed' && row.detail),
  );
}
