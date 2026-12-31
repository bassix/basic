import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { UsageSummary } from '@basic/api';
import {
  TrendChart,
  type TrendReference,
  type TrendSeries,
  type TrendSize,
  type TrendView,
} from '@basic/components';

import {
  type ComparisonState,
  comparisonOf,
  removedByRetention,
  USAGE_RANGES,
} from '../usage-figures';
import { UsageTexts } from '../usage-texts';

/** The smallest average the legend writes as a number. */
const SMALLEST = 0.1;

/** Page views and visitors per day in the trend chart, with the daily average of the period before. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TrendChart],
  selector: 'bx-usage-trend',
  template: `<bx-trend-chart
    [label]="texts.of('perDay')"
    [days]="days()"
    [series]="series()"
    [reference]="reference()"
    [since]="summary()?.since ?? null"
    [sinceText]="kept()"
    [openEnd]="true"
    [notes]="notes()"
    [counted]="counted()"
    [view]="view()"
    [size]="size()"
    [loading]="summary() === null"
  />`,
})
export class UsageTrend {
  public readonly summary = input.required<UsageSummary | null>();
  public readonly view = input<TrendView>('chart');
  public readonly size = input<TrendSize>('page');

  protected readonly texts = inject(UsageTexts);

  protected readonly days = computed(() => this.summary()?.daily.map(({ day }) => day) ?? []);
  protected readonly series = computed<readonly TrendSeries[]>(() => {
    const daily = this.summary()?.daily ?? [];

    return [
      {
        key: 'pageViews',
        label: this.texts.of('pageViews'),
        values: daily.map(({ pageViews }) => pageViews),
        shape: 'area',
      },
      {
        key: 'visitors',
        label: this.texts.of('visitors'),
        values: daily.map(({ visitors }) => visitors),
        shape: 'line',
      },
    ];
  });
  private readonly comparison = computed(() => {
    const summary = this.summary();

    return summary === null ? null : comparisonOf(summary);
  });
  protected readonly reference = computed<TrendReference | null>(() => {
    const comparison = this.comparison();

    if (comparison?.kind !== 'ready') return null;
    const { average } = comparison;

    return { label: this.texts.of('before', { count: this.averageText(average) }), value: average };
  });
  /** A day on which only missing pages were requested was counted, although both series are 0. */
  protected readonly counted = computed(
    () =>
      this.summary()?.daily.map(
        ({ visitors, pageViews, notFound }) => visitors + pageViews + notFound > 0,
      ) ?? null,
  );
  /** What a person without a mouse could not find out: when the next range opens, and why there is no comparison. */
  protected readonly notes = computed<readonly string[]>(() => {
    const summary = this.summary();
    const comparison = this.comparison();

    if (summary === null || comparison === null) return [];
    const closed = USAGE_RANGES.map(({ range }) => this.texts.closed(summary, range)).find(
      reason => reason !== null,
    );

    return [this.comparisonNote(comparison), closed ?? null].filter(note => note !== null);
  });
  /** The free part before the first stored day: the retention removed it, or counting had not begun. */
  protected readonly kept = computed(() => {
    const summary = this.summary();

    return summary !== null && removedByRetention(summary)
      ? this.texts.of('kept', this.retention())
      : null;
  });

  private comparisonNote(comparison: ComparisonState): string | null {
    if (comparison.kind === 'ready') return null;
    if (comparison.kind === 'never') return this.texts.of('notCompared', this.retention());
    const from = this.texts.day(comparison.from);

    return comparison.resumed === null
      ? this.texts.of('comparedFrom', { day: from })
      : this.texts.of('comparedPaused', { day: this.texts.day(comparison.resumed), from });
  }

  /** Whole numbers from 1 on, below that one decimal; what would round to nothing is "less than 0.1". */
  private averageText(average: number): string {
    if (average >= 1 || average === 0) {
      return this.texts.number(average, { maximumFractionDigits: 0 });
    }

    return average < SMALLEST
      ? this.texts.of('under', { value: this.texts.number(SMALLEST) })
      : this.texts.number(average, { maximumFractionDigits: 1 });
  }

  private retention(): { readonly days: string } {
    return { days: this.texts.days(this.summary()?.retentionDays ?? 0) };
  }
}
