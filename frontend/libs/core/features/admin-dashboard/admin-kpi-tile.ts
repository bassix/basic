import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  FormatNumber,
  type ProblemDetails,
  Skeleton,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type IconName } from '../../components/icon/icons';

import { type KpiGroup } from './kpi-data';

/**
 * One KPI tile: a card with stat numbers and optional links to the lists they count. It only presents; the owner
 * decides whether the tile exists at all (permission) and passes the loading and error state.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, Button, Card, ErrorState, FormatNumber, RouterLink, Skeleton, TranslocoPipe],
  selector: 'bx-admin-kpi-tile',
  styleUrl: './admin-kpi-tile.scss',
  templateUrl: './admin-kpi-tile.html',
})
export class AdminKpiTile {
  public readonly heading = input.required<string>();
  public readonly icon = input<IconName>();
  public readonly groups = input<readonly KpiGroup[]>([]);
  public readonly loadingLabels = input<readonly string[]>([]);
  public readonly loading = input(false);
  public readonly problem = input<ProblemDetails | null>(null);
  /** Translation key of a note under the numbers (for example that the counts are capped). */
  public readonly note = input<string | null>(null);
  public readonly noteParams = input<Record<string, unknown>>({});
  public readonly retry = output();
}
