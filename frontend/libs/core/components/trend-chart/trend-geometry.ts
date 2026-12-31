/** One series of a trend chart: `area` for the leading value, `line` for a second one compared with it. */
export interface TrendSeries {
  readonly key: string;
  readonly label: string;
  /** One value per day, in the order of the days. */
  readonly values: readonly number[];
  readonly shape: 'area' | 'line';
}

/** The measured box of the plot in CSS pixels; `unit` is the size of one design pixel (enlarged text, wide screens). */
export interface TrendFrame {
  readonly width: number;
  readonly height: number;
  readonly unit: number;
}

export interface TrendData {
  /** Number of days, at least one. */
  readonly days: number;
  readonly series: readonly TrendSeries[];
  readonly reference: number | null;
  /** Index of the first counted day; the days before it are not drawn. */
  readonly from: number;
  /** The last day is not over. */
  readonly openEnd: boolean;
  /** Per day whether anything was counted; null when a day of zeros means that nothing was. */
  readonly counted: readonly boolean[] | null;
}

export interface TrendTexts {
  readonly day: (index: number, narrow: boolean) => string;
  readonly number: (value: number) => string;
}

export type TextAnchor = 'start' | 'middle' | 'end';

export interface TrendPoint {
  readonly x: number;
  readonly y: number;
}

export interface TrendText extends TrendPoint {
  readonly anchor: TextAnchor;
  readonly text: string;
}

/** The number of a day, written at the curve. */
export interface TrendValue extends TrendText {
  readonly index: number;
}

export interface TrendTick {
  readonly y: number;
  readonly text: string;
}

export interface TrendLine {
  readonly key: string;
  /** Path of the days that are over. */
  readonly closed: string;
  /** Path from yesterday to a last day that is not over. */
  readonly open: string;
  /** The filled path of an `area`, empty for a `line`. */
  readonly area: string;
  /** Days marked with a dot: every day of a short range. */
  readonly dots: readonly TrendPoint[];
  /** The last day while it is not over. */
  readonly end: TrendPoint | null;
}

/** The plot inside the frame: its edges and where a day and a value lie. */
export interface TrendPlot {
  readonly frame: TrendFrame;
  /** A phone: fewer and shorter day labels, and the value box covers much of the plot. */
  readonly narrow: boolean;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly base: number;
  readonly xOf: (index: number) => number;
  readonly yOf: (value: number) => number;
}

export interface TrendDrawing extends TrendPlot {
  /** Every day carries its number, so the numbers of the other days stay while one is marked. */
  readonly numbered: boolean;
  readonly ticks: readonly TrendTick[];
  readonly days: readonly TrendText[];
  readonly lines: readonly TrendLine[];
  readonly reference: number | null;
  /** Days that are over and hold nothing, as small circles on the base line. */
  readonly empty: readonly TrendPoint[];
  /** Numbers written at the curve: every day of a short range if they fit, else only the highest one. */
  readonly values: readonly TrendValue[];
  /** The highest day while only that one is named. */
  readonly peak: TrendPoint | null;
  /** The free part before the first counted day, null when it is too narrow for a text. */
  readonly before: { readonly left: number; readonly width: number; readonly y: number } | null;
}

/** Up to this many days every day has its label, its dot and its number. */
const SHORT_RANGE = 7;
/** Below this width (design pixels) the labels are fewer and shorter. */
const NARROW = 500;
/** Free room (design pixels) that holds "Counted since 21 December" on at most two or three lines. */
const TEXT_ROOM = 120;
/** Average width of a character of a day and of a number at 12 design pixels, rounded up so that nothing touches. */
const LETTER = 6.1;
const DIGIT = 6.4;
const LABEL_GAP = 3;
const INSET = { top: 22, right: 6, bottom: 26, left: 40 };

const STEPS = [1, 2, 2.5, 5, 10];

