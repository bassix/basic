import type { UsageDay, UsageRange, UsageSummary } from '@basic/api';

import { daysOf, shiftDay } from './usage-figures';

export const TODAY = '2031-03-04';

/** A summary for specs: 10 page views of 4 visitors on every full day, 5 of 2 today, compared with 8 of 4 a day. */
export function usageSummary(range: UsageRange, own: Partial<UsageSummary> = {}): UsageSummary {
  const days = daysOf(range);
  const from = shiftDay(TODAY, 1 - days);
  const daily =
    own.daily ??
    Array.from({ length: days }, (_, index): UsageDay => {
      const today = index === days - 1;

      return {
        day: shiftDay(from, index),
        visitors: today ? 2 : 4,
        pageViews: today ? 5 : 10,
        notFound: index === 0 ? 2 : 0,
      };
    });
  const sum = (key: 'visitors' | 'pageViews' | 'notFound'): number =>
    daily.reduce((total, day) => total + day[key], 0);

  return {
    range,
    enabled: true,
    from,
    to: TODAY,
    visitors: sum('visitors'),
    pageViews: sum('pageViews'),
    pages: [],
    referrers: [],
    notFound: [],
    notFoundTotal: sum('notFound'),
    since: '2030-01-01',
    resumed: null,
    retentionDays: 400,
    previous: {
      from: shiftDay(from, -days),
      to: shiftDay(from, -2),
      days: days - 1,
      visitors: 4 * (days - 1),
      pageViews: 8 * (days - 1),
      notFound: 5,
    },
    quiet: null,
    ...own,
    daily,
  };
}
