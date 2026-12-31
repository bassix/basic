import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import type { UsageRanked } from '@basic/api';
import {
  Button,
  ButtonGroup,
  Card,
  Dialog,
  type RankItem,
  RankList,
  type TrendView,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoPipe } from '@jsverse/transloco';

import {
  AdminPageActions,
  AdminPageLabel,
} from '../../../../features/admin-layout/admin-page-label';
import { focusAfterRetry } from '../focus-after-retry';
import { UsageFeed } from '../usage-feed';
import { daysOf, isHomePath, shiftDay } from '../usage-figures';
import { UsageKeyFigures } from '../usage-key-figures/usage-key-figures';
import { UsageLink } from '../usage-link/usage-link';
import { UsageProblem } from '../usage-problem/usage-problem';
import { UsageRanges } from '../usage-ranges/usage-ranges';
import { UsageTexts } from '../usage-texts';
import { UsageTrend } from '../usage-trend/usage-trend';

type RankingKey = 'pages' | 'referrers' | 'missing';

interface Ranking {
  readonly key: RankingKey;
  readonly items: readonly RankItem[];
}

/** Lines of a ranking on the page; the dialog shows all of them, and every name in full. */
const TOP = 5;

/**
 * The page Statistics (R-34-50): is the website visited, more or less than before, which pages are read, where do
 * people come from and is something wrong. One range in the page head applies to everything. Names of a ranking are
 * text that anybody can send (a missing address): they are only ever interpolated, never a link or markup.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    Button,
    ButtonGroup,
    Card,
    Dialog,
    RankList,
    TranslocoPipe,
    UsageKeyFigures,
    UsageLink,
    UsageProblem,
    UsageRanges,
    UsageTrend,
  ],
  providers: [UsageFeed],
  selector: 'bx-statistics-page',
  styleUrl: './statistics-page.scss',
  templateUrl: './statistics-page.html',
})
export class StatisticsPage {
  protected readonly feed = inject(UsageFeed);
  protected readonly texts = inject(UsageTexts);
  protected readonly website = inject(AdminLanguage).website;
  protected readonly mayOpenModules = inject(AdminSession).can('modules.read');

  protected readonly top = TOP;
  protected readonly view = signal<TrendView>('chart');
  protected readonly summary = this.feed.summary;

  protected readonly state = this.feed.state;
  protected readonly hasRanges = computed(() => ['figures', 'failed'].includes(this.state()));

  /** The chosen days and, while they are compared, the whole period before; known before the figures arrive. */
  protected readonly period = computed(() => {
    if (!this.hasRanges()) return null;
    const summary = this.summary();
    const days = daysOf(this.feed.range());
    const to = summary?.to ?? new Date().toISOString().slice(0, 10);
    const from = shiftDay(to, 1 - days);
    const shown = this.texts.period(from, to);

    // the figures of the range before stay until the new ones arrive: until then the comparison is taken for granted
    if (summary !== null && !this.feed.stale() && summary.previous === null) {
      return this.texts.of('period', shown);
    }
    const before = this.texts.period(shiftDay(from, -days), shiftDay(from, -1));

    return this.texts.of('periodCompared', {
      ...shown,
      beforeFrom: before.from,
      beforeTo: before.to,
    });
  });
  protected readonly quiet = computed(() => {
    const quiet = this.summary()?.quiet;

    return quiet
      ? {
          heading: this.texts.of('quiet.title', { day: this.texts.day(quiet.since) }),
          text: this.texts.of('quiet.text', { count: this.texts.number(quiet.average) }),
        }
      : null;
  });

  protected readonly rankings = computed<readonly Ranking[]>(() => {
    const summary = this.summary();
    const items = (ranked: readonly UsageRanked[] = []): readonly RankItem[] =>
      ranked.map(({ name, hits }) => ({ name, count: hits }));

    return [
      { key: 'pages', items: items(summary?.pages).map(item => this.named(item)) },
      { key: 'referrers', items: items(summary?.referrers) },
      { key: 'missing', items: items(summary?.notFound) },
    ];
  });

  /** The ranking the dialog shows; it stays while the dialog closes, so its content does not vanish first. */
  protected readonly complete = signal<RankingKey>('pages');
  protected readonly completeOpen = signal(false);
  protected readonly completeItems = computed(
    () => this.rankings().find(({ key }) => key === this.complete())?.items ?? [],
  );
  protected readonly completeTitle = computed(() =>
    this.texts.of('allTitle', {
      title: this.texts.of(`${this.complete()}.title`),
      range: this.texts.of(`range${daysOf(this.summary()?.range ?? this.feed.range())}`),
    }),
  );
  /** Only a page view belongs to the page views; an origin is known for a part of the visits. */
  protected readonly completeTotal = computed(() =>
    this.complete() === 'pages' ? this.summary()?.pageViews : undefined,
  );

  constructor() {
    focusAfterRetry(this.feed);
    const label = inject(AdminPageLabel);

    // the page carries the name of the module; its entry in the sidebar says what the page is among the entries
    effect(() => label.set(this.texts.name()));
    inject(DestroyRef).onDestroy(() => label.set(null));
  }

  protected showAll(key: RankingKey): void {
    this.complete.set(key);
    this.completeOpen.set(true);
  }

  private named(item: RankItem): RankItem {
    return isHomePath(item.name) ? { ...item, note: this.texts.of('pages.home') } : item;
  }
}
