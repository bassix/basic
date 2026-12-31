import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { FormatNumber } from '../format/format';

/** One line of a ranking: a name and how often it was counted. */
export interface RankItem {
  /** Shown as text, never as a link or markup: anybody can send an address. */
  readonly name: string;
  readonly count: number;
  /** A short addition in plain words, such as "Home page" beside `/de`. */
  readonly note?: string;
}

interface RankLine extends RankItem {
  /** Length of the bar in percent of the longest one. */
  readonly bar: number;
  readonly share: number;
}

const lengthOf = (count: number, longest: number): number =>
  longest === 0 ? 0 : Math.round((count / longest) * 1000) / 10;

/**
 * A ranking of names by a count: the name, the number and a thin bar whose length compares it with the first one. Use
 * it beside a chart for the largest few of many names; `bx-table` is for rows with several values.
 * - A long name stays on one line with an ellipsis; with `wrap` it breaks and is shown completely. `cut()` says that a
 *   name does not fit: offer the list with `wrap` then, because touch and keyboard cannot open the title of a name.
 * - `shareOf` adds the part of a total in percent, `columns="2"` sets the list in two columns from `md` up.
 * - `room` reserves the height of that many lines, so a shorter list moves nothing below it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-columns]': 'columns()',
    '[attr.data-wrap]': 'wrap() ? "" : null',
    '[style.--bx-rank-rows]': 'grid()',
  },
  imports: [FormatNumber],
  selector: 'bx-rank-list',
  styleUrl: './rank-list.scss',
  templateUrl: './rank-list.html',
})
export class RankList {
  /** Accessible name of the list. */
  public readonly label = input.required<string>();
  /** The lines, the largest first. */
  public readonly items = input.required<readonly RankItem[]>();
  /** Heading of the names, such as "Page". */
  public readonly nameLabel = input.required<string>();
  /** Heading of the numbers, such as "Views". */
  public readonly countLabel = input.required<string>();
  /** Heading of the share; shown together with `shareOf`. */
  public readonly shareLabel = input<string>();
  /** The total a share refers to; leave it out for a list without shares. */
  public readonly shareOf = input<number>();
  public readonly columns = input<1 | 2>(1);
  public readonly wrap = input(false);
  /** Says why the list has no line. */
  public readonly empty = input('');
  /** Lines whose height is kept free, also when there are fewer. */
  public readonly room = input(0);
  /** Shows the shapes of `room` lines in their final measures until the first names arrive. */
  public readonly loading = input(false);

  protected readonly percent: Intl.NumberFormatOptions = {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  };
  protected readonly shares = computed(() => (this.shareOf() ?? 0) > 0);
  protected readonly lines = computed(() => {
    const total = this.shareOf() ?? 0;
    const longest = this.items()[0]?.count ?? 0;

    return this.items().map(
      (item): RankLine => ({
        ...item,
        bar: lengthOf(item.count, longest),
        share: total > 0 ? item.count / total : 0,
      }),
    );
  });
  /** Lines of a column: one list flows through both columns, so a screen reader counts it once. */
  private readonly rows = computed(() =>
    Math.max(1, Math.ceil(this.items().length / this.columns())),
  );
  protected readonly grid = computed(() => `repeat(${this.rows()}, auto)`);
  protected readonly heads = computed(() =>
    this.items().length > this.rows() ? ['first', 'second'] : ['first'],
  );
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');
  private readonly shortened = signal(false);
  /** At least one name does not fit on its line. */
  public readonly cut = this.shortened.asReadonly();

  /** Empty lines up to `room`. */
  protected readonly spare = computed(() =>
    Array.from({ length: Math.max(0, this.room() - this.items().length) }, (_, index) => index),
  );

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterRenderEffect({
      read: () => {
        this.lines();
        this.measure();
      },
    });
    afterNextRender(() => {
      const observer =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.measure());

      observer?.observe(this.list().nativeElement);
      destroyRef.onDestroy(() => observer?.disconnect());
    });
  }

  private measure(): void {
    const names = this.list().nativeElement.querySelectorAll('.name');

    this.shortened.set(Array.from(names).some(name => name.scrollWidth > name.clientWidth));
  }
}
