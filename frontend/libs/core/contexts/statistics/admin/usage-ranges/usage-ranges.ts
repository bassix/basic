import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { UsageRange } from '@basic/api';
import { Button, ButtonGroup } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { UsageFeed } from '../usage-feed';
import { daysOf, USAGE_RANGES } from '../usage-figures';
import { UsageTexts } from '../usage-texts';

/**
 * The choice of 7, 30 or 90 days. A range that would show no more than the shorter one is disabled and says from when
 * it can be chosen; the legend of the chart says it in the open (`UsageTrend`), because a disabled button takes neither
 * the focus nor a tap. A change is announced once its figures are there.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ButtonGroup, TranslocoPipe],
  selector: 'bx-usage-ranges',
  styleUrl: './usage-ranges.scss',
  templateUrl: './usage-ranges.html',
})
export class UsageRanges {
  /** Makes the ids of the reasons unique: the page and the tile never share a page, but a test does. */
  public readonly name = input('usage');

  protected readonly feed = inject(UsageFeed);
  private readonly texts = inject(UsageTexts);
  private readonly changed = signal(false);

  protected readonly choices = computed(() => {
    const summary = this.feed.summary();

    return USAGE_RANGES.map(({ range, days }) => ({
      range,
      label: this.texts.of(`range${days}`),
      reason: summary === null ? null : this.texts.closed(summary, range),
    }));
  });
  protected readonly announcement = computed(() => {
    const summary = this.feed.summary();

    if (!this.changed() || summary === null || this.feed.stale()) return '';
    const { from, to } = this.texts.period(summary.from, summary.to);

    return `${this.texts.of(`range${daysOf(summary.range)}`)}: ${this.texts.of('period', { from, to })}`;
  });

  protected choose(range: UsageRange): void {
    this.changed.set(true);
    this.feed.choose(range);
  }
}
