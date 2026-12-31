import { contactGroups, daysAgo } from './contact-data';

it('keeps all three zero counts', () => {
  const page = {
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    counts: { new: 0, read: 0, done: 0, spam: 0, trash: 0 },
  };
  expect(contactGroups(page, page, '2026-11-11')[0]?.stats.map(stat => stat.value)).toEqual([
    0, 0, 0,
  ]);
});
it('names the date seven days back in UTC', () => {
  expect(daysAgo(new Date('2026-11-11T00:30:00Z'), 7)).toBe('2026-11-04');
  expect(daysAgo(new Date('2026-03-03T12:00:00Z'), 7)).toBe('2026-02-24');
});

it.each([
  ['2027-01-03T00:30:00Z', 7, '2026-12-27'],
  ['2024-03-01T12:00:00Z', 1, '2024-02-29'],
  ['2026-03-01T12:00:00Z', 1, '2026-02-28'],
  ['2026-03-29T00:30:00+02:00', 0, '2026-03-28'],
])('subtracts from %s by %s days to get %s in UTC', (iso, days, expected) => {
  const input = new Date(iso);
  const milliseconds = input.getTime();

  expect(daysAgo(input, days)).toBe(expected);
  expect(input.getTime()).toBe(milliseconds);
});
