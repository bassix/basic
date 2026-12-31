import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { UsageRanked } from '@basic/api';
import { Card } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoPipe } from '@jsverse/transloco';

import { focusAfterRetry } from '../focus-after-retry';
import { UsageFeed } from '../usage-feed';
import { isHomePath } from '../usage-figures';
import { UsageKeyFigures } from '../usage-key-figures/usage-key-figures';
import { UsageLink } from '../usage-link/usage-link';
import { UsageProblem } from '../usage-problem/usage-problem';
import { UsageRanges } from '../usage-ranges/usage-ranges';
import { UsageTexts } from '../usage-texts';
import { UsageTrend } from '../usage-trend/usage-trend';

interface UsageFact {
  readonly key: 'page' | 'referrer' | 'missing';
  readonly name: string;
  /** Empty when nothing was counted. */
  readonly count: string;
}

/**
 * The website usage on the dashboard: figures, chart and the first line of each ranking of the page Statistics. The
 * dashboard creates it for accounts with `insights.visitors` while the module is on, so nobody else requests the data.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Card, TranslocoPipe, UsageKeyFigures, UsageLink, UsageProblem, UsageRanges, UsageTrend],
  providers: [UsageFeed],
  selector: 'bx-statistics-tile',
  styleUrl: './statistics-tile.scss',
  templateUrl: './statistics-tile.html',
})
export class StatisticsTile {
  protected readonly feed = inject(UsageFeed);
  protected readonly website = inject(AdminLanguage).website;
  protected readonly mayOpenModules = inject(AdminSession).can('modules.read');
  protected readonly summary = this.feed.summary;
  private readonly texts = inject(UsageTexts);

  protected readonly state = this.feed.state;

  protected readonly facts = computed<readonly UsageFact[]>(() => {
    const summary = this.summary();
    const fact = (
      key: UsageFact['key'],
      form: 'views' | 'visits',
      [first]: readonly UsageRanked[] = [],
    ): UsageFact => ({
      key,
      name: first === undefined ? '' : this.named(first.name),
      count: first === undefined ? '' : this.texts.counted(`tile.${form}`, first.hits),
    });

    return [
      fact('page', 'views', summary?.pages),
      fact('referrer', 'visits', summary?.referrers),
      fact('missing', 'views', summary?.notFound),
    ];
  });

  constructor() {
    focusAfterRetry(this.feed);
  }

  /** The start page by its name; every other address as it was sent. */
  private named(path: string): string {
    return isHomePath(path) ? this.texts.of('pages.home') : path;
  }
}
