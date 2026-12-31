import type { UsageRange, UsageSummary } from '@basic/api';
import { SUPPORTED_LOCALES } from '@basic/i18n';

const DAY = 86_400_000;

/** The ranges with the counted day from which each can be chosen: when it shows more than the shorter one. */
export const USAGE_RANGES = [
  { range: '7d', days: 7, from: 1 },
  { range: '30d', days: 30, from: 8 },
  { range: '90d', days: 90, from: 31 },
] as const satisfies readonly { range: UsageRange; days: number; from: number }[];

/** Moves a calendar day (`YYYY-MM-DD`, UTC) by a number of days. */
export const shiftDay = (day: string, by: number): string =>
  new Date(Date.parse(day) + by * DAY).toISOString().slice(0, 10);

/** The start page of a language, such as `/de`: the rankings add its name in plain words. */
export const isHomePath = (path: string): boolean =>
  path === '/' || SUPPORTED_LOCALES.some(locale => path === `/${locale}`);

export const daysOf = (range: UsageRange): number =>
  USAGE_RANGES.find(option => option.range === range)?.days ?? 0;

/** Counted days including today; 0 when nothing was ever counted. */
export const countedDays = ({ since, to }: Pick<UsageSummary, 'since' | 'to'>): number =>
  since === null ? 0 : Math.round((Date.parse(to) - Date.parse(since)) / DAY) + 1;

/** What a range offers: `true`, or why not: the day it opens, or null when days are not kept long enough. */
export type RangeChoice =
  | { readonly open: true }
  | { readonly open: false; readonly from: string | null };

export function rangeChoice(summary: UsageSummary, range: UsageRange): RangeChoice {
  const needed = USAGE_RANGES.find(option => option.range === range)?.from ?? 1;

  if (needed === 1 || countedDays(summary) >= needed) return { open: true };

  return {
    open: false,
    // today counts as well, so a retention of n days keeps n + 1 of them
    from:
      summary.since === null || summary.retentionDays + 1 < needed
        ? null
        : shiftDay(summary.since, needed - 1),
  };
}

export type ComparisonState =
  | { readonly kind: 'ready'; readonly average: number }
  /** `from`: the first day with a whole period before it. `resumed`: the end of a pause, if one is the reason. */
  | { readonly kind: 'later'; readonly from: string; readonly resumed: string | null }
  /** Days are not kept long enough for a period before. */
  | { readonly kind: 'never' };

export function comparisonOf(summary: UsageSummary): ComparisonState {
  const { range, previous, since, resumed, retentionDays } = summary;

  if (previous !== null) return { kind: 'ready', average: previous.pageViews / previous.days };
  const span = 2 * daysOf(range) - 1;
  const start = resumed ?? since;

  return start === null || retentionDays < span
    ? { kind: 'never' }
    : { kind: 'later', from: shiftDay(start, span), resumed };
}

/** Days after the end of the retention that may be missing on a quiet website: a day without a visit has no row. */
const ROWLESS_DAYS = 7;

/**
 * Whether the retention removed earlier days. Until the nightly clean-up one day more is stored, and the oldest days of
 * a quiet website may have no row. "Kept for N days" is true in every one of these cases, "counted since" is not.
 */
export const removedByRetention = ({ since, to, retentionDays }: UsageSummary): boolean =>
  since !== null && since <= shiftDay(to, ROWLESS_DAYS - retentionDays);

export type FigureKey = 'visitors' | 'pageViews' | 'perVisitor' | 'notFound';

export interface UsageChange {
  readonly direction: 'more' | 'less' | 'same';
  /** The size of the change without its sign, in the unit of `format`. */
  readonly amount: number;
  readonly format: Intl.NumberFormatOptions;
  /** Null when nothing changed. */
  readonly good: boolean | null;
}

export interface UsageFigure {
  readonly key: FigureKey;
  readonly value: number;
  readonly format: Intl.NumberFormatOptions;
  /** Null while there is nothing to compare with. */
  readonly change: UsageChange | null;
}

const WHOLE: Intl.NumberFormatOptions = {};
const PERCENT: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 };
const DECIMAL: Intl.NumberFormatOptions = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

function change(
  difference: number,
  precision: number,
  format: Intl.NumberFormatOptions,
  moreIsGood: boolean,
): UsageChange {
  const rounded = Math.round(difference * precision) / precision;

  return rounded === 0
    ? { direction: 'same', amount: 0, format, good: null }
    : {
        direction: rounded > 0 ? 'more' : 'less',
        amount: Math.abs(rounded),
        format,
        good: rounded > 0 === moreIsGood,
      };
}

/** The largest loss that is not a complete one: "100 % less" is left to a real zero. */
const ALMOST_ALL = -0.99;

/** In percent; as a number when there was nothing before, because a share of nothing does not exist. */
function growth(now: number, before: number): UsageChange {
  if (before === 0) return change(now, 1, WHOLE, true);
  const share = now / before - 1;

  return change(now > 0 ? Math.max(ALMOST_ALL, share) : share, 100, PERCENT, true);
}

const perVisitor = (pageViews: number, visitors: number): number =>
  visitors === 0 ? 0 : pageViews / visitors;

/**
 * The key figures of a range. The value includes today; the change compares full days only: the days of the range
 * without today against the same days one range earlier (`previous`), or every morning would report a loss.
 */
export function usageFigures(summary: UsageSummary): readonly UsageFigure[] {
  const { previous, visitors, pageViews, notFoundTotal } = summary;
  const full = summary.daily.slice(0, -1);
  const sum = (key: 'visitors' | 'pageViews' | 'notFound'): number =>
    full.reduce((total, day) => total + day[key], 0);
  const now = { visitors: sum('visitors'), pageViews: sum('pageViews'), notFound: sum('notFound') };

  return [
    {
      key: 'visitors',
      value: visitors,
      format: WHOLE,
      change: previous && growth(now.visitors, previous.visitors),
    },
    {
      key: 'pageViews',
      value: pageViews,
      format: WHOLE,
      change: previous && growth(now.pageViews, previous.pageViews),
    },
    {
      key: 'perVisitor',
      value: perVisitor(pageViews, visitors),
      format: visitors === 0 ? WHOLE : DECIMAL,
      // without a visitor on one side there is no such number, and nothing to compare
      change:
        previous && previous.visitors > 0 && now.visitors > 0
          ? change(
              perVisitor(now.pageViews, now.visitors) -
                perVisitor(previous.pageViews, previous.visitors),
              10,
              DECIMAL,
              true,
            )
          : null,
    },
    {
      key: 'notFound',
      value: notFoundTotal,
      format: WHOLE,
      change: previous && change(now.notFound - previous.notFound, 1, WHOLE, false),
    },
  ];
}
