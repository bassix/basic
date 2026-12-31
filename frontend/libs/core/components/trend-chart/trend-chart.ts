import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { formatDate, formatNumber } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { UniqueId } from '../form-field/unique-id';
import { injectLocale } from '../format/locale';
import { Skeleton } from '../skeleton/skeleton';
import { Table, type TableColumn, type TableRow } from '../table/table';

import {
  emptyDays,
  isEmptyDay,
  nearestDay,
  type TrendData,
  type TrendFrame,
  type TrendSeries,
  trendDrawing,
} from './trend-geometry';

export type { TrendSeries } from './trend-geometry';

/** A constant value to compare with, drawn as a dashed line and named in the legend. */
export interface TrendReference {
  readonly label: string;
  readonly value: number;
}

export type TrendView = 'chart' | 'table';
export type TrendSize = 'tile' | 'page';

const WEEK = 7;
/** Root font size of a browser without enlarged text. */
const ROOT_SIZE = 16;

/** Days a key moves the marked day by; Home and End go to the edges. */
const KEYS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageUp: WEEK,
  PageDown: -WEEK,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
};

/** Width of the value box in design pixels, only to decide on which side of the day it stands. */
const BOX_WIDTH = 190;

/**
 * One or two values per day over a range of days: the first series as an area or a line, the second beside it, with
 * quiet round guide lines from 0, a legend and the values of a day on pointing, tapping or with the arrow keys.
 * - `view`: the drawing, or the same days as a table in a box of the same height, the newest day first. The table is
 *   the complete equivalent for people who do not use the drawing.
 * - `since`: days before the first counted day are not drawn as zeros; the free part says from when on it was counted.
 *   A day that is over and holds only zeros gets a grey circle: the data cannot tell "no visit" from "not counted".
 *   `counted` tells it apart where more was counted than the series show.
 * - `openEnd`: the last day is not over, its part of the line is dotted.
 * The height comes from the stylesheet and the width is measured afterwards, so nothing moves on the page. Colours are
 * the roles `chart-1` and `chart-2`. A brand can have two colours that look alike, so the series differ without them:
 * the first is an unbroken line with filled points, the second is dashed with rings, and the legend shows the same.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.aria-label]': 'label()',
    '[attr.data-size]': 'size()',
    '[style.--bx-trend-room]': 'px(cursor()?.room)',
    '[style.--bx-trend-since-left]': 'px(drawing()?.before?.left)',
    '[style.--bx-trend-since-top]': 'px(drawing()?.before?.y)',
    '[style.--bx-trend-since-width]': 'sinceWidth()',
    '(document:pointerdown)': 'leaveOutside($event)',
    '(document:keydown.escape)': 'close($event)',
    role: 'group',
  },
  imports: [NgTemplateOutlet, Skeleton, Table, TranslocoPipe],
  selector: 'bx-trend-chart',
  styleUrls: ['./trend-chart.scss', './trend-chart-overlay.scss'],
  templateUrl: './trend-chart.html',
})
export class TrendChart {
  /** Accessible name of the chart and its table, such as "Visits per day". */
  public readonly label = input.required<string>();
  /** The days as `YYYY-MM-DD`, oldest first. */
  public readonly days = input.required<readonly string[]>();
  /** One or two series with one value per day. */
  public readonly series = input.required<readonly TrendSeries[]>();
  public readonly reference = input<TrendReference | null>(null);
  /** First counted day (`YYYY-MM-DD`); leave it out when every day was counted. */
  public readonly since = input<string | null>(null);
  /** Says in the free part why the earlier days hold nothing; without it "Counted since" with the day of `since`. */
  public readonly sinceText = input<string | null>(null);
  /** The last day is today and not over. */
  public readonly openEnd = input(false);
  /** Per day whether anything was counted, also what the series do not show; without it a day of zeros is empty. */
  public readonly counted = input<readonly boolean[] | null>(null);
  /** Short remarks at the end of the legend. */
  public readonly notes = input<readonly string[]>([]);
  public readonly view = input<TrendView>('chart');
  public readonly size = input<TrendSize>('page');
  /** Shows the shapes of the legend and the plot in their final measures until the first values arrive. */
  public readonly loading = input(false);

  protected readonly gradient = inject(UniqueId).next('bx-trend');
  /** The day the pointer or the keyboard marks; a new range or view starts without one. */
  protected readonly marked = linkedSignal<readonly unknown[], number | null>({
    source: () => [this.days(), this.view()],
    computation: () => null,
  });

  private readonly document = inject(DOCUMENT);
  private readonly locale = injectLocale();
  private readonly transloco = inject(TranslocoService);
  /** The loaded texts of the language: reading it repeats a computed text once the catalogue arrives. */
  private readonly catalogue = toSignal(this.transloco.selectTranslation());
  private readonly frame = signal<TrendFrame | null>(null);

  protected readonly data = computed<TrendData>(() => {
    const since = this.since();
    const days = this.days().length;
    const from = since === null ? 0 : this.days().findIndex(day => day >= since);

    return {
      days,
      series: this.series(),
      reference: this.reference()?.value ?? null,
      // a first day after the last one leaves every day uncounted
      from: from === -1 ? days : from,
      openEnd: this.openEnd(),
      counted: this.counted(),
    };
  });
  protected readonly drawing = computed(() => {
    const frame = this.frame();
    const last = this.days().length - 1;

    return frame === null
      ? null
      : trendDrawing(this.data(), frame, {
          number: value => formatNumber(value, this.locale()),
          day: (index, narrow) =>
            this.openEnd() && index === last
              ? this.translate('trend.today')
              : this.axisDay(index, narrow),
        });
  });
  protected readonly hasEmptyDays = computed(() => emptyDays(this.data()).length > 0);
  protected readonly countedSince = computed(() => {
    const since = this.since();

    if (since === null || this.data().from === 0) return null;

    return (
      this.sinceText() ??
      this.translate('trend.since', { day: this.day(since, { day: 'numeric', month: 'long' }) })
    );
  });
  /** Measured like the drawing, and never more than the chart has room for until it measures again (issue 2696). */
  protected readonly sinceWidth = computed(() => {
    const before = this.drawing()?.before;

    return before ? `min(${String(before.width)}px, 100% - ${String(before.left)}px)` : null;
  });
  /** The marked day with its line, dots and value box; null while no day is marked. */
  protected readonly cursor = computed(() => {
    const drawing = this.drawing();
    const index = this.marked();

    if (drawing === null || index === null) return null;
    const { frame, xOf, yOf } = drawing;
    const x = xOf(index);
    const gap = 14 * frame.unit;
    const mirrored = x + gap + BOX_WIDTH * frame.unit > frame.width;

    return {
      index,
      x,
      title: this.dayTitle(index),
      missing: this.missing(index),
      values: this.series().map(({ key, label, values }) => ({
        key,
        label,
        text: formatNumber(values[index] ?? 0, this.locale()),
        y: yOf(values[index] ?? 0),
      })),
      counted: index >= this.data().from,
      mirrored,
      /** Room between the edge of the plot and the box; it shrinks before the box would leave the plot. */
      room: (mirrored ? frame.width - x : x) + gap,
    };
  });
  /** What a screen reader hears: the marked day, or the last one while none is marked. */
  protected readonly spoken = computed(() => {
    const index = this.marked() ?? this.days().length - 1;
    const values = this.series().map(
      series => `${series.label} ${formatNumber(series.values[index] ?? 0, this.locale())}`,
    );

    return `${this.dayTitle(index)}: ${this.missing(index) ?? values.join(', ')}`;
  });

  protected readonly columns = computed<readonly TableColumn[]>(() => [
    { key: 'day', label: this.translate('trend.day') },
    ...this.series().map(({ key, label }): TableColumn => ({ key, label, type: 'number' })),
  ]);
  /** The counted days, newest first. */
  protected readonly rows = computed<readonly TableRow[]>(() =>
    this.days()
      .map((_, index) => ({
        day: this.dayTitle(index, 'short'),
        ...Object.fromEntries(this.series().map(({ key, values }) => [key, values[index] ?? 0])),
      }))
      .slice(this.data().from)
      .reverse(),
  );

  /** Closes the table with the reason why it holds no earlier day. */
  protected readonly firstRow = computed<TableRow | undefined>(() => {
    const day = this.countedSince();

    return day === null ? undefined : { day };
  });

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      const observer =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.measure());

      observer?.observe(this.box().nativeElement);
      this.measure();
      destroyRef.onDestroy(() => observer?.disconnect());
    });
  }

  protected px(length: number | undefined): string | null {
    return length === undefined ? null : `${String(length)}px`;
  }

  /** Marks the day nearest to the pointer: nobody has to hit a dot. */
  protected point(event: PointerEvent): void {
    const drawing = this.drawing();

    if (drawing !== null) {
      const { left } = this.box().nativeElement.getBoundingClientRect();

      this.marked.set(nearestDay(drawing, this.days().length, event.clientX - left));
    }
  }

  /** A mouse that leaves takes the box with it; after a touch the box stays to be read. */
  protected leave(event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.marked.set(null);
  }

  protected leaveOutside(event: Event): void {
    if (this.marked() !== null && !this.box().nativeElement.contains(event.target as Node)) {
      this.marked.set(null);
    }
  }

  /** Escape closes the values wherever the focus is, also those under the mouse; a dialog around the chart stays. */
  protected close(event: Event): void {
    if (this.marked() !== null) {
      event.preventDefault();
      this.marked.set(null);
    }
  }

  /** Tab shows the last day at once; a press has marked its day before the focus arrives. */
  protected focus(): void {
    this.marked.update(index => index ?? this.days().length - 1);
  }

  protected press(event: KeyboardEvent): void {
    const last = this.days().length - 1;
    const step = KEYS[event.key];

    if (step !== undefined) {
      event.preventDefault();
      this.marked.update(index => Math.min(last, Math.max(0, (index ?? last) + step)));
    }
  }

  private measure(): void {
    const { clientWidth: width, clientHeight: height } = this.box().nativeElement;
    const root = this.document.documentElement;
    const size = this.document.defaultView?.getComputedStyle(root).fontSize ?? '';
    const unit = (Number.parseFloat(size) || ROOT_SIZE) / ROOT_SIZE;
    const frame = this.frame();

    if (width !== frame?.width || height !== frame.height || unit !== frame.unit) {
      this.frame.set({ width, height, unit });
    }
  }

  private missing(index: number): string | null {
    if (index < this.data().from) return this.translate('trend.notYet');

    return isEmptyDay(this.data(), index) ? this.translate('trend.nothing') : null;
  }

  private dayTitle(index: number, weekday: 'long' | 'short' = 'long'): string {
    const day = this.day(this.days()[index], { weekday, day: 'numeric', month: 'long' });

    return this.openEnd() && index === this.days().length - 1
      ? this.translate('trend.soFar', { day })
      : day;
  }

  private axisDay(index: number, narrow: boolean): string {
    const short = this.days().length <= WEEK;

    return this.day(
      this.days()[index],
      short
        ? { weekday: 'short', ...(narrow ? {} : { day: 'numeric' }) }
        : { day: 'numeric', month: 'short' },
    );
  }

  /** The days are calendar days of the counter (UTC), never shifted into the time zone of the reader. */
  private day(iso: string | undefined, options: Intl.DateTimeFormatOptions): string {
    return iso === undefined
      ? ''
      : formatDate(Date.parse(iso), this.locale(), { ...options, timeZone: 'UTC' });
  }

  /** Empty until the catalogue of the language is loaded, so nobody sees a key. */
  private translate(key: string, params?: Record<string, unknown>): string {
    return this.catalogue() === undefined
      ? ''
      : this.transloco.translate<string>(key, params, this.locale());
  }
}
