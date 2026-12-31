import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminKpiTile } from '../../../../features/admin-dashboard/admin-kpi-tile';
import { injectProblem } from '../../../../features/admin-dashboard/dashboard-tile';
import { AdminCommentsApi } from '../../api';
import { commentGroups } from '../comment-kpis';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminKpiTile, TranslocoPipe],
  selector: 'bx-comments-tile',
  styleUrl: './comments-tile.scss',
  templateUrl: './comments-tile.html',
})
export class CommentsTile {
  private readonly problem = injectProblem();
  private readonly commentsApi = inject(AdminCommentsApi);
  protected readonly comments = rxResource({
    stream: () => this.commentsApi.list({ view: 'pending', pageSize: 1 }),
  });
  protected readonly commentGroups = computed(() =>
    this.comments.hasValue() ? commentGroups(this.comments.value().counts) : commentGroups({}),
  );
  protected readonly commentProblem = computed(() => this.problem(this.comments.error()));
}
