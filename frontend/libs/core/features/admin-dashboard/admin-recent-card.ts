import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type RecentMedia } from '@basic/api';
import {
  Button,
  Card,
  ErrorState,
  FormatDate,
  type ProblemDetails,
  Skeleton,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import type { DashboardActivity } from './dashboard-tile';
import { KPI, type RecentContentEntry } from './kpi-data';

/**
 * Recent module activity, latest edited content and latest media uploads. A list is `null` when the account
 * may not read it, so the list is not shown at all.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Card, ErrorState, FormatDate, RouterLink, Skeleton, TranslocoPipe],
  selector: 'bx-admin-recent-card',
  styleUrl: './admin-recent-card.scss',
  templateUrl: './admin-recent-card.html',
})
export class AdminRecentCard {
  protected readonly kpi = KPI;
  public readonly activity = input<DashboardActivity | null>(null);
  public readonly content = input<readonly RecentContentEntry[] | null>(null);
  public readonly media = input<readonly RecentMedia[] | null>(null);
  public readonly loading = input(false);
  public readonly problem = input<ProblemDetails | null>(null);
  public readonly retry = output();
}
