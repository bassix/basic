import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MailAccountApi } from '@basic/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin, type Observable, of } from 'rxjs';

import { AdminKpiTile } from '../admin-kpi-tile';
import { injectProblem } from '../dashboard-tile';
import { mailGroups } from '../kpi-data';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminKpiTile, TranslocoPipe],
  selector: 'bx-admin-mail-tile',
  styleUrl: './admin-mail-tile.scss',
  templateUrl: './admin-mail-tile.html',
})
export class AdminMailTile {
  private readonly problem = injectProblem();
  private readonly mail = inject(MailAccountApi);
  public readonly available = input(false);
  public readonly offer = input<() => Observable<boolean | null>>();
  protected readonly account = rxResource({
    params: () => ({ available: this.available(), offer: this.offer() }),
    stream: ({ params }) =>
      forkJoin({
        account: this.mail.get('status'),
        offer: params.offer?.() ?? of(params.available ? null : false),
      }),
  });
  protected readonly mailGroups = computed(() =>
    this.account.hasValue()
      ? mailGroups(this.account.value().account, this.account.value().offer)
      : mailGroups(undefined, null),
  );
  protected readonly accountProblem = computed(() => this.problem(this.account.error()));
}
