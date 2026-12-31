import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { type AdminListResult } from '../admin-list-selection';

/** Entries of a result, each with what there is to say about it: its own line, or its label with the reason. */
@Component({
  selector: 'bx-list-result-rows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  templateUrl: './list-result-rows.html',
  styleUrl: './list-result-rows.scss',
})
export class ListResultRows {
  public readonly rows = input.required<AdminListResult['rows']>();
}