/** Round values from 0 to at least `max`, at most five; whole numbers only, because days are counted. */
export function trendTicks(max: number): readonly number[] {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step =
    STEPS.map(factor => factor * magnitude).find(
      value => Number.isInteger(value) && max / value <= 4,
    ) ?? 1;
  const count = Math.max(1, Math.ceil(max / step));

  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

const coordinate = (value: number): string => String(Math.round(value * 10) / 10);
const at = ({ x, y }: TrendPoint): string => `${coordinate(x)} ${coordinate(y)}`;

/**
 * The segments of a monotone cubic curve (Fritsch and Carlson) between the points: it passes through every value and
 * never rises above or falls below its two neighbours, so the curve invents no peak and never leaves the base line.
 */
export function monotoneSegments(points: readonly TrendPoint[]): readonly string[] {
  const spans = points.slice(1).map((next, index) => {
    const start = points[index] ?? next;

    return { start, next, width: next.x - start.x, slope: (next.y - start.y) / (next.x - start.x) };
  });
  const tangents = points.map((_, index) => {
    const before = spans[index - 1];
    const after = spans[index];

    if (before === undefined || after === undefined) return (before ?? after)?.slope ?? 0;
    if (before.slope * after.slope <= 0) return 0;

    return (
      (3 * (before.width + after.width)) /
      ((2 * after.width + before.width) / before.slope +
        (after.width + 2 * before.width) / after.slope)
    );
  });

  return spans.map(({ start, next, width }, index) => {
    const leave = { x: start.x + width / 3, y: start.y + ((tangents[index] ?? 0) * width) / 3 };
    const arrive = { x: next.x - width / 3, y: next.y - ((tangents[index + 1] ?? 0) * width) / 3 };

    return `C${at(leave)} ${at(arrive)} ${at(next)}`;
  });
}

/** Places the plot: the scale gets the room its longest number needs. Null when the frame is too small. */
function plotOf(
  days: number,
  frame: TrendFrame,
  ticks: readonly number[],
  scale: readonly string[],
): TrendPlot | null {
  const { unit } = frame;
  const last = days - 1;
  const highest = ticks.at(-1) ?? 1;
  const left = Math.max(INSET.left, 8 + Math.max(...scale.map(text => text.length)) * DIGIT) * unit;
  const right = frame.width - INSET.right * unit;
  const top = INSET.top * unit;
  const base = frame.height - INSET.bottom * unit;

  if (right <= left || base <= top || last < 0) return null;

  return {
    frame,
    narrow: frame.width < NARROW * unit,
    left,
    right,
    top,
    base,
    xOf: index => (last === 0 ? right : left + ((right - left) * index) / last),
    yOf: value => base - ((base - top) * value) / highest,
  };
}

function dayLabels(
  { days }: TrendData,
  { frame, narrow, xOf }: TrendPlot,
  text: TrendTexts['day'],
): readonly TrendText[] {
  const step = days <= SHORT_RANGE ? 1 : days <= 31 ? 7 : narrow ? 28 : 14;
  const y = frame.height - 4 * frame.unit;
  const last = days - 1;
  const labels: TrendText[] = [];
  let free = Number.POSITIVE_INFINITY;

  // from the last day backwards, so the newest label always stays when two would touch
  for (let index = last; index >= 0; index -= step) {
    const label = text(index, narrow);
    const width = label.length * LETTER * frame.unit;
    const anchor = index === last ? 'end' : index === 0 ? 'start' : 'middle';
    const x = index === last ? frame.width : xOf(index);
    const start = anchor === 'end' ? x - width : anchor === 'start' ? x : x - width / 2;

    if (start + width <= free) {
      labels.push({ x, y, anchor, text: label });
      free = start - LABEL_GAP * frame.unit;
    }
  }

  return labels;
}

/** The indexes of the days from the first counted one on. */
const countedDays = ({ days, from }: TrendData): readonly number[] =>
  Array.from({ length: Math.max(0, days - from) }, (_, index) => from + index);

function seriesLine(
  series: TrendSeries,
  data: TrendData,
  { xOf, yOf, base }: TrendPlot,
): TrendLine {
  const points = countedDays(data).map(index => ({
    x: xOf(index),
    y: yOf(series.values[index] ?? 0),
  }));
  const segments = monotoneSegments(points);
  const over = data.openEnd ? segments.slice(0, -1) : segments;
  const start = points[0] ?? { x: 0, y: base };
  const turn = points.at(-2);

  return {
    key: series.key,
    closed: over.length > 0 ? `M${at(start)}${over.join('')}` : '',
    open: data.openEnd && turn !== undefined ? `M${at(turn)}${segments.at(-1) ?? ''}` : '',
    area:
      series.shape === 'area' && segments.length > 0
        ? `M${at(start)}${segments.join('')}V${coordinate(base)}H${coordinate(start.x)}Z`
        : '',
    dots: data.days <= SHORT_RANGE ? (data.openEnd ? points.slice(0, -1) : points) : [],
    end: data.openEnd ? (points.at(-1) ?? null) : null,
  };
}

/** The numbers at the curve of the first series: all of a short range if they fit side by side, else the highest. */
function valueTexts(
  data: TrendData,
  { frame, left, right, xOf, yOf }: TrendPlot,
  number: TrendTexts['number'],
): Pick<TrendDrawing, 'numbered' | 'values' | 'peak'> {
  const { unit } = frame;
  const last = data.days - 1;
  const values = data.series[0]?.values ?? [];
  const counted = countedDays(data);
  const widest = Math.max(...values.map(value => number(value).length));
  const numbered =
    data.days <= SHORT_RANGE &&
    last > 0 &&
    (right - left) / last >= (widest * DIGIT + LABEL_GAP) * unit;
  const textAt = (index: number, lift: number): TrendValue => {
    const text = number(values[index] ?? 0);
    const half = (text.length * DIGIT * unit) / 2;

    // the first number starts at its dot, clear of the scale; the last one ends with the plot
    return {
      index,
      x: Math.min(Math.max(xOf(index), left + half - 4 * unit), frame.width - half),
      y: yOf(values[index] ?? 0) - lift * unit,
      anchor: 'middle',
      text,
    };
  };

  if (numbered) return { numbered, values: counted.map(index => textAt(index, 12)), peak: null };
  const highest = counted.reduce(
    (best, index) => ((values[index] ?? 0) > (values[best] ?? 0) ? index : best),
    data.from,
  );

  if ((values[highest] ?? 0) === 0) return { numbered, values: [], peak: null };

  return {
    numbered,
    values: [textAt(highest, 10)],
    // an open last day has its point already
    peak:
      data.openEnd && highest === last ? null : { x: xOf(highest), y: yOf(values[highest] ?? 0) },
  };
}

/** The complete drawing of a trend chart in the measured box: pure numbers and texts, no element. */
export function trendDrawing(
  data: TrendData,
  frame: TrendFrame,
  texts: TrendTexts,
): TrendDrawing | null {
  const ticks = trendTicks(
    Math.max(0, data.reference ?? 0, ...data.series.flatMap(series => series.values)),
  );
  const scale = ticks.map(tick => texts.number(tick));
  const plot = plotOf(data.days, frame, ticks, scale);

  if (plot === null) return null;
  const { xOf, yOf, left, base } = plot;
  const room = xOf(Math.min(data.from, data.days - 1)) - left;

  return {
    ...plot,
    ...valueTexts(data, plot, texts.number),
    ticks: ticks.map((tick, index) => ({ y: yOf(tick), text: scale[index] ?? '' })),
    days: dayLabels(data, plot, texts.day),
    lines: data.series.map(series => seriesLine(series, data, plot)),
    reference: data.reference === null ? null : yOf(data.reference),
    empty: emptyDays(data).map(index => ({ x: xOf(index), y: base })),
    before:
      data.from > 0 && room >= TEXT_ROOM * frame.unit
        ? { left, width: room, y: yOf(((ticks[1] ?? 0) + (ticks[2] ?? 0)) / 2) }
        : null,
  };
}

/** Nothing was counted on the day: neither a value of the series nor anything else the owner knows of. */
export const isEmptyDay = ({ series, counted }: TrendData, index: number): boolean =>
  counted === null
    ? series.every(({ values }) => (values[index] ?? 0) === 0)
    : counted[index] !== true;

/** The days from the first counted one on that are over and hold nothing. */
export function emptyDays(data: TrendData): readonly number[] {
  const over = data.openEnd ? data.days - 1 : data.days;

  return countedDays(data).filter(index => index < over && isEmptyDay(data, index));
}

/** The day nearest to a horizontal position in the plot. */
export function nearestDay({ left, right }: TrendPlot, days: number, x: number): number {
  const share = (x - left) / (right - left);

  return Math.min(days - 1, Math.max(0, Math.round(share * (days - 1))));
}
