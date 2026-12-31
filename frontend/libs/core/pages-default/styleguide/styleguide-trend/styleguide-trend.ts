import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Button, ButtonGroup, TrendChart, type TrendView } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** Fixed example days, so the page looks the same on every day: the 30 days up to 30 November 2026. */
export const TREND_DAYS: readonly string[] = Array.from({ length: 30 }, (_, index) =>
  new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
);
const VIEWS = [
  42, 88, 96, 91, 84, 70, 38, 45, 102, 110, 98, 0, 72, 41, 48, 107, 165, 121, 94, 77, 40, 46, 99,
  104, 97, 88, 74, 43, 51, 36,
];
const VISITORS = [
  16, 33, 37, 34, 31, 27, 15, 17, 39, 41, 36, 0, 27, 16, 19, 40, 57, 44, 35, 29, 15, 18, 37, 39, 36,
  33, 28, 16, 20, 14,
];
const WEEK = 7;

/** The trend chart (issue 2615): a longer range with a comparison, the same days as a table, and the first days. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ButtonGroup, StyleguideNotes, StyleguideSection, TranslocoPipe, TrendChart],
  selector: 'bx-styleguide-trend',
  styleUrl: './styleguide-trend.scss',
  templateUrl: './styleguide-trend.html',
})
export class StyleguideTrend {
  protected readonly view = signal<TrendView>('chart');
  protected readonly days = TREND_DAYS;
  protected readonly views = VIEWS;
  protected readonly visitors = VISITORS;
  protected readonly week = {
    days: TREND_DAYS.slice(-WEEK),
    since: '2026-11-28',
    views: [0, 0, 0, 0, 19, 34, 9],
    visitors: [0, 0, 0, 0, 6, 11, 4],
  };
  protected readonly notes = ['slider', 'pointer', 'table', 'colour'].map(
    key => `styleguide.display.notes.trend.${key}`,
  );
  protected readonly code = `<bx-trend-chart
  label="Visits per day"
  [days]="['2026-11-01', '2026-11-02', '2026-11-03']"
  [series]="[
    { key: 'views', label: 'Page views', values: [42, 88, 96], shape: 'area' },
    { key: 'visitors', label: 'Visitors', values: [16, 33, 37], shape: 'line' },
  ]"
  [reference]="{ label: 'Page views before, 84 a day on average', value: 84 }"
  [since]="firstCountedDay"
  [openEnd]="true"
  [view]="view()"
  size="tile"
/>`;
}
