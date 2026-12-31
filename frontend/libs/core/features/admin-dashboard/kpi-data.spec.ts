import { type ContentSummary, type MediaSummary } from '@basic/api';

import {
  byteSize,
  contentGroups,
  contentTargets,
  type ContentTargets,
  mediaGroups,
  outboxGroups,
} from './kpi-data';

const CONTENT_TARGETS: ContentTargets = {
  notPlaced: { commands: ['/test-not-placed'] },
  count: (kind, state) => ({ commands: ['/test-target', kind, state] }),
  recent: () => [],
};

describe('kpi data', () => {
  it('keeps zero figures, including the not placed and failed figures', () => {
    const counts = { published: 0, draft: 0, scheduled: 0, expired: 0, notPlaced: 0 };
    const groups = [
      ...contentGroups(
        { pages: counts, posts: counts, truncated: false, recent: [] },
        contentTargets('v3'),
      ),
      ...outboxGroups({ items: [], total: 0, page: 1, pages: 1 }),
    ];

    expect(groups.flatMap(group => group.stats).map(stat => stat.value)).toEqual(Array(10).fill(0));
  });

  it('keeps the page and post figures, their order and their destinations apart', () => {
    const summary: ContentSummary = {
      pages: { published: 11, draft: 12, scheduled: 13, expired: 15, notPlaced: 14 },
      posts: { published: 21, draft: 22, scheduled: 23, expired: 25, notPlaced: 24 },
      truncated: false,
      recent: [],
    };
    const groups = contentGroups(summary, CONTENT_TARGETS);

    expect(groups.map(group => group.id)).toEqual(['pages', 'posts']);

    const pages = groups.find(group => group.id === 'pages')?.stats;
    const posts = groups.find(group => group.id === 'posts')?.stats;
    const states = ['published', 'draft', 'scheduled', 'expired'];
    expect(pages?.map(stat => stat.id)).toEqual([...states, 'notPlaced']);
    expect(posts?.map(stat => stat.id)).toEqual(states);
    expect(pages?.map(stat => stat.value)).toEqual([11, 12, 13, 15, 14]);
    expect(posts?.map(stat => stat.value)).toEqual([21, 22, 23, 25]);
    for (const state of states) {
      expect(pages?.find(stat => stat.id === state)?.link).toEqual({
        commands: ['/test-target', 'page', state],
      });
      expect(posts?.find(stat => stat.id === state)?.link).toEqual({
        commands: ['/test-target', 'post', state],
      });
    }
    expect(groups.flatMap(group => group.stats).filter(stat => stat.alert)).toEqual([
      expect.objectContaining({ id: 'notPlaced' }),
    ]);

    const notPlaced = pages?.find(stat => stat.id === 'notPlaced');

    expect(notPlaced?.link).toBe(CONTENT_TARGETS.notPlaced);
    expect(notPlaced?.alert).toBe(true);
    expect(summary).toEqual({
      pages: { published: 11, draft: 12, scheduled: 13, expired: 15, notPlaced: 14 },
      posts: { published: 21, draft: 22, scheduled: 23, expired: 25, notPlaced: 24 },
      truncated: false,
      recent: [],
    });
  });

  it('does not alert the not placed figure when nothing is unplaced', () => {
    const summary: ContentSummary = {
      pages: { published: 11, draft: 12, scheduled: 13, expired: 15, notPlaced: 0 },
      posts: { published: 21, draft: 22, scheduled: 23, expired: 25, notPlaced: 24 },
      truncated: false,
      recent: [],
    };
    const groups = contentGroups(summary, CONTENT_TARGETS);

    expect(
      groups.find(group => group.id === 'pages')?.stats.find(stat => stat.id === 'notPlaced')
        ?.alert,
    ).toBe(false);
    expect(summary).toEqual({
      pages: { published: 11, draft: 12, scheduled: 13, expired: 15, notPlaced: 0 },
      posts: { published: 21, draft: 22, scheduled: 23, expired: 25, notPlaced: 24 },
      truncated: false,
      recent: [],
    });
  });

  it('keeps the media count, storage and not released figures apart', () => {
    const summary: MediaSummary = { count: 9, bytes: 1536, notReleased: 4, recent: [] };
    const stats = mediaGroups(summary).flatMap(group => group.stats);

    expect(stats.find(stat => stat.id === 'count')?.value).toBe(9);
    expect(stats.find(stat => stat.id === 'storage')?.value).toBe(1.5);
    expect(stats.find(stat => stat.id === 'storage')?.format).toEqual({
      style: 'unit',
      unit: 'kilobyte',
      unitDisplay: 'short',
      maximumFractionDigits: 1,
    });
    expect(stats.find(stat => stat.id === 'notReleased')?.value).toBe(4);
    expect(summary).toEqual({ count: 9, bytes: 1536, notReleased: 4, recent: [] });
  });

  it.each([
    [0, 0, 'byte'],
    [900, 900, 'byte'],
    [1536, 1.5, 'kilobyte'],
    [5 * 1024 ** 2, 5, 'megabyte'],
    [3 * 1024 ** 3, 3, 'gigabyte'],
    [2 * 1024 ** 5, 2048, 'terabyte'],
  ])('shortens %s bytes to %s %s', (bytes, value, unit) => {
    const size = byteSize(bytes);

    expect(size.value).toBe(value);
    expect(size.format.unit).toBe(unit);
  });

  it.each([
    [-1, 0, 'byte', 0],
    [1023, 1023, 'byte', 0],
    [1024, 1, 'kilobyte', 1],
    [1048575, 1023.9990234375, 'kilobyte', 1],
    [1048576, 1, 'megabyte', 1],
    [1099511627776, 1, 'terabyte', 1],
  ])('formats %s bytes as %s %s with %s maximum fraction digits', (bytes, value, unit, digits) => {
    expect(byteSize(bytes)).toStrictEqual({
      value,
      format: {
        style: 'unit',
        unit,
        unitDisplay: 'short',
        maximumFractionDigits: digits,
      },
    });
  });

  it('links the not released tile to the library filter that lists exactly those files (issue 970)', () => {
    const stats = mediaGroups({ count: 12, bytes: 2048, notReleased: 5, recent: [] }).flatMap(
      group => group.stats,
    );

    expect(stats.find(stat => stat.id === 'notReleased')?.link).toEqual({
      commands: ['/media'],
      query: { released: 'false' },
    });
    expect(stats.find(stat => stat.id === 'count')?.link).toEqual({ commands: ['/media'] });
  });
});
