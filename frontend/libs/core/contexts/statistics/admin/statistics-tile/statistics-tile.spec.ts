import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL } from '@basic/api/fake';

import {
  answer,
  http,
  kpiHeadings,
  render,
  sent,
  texts,
  update,
} from '../../../../features/admin-dashboard/dashboard-testing';
import { find, plainText } from '../../../../testing/dom';
import { usageSummary } from '../usage-testing';

afterEach(() => localStorage.clear());

const USAGE = '/api/admin/insights/summary';
const READER = { ...FAKE_ADMIN, permissions: ['insights.visitors'] };
const ADMINISTRATOR = { ...FAKE_ADMIN, permissions: ['insights.visitors', 'modules.read'] };

it.each([
  ['editorial staff without the module', { ...FAKE_EDITORIAL, modules: [] }],
  ['contact staff without the module', { ...FAKE_CONTACT, modules: [] }],
  ['an account without the permission', { ...FAKE_ADMIN, permissions: ['modules.read'] }],
])('requests nothing and shows no tile for %s', async (_, account) => {
  const root = await render(account);

  expect(root.querySelector('a[href="/statistics"]')).toBeNull();
  expect(root.querySelector('bx-statistics-tile')).toBeNull();
  expect(sent(USAGE)).toHaveLength(0);
});

it('shows no tile and asks no endpoint when only module administration is granted', async () => {
  const root = await render({ ...FAKE_ADMIN, modules: [], permissions: ['modules.read'] });

  expect(kpiHeadings(root)).toEqual([]);
  expect(root.querySelector('bx-statistics-tile')).toBeNull();
  expect(http.match(() => true)).toHaveLength(0);
});

it('shows figures, chart, the first of each ranking and one way to the page', async () => {
  const root = await render(READER);
  const [request] = sent(USAGE);

  expect(request?.request.params.get('range')).toBe('30d');
  await answer(
    request,
    usageSummary('30d', {
      pages: [{ name: '/en', hits: 1200 }],
      referrers: [{ name: 'search.example', hits: 1 }],
    }),
  );

  expect(kpiHeadings(root)).toEqual(['Website usage']);
  expect(texts(root, 'bx-usage-key-figures .number')).toEqual(['118', '295', '2.5']);
  expect(root.querySelector('bx-trend-chart')?.getAttribute('data-size')).toBe('tile');
  expect(Array.from(root.querySelectorAll('.fact')).map(plainText)).toEqual([
    'Most read page Home page 1,200 views',
    'Most frequent origin search.example 1 visit',
    'Most often not found None',
  ]);
  expect(
    Array.from(root.querySelectorAll('bx-statistics-tile a')).map(link =>
      link.getAttribute('href'),
    ),
  ).toEqual(['/statistics']);
});

it('changes the range on the dashboard', async () => {
  const root = await render(READER);

  await answer(sent(USAGE)[0], usageSummary('30d'));
  find<HTMLButtonElement>(root, 'bx-usage-ranges .choice:first-child button').click();
  await update();
  await answer(sent(USAGE)[0], usageSummary('7d'));
  expect(texts(root, 'bx-usage-key-figures .number')[1]).toBe('65');
});

it('keeps its place when nothing was counted yet and when loading fails', async () => {
  const root = await render(READER);

  await answer(sent(USAGE)[0], {}, 500);
  expect(plainText(root.querySelector('bx-statistics-tile [role="alert"]'))).toContain(
    'Not loaded',
  );
  find<HTMLButtonElement>(root, 'bx-usage-problem button').click();
  await update();
  await answer(sent(USAGE)[0], usageSummary('30d', { since: null, previous: null }));

  expect(kpiHeadings(root)).toEqual(['Website usage']);
  expect(plainText(root.querySelector('.message'))).toBe('No visits counted yet');
  expect(root.querySelector('bx-statistics-tile a[href="/statistics"]')).not.toBeNull();
  expect(root.querySelector('bx-usage-ranges')).toBeNull();
  http.verify();
});

it.each([
  ['an administrator', ADMINISTRATOR, 1],
  ['a reader', READER, 0],
])(
  'hides the figures when the answer says that nothing is counted, for %s',
  async (_, account, links) => {
    const root = await render(account);

    await answer(sent(USAGE)[0], usageSummary('30d', { enabled: false }));

    const tile = find(root, 'bx-statistics-tile');

    expect(plainText(tile.querySelector('.message'))).toBe('Statistics is switched off');
    expect(tile.querySelector('bx-usage-key-figures, bx-trend-chart, .fact')).toBeNull();
    expect(tile.querySelector('bx-usage-ranges')).toBeNull();
    expect(tile.querySelectorAll('a')).toHaveLength(links);
    expect(tile.querySelectorAll('a[href="/modules"]')).toHaveLength(links);
  },
);
