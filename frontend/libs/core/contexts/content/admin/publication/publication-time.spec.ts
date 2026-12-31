import {
  publicationDateLabel,
  publicationTime,
  publicationTimestamp,
  visibilityBoundary,
} from './publication-time';

describe('blog publication time', () => {
  it('labels the input clock with a named month and timezone rather than an ambiguous numeric date', () => {
    const at = '2026-11-08T12:30:45Z';
    const label = publicationDateLabel(at, 'en');
    expect(label).toContain('8 November 2026');
    expect(label).toContain(publicationTime(at).slice(11));
    expect(label).toMatch(/\d{2}:\d{2}:\d{2} \S+/);
    expect(publicationDateLabel(null, 'en')).toBe('');
    expect(publicationDateLabel('invalid', 'en')).toBe('');
  });
  it('shows the local clock with seconds and retains an untouched instant and wire value', () => {
    const original = '2026-11-08T12:30:45+00:00';
    const local = publicationTime(original);
    expect(local).toMatch(/^2026-11-08T\d{2}:\d{2}:45$/);
    expect(publicationTimestamp(local, original)).toBe(original);
    // The second occurrence of a repeated clock hour must not silently become its first occurrence.
    const repeated = '2026-10-25T01:30:00Z';
    expect(publicationTimestamp(publicationTime(repeated), repeated)).toBe(repeated);
    expect(publicationTimestamp(publicationTime(repeated).slice(0, 16), repeated)).toBe(repeated);
  });

  it('converts an explicitly changed local date into an instant and allows clearing', () => {
    expect(publicationTimestamp('2026-11-08T12:30', null)).toBe(
      new Date(2026, 10, 8, 12, 30).toISOString().replace('.000Z', 'Z'),
    );
    expect(publicationTimestamp('', '2026-11-08T12:30:00Z')).toBeNull();
    expect(publicationTime(null)).toBe('');
  });

  it.each([
    'invalid',
    '2026-02-30T12:00',
    '2026-13-01T12:00',
    '2026-11-08T25:00',
    '2026-11-08T12:00Z',
    '2026-11-08T12:00:00.123',
  ])('refuses an invalid or nonlocal date rather than silently changing it: %s', value => {
    expect(publicationTimestamp(value, null)).toBeUndefined();
  });
});

it('describes both boundaries and exact instants consistently for list and editor', () => {
  const from = '2031-11-18T09:00:00Z';
  const until = '2031-11-19T09:00:00Z';
  expect(visibilityBoundary(null, null)).toBeNull();
  expect(visibilityBoundary(from, until, Date.parse(from) - 1)).toEqual({
    key: 'from',
    time: from,
  });
  expect(visibilityBoundary(from, until, Date.parse(from))).toEqual({ key: 'until', time: until });
  expect(visibilityBoundary(from, until, Date.parse(until))).toEqual({ key: 'ended', time: until });
  expect(visibilityBoundary(from, null, Date.parse(until))).toEqual({ key: 'from', time: from });
});
