import {
  computed,
  effect,
  Injectable,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import {
  AdminDashboardApi,
  ModuleState,
  toApiError,
  type UsageRange,
  type UsageSummary,
} from '@basic/api';

import { rangeChoice } from './usage-figures';

/** What the area shows: figures (or their shapes), or one sentence that says why there are none. */
export type UsageState = 'figures' | 'never' | 'off' | 'failed';

/**
 * The usage figures of the chosen range for the page Statistics and its tile on the dashboard; each provides its own.
 * - It starts with 30 days. A website that has counted for less than eight days shows seven instead, without a jump:
 *   the first answer only says so and is not shown.
 * - While another range loads, the figures of the last one stay (`stale`), so nothing on the page moves. If it cannot
 *   be loaded, they stay as well and the range goes back to them.
 * - With the module off nothing is requested.
 */
@Injectable()
export class UsageFeed {
  private readonly api = inject(AdminDashboardApi);
  private readonly modules = inject(ModuleState);

  private readonly wanted = signal<UsageRange>('30d');
  private readonly active = computed(() => this.modules.active('statistics'));
  private readonly answer = rxResource({
    params: () => (this.active() ? this.wanted() : undefined),
    stream: ({ params }) => this.api.usage(params),
  });
  private readonly received = computed(() => (this.answer.hasValue() ? this.answer.value() : null));
  private readonly shown = linkedSignal<UsageSummary | null, UsageSummary | null>({
    source: this.received,
    computation: (summary, previous) =>
      summary === null || !this.fits(summary) ? (previous?.value ?? null) : summary,
  });
  /** The HTTP status of a failed request, 0 without an answer; null while nothing failed. */
  private readonly errorStatus = computed(() => {
    const error = this.answer.error();

    return error === undefined ? null : toApiError(error).status;
  });
  private readonly retried = signal(false);

  /** The figures to show, null before the first ones. */
  public readonly summary = this.shown.asReadonly();

  public readonly state = computed<UsageState>(() => {
    const summary = this.summary();

    // the server answers 404 when somebody else switched the module off while this page was open
    if (!this.active() || summary?.enabled === false || this.errorStatus() === 404) return 'off';
    if (summary === null) return this.errorStatus() === null ? 'figures' : 'failed';

    return summary.since === null ? 'never' : 'figures';
  });
  /** The status to report beside the last figures or instead of them; null while nothing failed. */
  public readonly problem = computed(() => (this.state() === 'off' ? null : this.errorStatus()));

  /** The range on the screen: the chosen one, or the one of the figures that stay after a failed change. */
  public readonly range = computed(() =>
    this.problem() === null ? this.wanted() : (this.summary()?.range ?? this.wanted()),
  );
  /** The figures shown belong to the range before; the new ones are on their way. */
  public readonly stale = computed(
    () => this.summary() !== null && this.summary()?.range !== this.range(),
  );
  public readonly retrying = computed(() => this.problem() !== null && this.answer.isLoading());
  /** A repeated request brought figures: the button that had the focus is gone. */
  public readonly recovered = computed(
    () => this.retried() && this.problem() === null && !this.answer.isLoading(),
  );

  constructor() {
    effect(() => {
      const summary = this.received();

      if (summary !== null && !this.fits(summary)) this.wanted.set('7d');
    });
  }

  public choose(range: UsageRange): void {
    // the range that failed can be chosen again
    if (range === untracked(this.wanted) && untracked(this.problem) !== null) this.reload();
    this.wanted.set(range);
  }

  public reload(): void {
    this.retried.set(true);
    this.answer.reload();
  }

  public settle(): void {
    this.retried.set(false);
  }

  /** An answer without figures (counting is off, nothing counted yet) says the same for every range. */
  private fits(summary: UsageSummary): boolean {
    return !summary.enabled || summary.since === null || rangeChoice(summary, summary.range).open;
  }
}
