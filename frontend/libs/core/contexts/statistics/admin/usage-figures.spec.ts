import {
  comparisonOf,
  countedDays,
  rangeChoice,
  removedByRetention,
  shiftDay,
  usageFigures,
} from './usage-figures';
import { TODAY, usageSummary } from './usage-testing';

const changes = (summary: Parameters<typeof usageFigures>[0]) =>
  Object.fromEntries(usageFigures(summary).map(({ key, change }) => [key, change]));

describe('usageFigures', () => {
  it('counts today in the values and leaves it out of the comparison', () => {
    const figures = usageFigures(usageSummary('7d'));

    expect(figures.map(({ key, value }) => [key, value])).toEqual([
      ['visitors', 26],
      ['pageViews', 65],
      ['perVisitor', 2.5],
      ['notFound', 2],
    ]);
    // six full days of 10 views against six of 8; half a day today would have made it 35 % instead
    expect(changes(usageSummary('7d'))).toMatchObject({
      visitors: { direction: 'same', amount: 0, good: null },
      pageViews: { direction: 'more', amount: 0.25, good: true },
      perVisitor: { direction: 'more', amount: 0.5, good: true },
      notFound: { direction: 'less', amount: 3, good: true },
    });
  });

  it('calls fewer visits and more missing pages bad', () => {
    const previous = { from: '', to: '', days: 6, visitors: 48, pageViews: 240, notFound: 0 };

    expect(changes(usageSummary('7d', { previous }))).toMatchObject({
      visitors: { direction: 'less', amount: 0.5, good: false },
      pageViews: { direction: 'less', amount: 0.75, good: false },
      perVisitor: { direction: 'less', amount: 2.5, good: false },
      notFound: { direction: 'more', amount: 2, good: false },
    });
  });

  it('gives a number instead of a percentage when there was nothing before', () => {
    const previous = { from: '', to: '', days: 6, visitors: 0, pageViews: 0, notFound: 0 };
    const { visitors, pageViews, perVisitor } = changes(usageSummary('7d', { previous }));

    expect(visitors).toMatchObject({ direction: 'more', amount: 24, format: {} });
    expect(pageViews).toMatchObject({ direction: 'more', amount: 60, format: {} });
    expect(perVisitor).toBeNull();
  });

  it('leaves "100 % less" to a real zero', () => {
    const previous = { from: '', to: '', days: 6, visitors: 24, pageViews: 60_000, notFound: 2 };
    const silent = usageSummary('7d').daily.map(day => ({ ...day, visitors: 0, pageViews: 0 }));

    expect(changes(usageSummary('7d', { previous }))['pageViews']?.amount).toBe(0.99);
    expect(changes(usageSummary('7d', { previous, daily: silent }))['pageViews']?.amount).toBe(1);
  });

  it('reports no change below the precision that is shown', () => {
    const previous = { from: '', to: '', days: 6, visitors: 24, pageViews: 60.2, notFound: 2 };

    expect(
      Object.values(changes(usageSummary('7d', { previous }))).map(change => change?.good),
    ).toEqual([null, null, null, null]);
  });

  it('shows no change without a period before and no division by zero', () => {
    const empty = usageSummary('7d', {
      previous: null,
      daily: [{ day: TODAY, visitors: 0, pageViews: 0, notFound: 0 }],
    });

    expect(usageFigures(empty).map(({ value, change }) => [value, change])).toEqual([
      [0, null],
      [0, null],
      [0, null],
      [0, null],
    ]);
  });
});

describe('rangeChoice', () => {
  const since = (day: string, retentionDays = 400) =>
    usageSummary('7d', { since: day, retentionDays });

  it.each([
    ['30d', '2031-02-26', { open: false, from: '2031-03-05' }],
    ['30d', '2031-02-25', { open: true }],
    ['90d', '2031-02-03', { open: false, from: '2031-03-05' }],
    ['90d', '2031-02-02', { open: true }],
    ['7d', TODAY, { open: true }],
  ] as const)('%s with a first day of %s', (range, day, expected) => {
    expect(rangeChoice(since(day), range)).toEqual(expected);
  });

  it('promises no day when the days are not kept long enough', () => {
    expect(rangeChoice(since('2031-02-10', 29), '90d')).toEqual({ open: false, from: null });
    expect(rangeChoice(since('2031-02-10', 30), '90d')).toEqual({
      open: false,
      from: '2031-03-12',
    });
    expect(rangeChoice(usageSummary('7d', { since: null }), '30d')).toEqual({
      open: false,
      from: null,
    });
  });

  it('counts the first day and today', () => {
    expect(countedDays({ since: TODAY, to: TODAY })).toBe(1);
    expect(countedDays({ since: null, to: TODAY })).toBe(0);
  });
});

describe('comparisonOf', () => {
  it('averages the full days before', () => {
    expect(comparisonOf(usageSummary('30d'))).toEqual({ kind: 'ready', average: 8 });
  });

  it('names the first day with a complete period before', () => {
    const summary = usageSummary('7d', { since: '2026-12-21', previous: null });

    expect(comparisonOf(summary)).toEqual({
      kind: 'later',
      from: '2027-01-03',
      resumed: null,
    });
  });

  it('starts again on the day the module was switched on after a pause', () => {
    const summary = usageSummary('30d', { resumed: '2031-01-26', previous: null });

    expect(comparisonOf(summary)).toEqual({
      kind: 'later',
      from: '2031-03-26',
      resumed: '2031-01-26',
    });
  });

  it('promises nothing when the days are not kept long enough', () => {
    expect(comparisonOf(usageSummary('90d', { previous: null, retentionDays: 178 }))).toEqual({
      kind: 'never',
    });
    expect(comparisonOf(usageSummary('90d', { previous: null, retentionDays: 179 }))).toMatchObject(
      {
        kind: 'later',
      },
    );
  });
});

// today is 4 March, so 60 days back lies 3 January
it.each([
  ['2031-01-02', true, 'before the nightly clean-up'],
  ['2031-01-03', true, 'after it'],
  ['2031-01-05', true, 'the two oldest days had no visit'],
  ['2031-01-20', false, 'counting began later'],
])(
  'says for a first day of %s whether the retention removed earlier days: %s, %s',
  (since, removed) => {
    expect(removedByRetention(usageSummary('90d', { since, retentionDays: 60 }))).toBe(removed);
  },
);

it('moves a day across months and years', () => {
  expect(shiftDay('2028-02-28', 2)).toBe('2028-03-01');
  expect(shiftDay('2027-01-01', -1)).toBe('2026-12-31');
});
