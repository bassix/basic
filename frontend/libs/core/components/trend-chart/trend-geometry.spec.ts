import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { INTL_LOCALES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

import {
  emptyDays,
  monotoneSegments,
  nearestDay,
  type TrendData,
  type TrendDrawing,
  type TrendFrame,
  trendDrawing,
  trendTicks,
} from './trend-geometry';

const PAGE: TrendFrame = { width: 1054, height: 300, unit: 1 };
const PHONE: TrendFrame = { width: 324, height: 200, unit: 1 };
const TEXTS = { day: (index: number): string => `day ${index}`, number: String };

const data = (values: readonly number[], more: Partial<TrendData> = {}): TrendData => ({
  days: values.length,
  series: [
    { key: 'views', label: 'Views', values, shape: 'area' },
    { key: 'visitors', label: 'Visitors', values: values.map(value => value / 2), shape: 'line' },
  ],
  reference: null,
  from: 0,
  openEnd: false,
  counted: null,
  ...more,
});

function draw(input: TrendData, frame = PAGE, texts = TEXTS): TrendDrawing {
  const drawing = trendDrawing(input, frame, texts);

  if (drawing === null) throw new Error('nothing drawn');

  return drawing;
}

const numbers = (path: string): number[] => (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

describe('trendTicks', () => {
  it.each([
    [0, [0, 1]],
    [3, [0, 1, 2, 3]],
    [9, [0, 5, 10]],
    [17, [0, 5, 10, 15, 20]],
    [90, [0, 25, 50, 75, 100]],
    [165, [0, 50, 100, 150, 200]],
    [12_345, [0, 5000, 10_000, 15_000]],
  ])('has round whole values from 0 to at least %d', (max, ticks) => {
    expect(trendTicks(max)).toEqual(ticks);
  });

  it('never needs more than five values', () => {
    for (let max = 0; max < 5000; max += 7) {
      const ticks = trendTicks(max);

      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
    }
  });
});

describe('monotoneSegments', () => {
  it('stays between the two values it connects, also beside a peak and on zeros', () => {
    const heights = [200, 0, 0, 180, 20, 21, 19, 200, 200, 3];
    const points = heights.map((y, index) => ({ x: index * 30, y }));

    monotoneSegments(points).forEach((segment, index) => {
      const [, leave = 0, , arrive = 0, , end] = numbers(segment);
      const [low, high] = [heights[index] ?? 0, heights[index + 1] ?? 0].sort((a, b) => a - b);

      expect(end).toBe(heights[index + 1]);
      expect(Math.min(leave, arrive)).toBeGreaterThanOrEqual(low ?? 0);
      expect(Math.max(leave, arrive)).toBeLessThanOrEqual(high ?? 0);
    });
  });
});

describe('trendDrawing', () => {
  const month = Array.from({ length: 30 }, (_, index) => (index === 15 ? 165 : 60 + index));

  it('names today and every seventh day before it, and only the highest day carries its number', () => {
    const drawing = draw(data(month, { openEnd: true }));

    expect(drawing.days.map(({ text }) => text)).toEqual([
      'day 29',
      'day 22',
      'day 15',
      'day 8',
      'day 1',
    ]);
    expect(drawing.values.map(({ text }) => text)).toEqual(['165']);
    expect(drawing.peak).toEqual({ x: drawing.xOf(15), y: drawing.yOf(165) });
    expect(drawing.lines[0]?.dots).toEqual([]);
  });

  it('labels every day of a week and gives each its dot and number', () => {
    const drawing = draw(data([4, 5, 6, 7, 8, 9, 2]));

    expect(drawing.days).toHaveLength(7);
    expect(drawing.values.map(({ text }) => text)).toEqual(['4', '5', '6', '7', '8', '9', '2']);
    expect(drawing.lines[1]?.dots).toHaveLength(7);
    expect(drawing.peak).toBeNull();
  });

  const today = (locale: Locale): string => {
    const texts = readFileSync(join(__dirname, '../../i18n', locale, 'core.json'), 'utf8');

    return (JSON.parse(texts) as { trend: { today: string } }).trend.today;
  };

  it('names only the highest day of a week when the numbers would touch', () => {
    const drawing = draw(data([4, 5, 1_250_000, 7, 8, 9, 2]), PHONE);

    expect(drawing.values.map(({ text }) => text)).toEqual(['1250000']);
    expect(drawing.peak).toEqual({ x: drawing.xOf(2), y: drawing.yOf(1_250_000) });
  });

  it.each(SUPPORTED_LOCALES)('keeps the day labels in %s inside the plot and apart', locale => {
    const format = new Intl.DateTimeFormat(INTL_LOCALES[locale], {
      day: 'numeric',
      month: 'short',
    });

    for (const [frame, days, labels] of [
      [PAGE, 30, 5],
      [PHONE, 30, 5],
      [PAGE, 90, 7],
      [PHONE, 90, 4],
    ] as const) {
      const day = (index: number): string =>
        index === days - 1 ? today(locale) : format.format(new Date(2026, 8, 1 + index));
      const drawing = draw(data(Array.from({ length: days }, () => 3)), frame, {
        day,
        number: String,
      });
      const spans = drawing.days.map(({ x, anchor, text }) => {
        const width = text.length * 6.1;

        return anchor === 'end' ? [x - width, x] : [x - width / 2, x + width / 2];
      });

      expect(drawing.days).toHaveLength(labels);
      spans.forEach(([start = 0, end = 0], index) => {
        expect(start).toBeGreaterThan(0);
        expect(end).toBeLessThanOrEqual(spans[index - 1]?.[0] ?? frame.width);
      });
    }
  });

  it('draws the open last day apart from the days that are over and ends it in a ring', () => {
    const drawing = draw(data(month, { openEnd: true }));
    const line = drawing.lines[0];
    const end = { x: drawing.xOf(29), y: drawing.yOf(89) };

    expect(line?.end).toEqual(end);
    expect(line?.closed.match(/C/g)).toHaveLength(28);
    expect(line?.open.match(/C/g)).toHaveLength(1);
    expect(draw(data(month)).lines[0]?.end).toBeNull();
  });

  it('starts the lines on the first counted day and offers the free part to the text while it has room', () => {
    const first = draw(data([0, 0, 0, 0, 19, 34, 9], { from: 4, openEnd: true }));

    expect(numbers(first.lines[0]?.closed ?? '')[0]).toBeCloseTo(first.xOf(4), 0);
    expect(first.values).toHaveLength(3);
    expect(first.empty).toEqual([]);
    expect(first.before?.width).toBeCloseTo(first.xOf(4) - first.left);
    expect(draw(data([0, 3, 4, 5, 6, 7, 8], { from: 1 }), PHONE).before).toBeNull();
  });

  it('draws a single counted day as a ring without a line', () => {
    const drawing = draw(data([0, 0, 0, 0, 0, 0, 9], { from: 6, openEnd: true }));

    expect(drawing.lines[0]).toMatchObject({ closed: '', open: '', area: '' });
    expect(drawing.lines[0]?.end).toEqual({ x: drawing.right, y: drawing.yOf(9) });
  });

  it('keeps a flat line, rings and no highest day when everything is 0', () => {
    const drawing = draw(
      data(
        Array.from({ length: 30 }, () => 0),
        { openEnd: true },
      ),
    );

    expect(drawing.ticks.map(({ text }) => text)).toEqual(['0', '1']);
    expect(drawing.empty).toHaveLength(29);
    expect(drawing.values).toEqual([]);
    expect(drawing.peak).toBeNull();
  });

  it('extends the scale to a comparison value above every day', () => {
    const drawing = draw(data([10, 12, 9], { reference: 84 }));

    expect(drawing.ticks.at(-1)?.text).toBe('100');
    expect(drawing.reference).toBeGreaterThan(drawing.top);
  });

  it('gives long numbers of the scale the room they need, also with enlarged text', () => {
    expect(draw(data([1_250_000, 2, 3])).left).toBeGreaterThan(draw(data([1, 2, 3])).left);
    expect(draw(data([1, 2, 3]), { ...PAGE, unit: 2 }).left).toBe(80);
  });

  it('draws nothing in a box without room', () => {
    expect(trendDrawing(data([1, 2]), { width: 30, height: 200, unit: 1 }, TEXTS)).toBeNull();
    expect(trendDrawing(data([]), PAGE, TEXTS)).toBeNull();
  });
});

describe('days', () => {
  it('counts a day as empty only if it is over, counted and every series is 0', () => {
    expect(emptyDays(data([0, 0, 3, 0, 5, 0], { from: 1, openEnd: true }))).toEqual([1, 3]);
    expect(emptyDays(data([0, 5, 0]))).toEqual([0, 2]);
  });

  it('finds the nearest day and stops at the edges', () => {
    const drawing = draw(data([1, 2, 3, 4, 5, 6, 7]));

    expect(nearestDay(drawing, 7, drawing.xOf(3) + 20)).toBe(3);
    expect(nearestDay(drawing, 7, -50)).toBe(0);
    expect(nearestDay(drawing, 7, 5000)).toBe(6);
  });
});
