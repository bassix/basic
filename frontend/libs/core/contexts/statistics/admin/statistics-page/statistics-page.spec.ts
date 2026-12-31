import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ModuleState, type UsageRange, type UsageSummary } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { AdminPageLabel } from '../../../../features/admin-layout/admin-page-label';
import { polyfillDialog } from '../../../../testing/dialog';
import { find, plainText } from '../../../../testing/dom';
import { inTimeZone } from '../../../../testing/time-zone';
import { TODAY, usageSummary } from '../usage-testing';
import { UsageTexts } from '../usage-texts';

import { StatisticsPage } from './statistics-page';

let fixture: ComponentFixture<StatisticsPage>;
let http: HttpTestingController;
let root: HTMLElement;

async function update(): Promise<void> {
  for (let round = 0; round < 3; round++) {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
  }
  fixture.detectChanges();
}

async function render({
  active = true,
  administrator = true,
  locale = 'en',
}: {
  active?: boolean;
  administrator?: boolean;
  locale?: Locale;
} = {}): Promise<void> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AdminSession, useValue: { can: () => administrator } },
      provideHttpClient(),
      provideHttpClientTesting(),
      provideTransloco({
        config: {
          availableLangs: [...SUPPORTED_LOCALES],
          defaultLang: 'en',
          reRenderOnLangChange: true,
        },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  TestBed.inject(ModuleState).adopt(active ? ['statistics'] : []);
  await TestBed.inject(AdminLanguage).choose(locale);
  http = TestBed.inject(HttpTestingController);
  fixture = TestBed.createComponent(StatisticsPage);
  root = fixture.nativeElement as HTMLElement;
  await update();
}

const requests = (range: UsageRange): TestRequest[] =>
  http.match(
    request =>
      request.url === '/api/admin/insights/summary' && request.params.get('range') === range,
  );

async function answer(range: UsageRange, own: Partial<UsageSummary> = {}): Promise<void> {
  const [request] = requests(range);

  if (request === undefined) throw new Error(`No request for ${range}`);
  request.flush(usageSummary(range, own));
  await update();
}

const texts = (selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(plainText);
const button = (label: string): HTMLButtonElement => {
  const match = Array.from(root.querySelectorAll('button')).find(
    element => plainText(element) === label || element.getAttribute('aria-label') === label,
  );

  if (match === undefined) throw new Error(`No button ${label}`);
  return match;
};
const meta = (): string | null => TestBed.inject(AdminPageLabel).meta();
const ranked = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `/en/page-${index}`, hits: 20 - index }));

beforeAll(polyfillDialog);
afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

it('starts with 30 days, their figures and the change against the days before', async () => {
  await render();
  expect(button('30 days').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('bx-usage-key-figures .shape')).not.toBeNull();

  await answer('30d');

  expect(texts('bx-usage-key-figures .figure')).toEqual([
    'Visitors 118 same as before',
    'Page views 295 25% more than before',
    'Pages per visitor 2.5 0.5 more than before',
    'Not found 2 3 fewer than before',
  ]);
  expect(meta()).toBe('03/02 to 04/03/2031, compared with 04/01 to 02/02/2031');
  expect(TestBed.inject(AdminPageLabel).value()).toBe('Statistics');
  expect(texts('bx-trend-chart .legend li').at(-1)).toBe('Page views before, 8 a day on average');
});

it('keeps the figures of the last range until the new ones arrive', async () => {
  await render();
  await answer('30d');
  button('90 days').click();
  await update();
  expect(button('90 days').getAttribute('aria-pressed')).toBe('true');
  expect(button('30 days').getAttribute('aria-pressed')).toBe('false');

  const figures = find(root, '.figures[aria-busy]');

  expect(figures.getAttribute('aria-busy')).toBe('true');
  expect(texts('bx-usage-key-figures .number')[1]).toBe('295');

  await answer('90d');
  expect(figures.getAttribute('aria-busy')).toBe('false');
  expect(texts('bx-usage-key-figures .number')[1]).toBe('895');
});

it('falls back to seven days on a young website and says when the longer ranges open', async () => {
  const young = { since: '2031-03-02', previous: null };

  await render();
  await answer('30d', young);
  // the first answer is only read for its first day and never shown
  expect(root.querySelector('bx-usage-key-figures .figures dt')).toBeNull();
  await answer('7d', young);

  expect(button('7 days').getAttribute('aria-pressed')).toBe('true');
  for (const [label, day] of [
    ['30 days', '9 March'],
    ['90 days', '1 April'],
  ] as const) {
    const disabled = button(label);
    const reason = root.querySelector(`#${disabled.getAttribute('aria-describedby')}`);

    expect(disabled.disabled || disabled.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(plainText(reason)).toBe(`${label} available from ${day}`);
  }
  expect(root.querySelector('.change[data-good]')).toBeNull();
  expect(meta()).toBe('26/02 to 04/03/2031');
  // a disabled button can be neither focused nor tapped, so the reason also stands in the open
  expect(texts('bx-trend-chart .legend li').slice(2)).toEqual([
    'Comparison with the period before from 15 March',
    '30 days available from 9 March',
  ]);
});

it('opens all lines of a ranking and shares only for pages', async () => {
  await render();
  await answer('30d', {
    pages: [{ name: '/en', hits: 59 }, ...ranked(9)],
    referrers: ranked(6),
    notFound: [{ name: '/<img src=x onerror=alert(1)>', hits: 3 }],
  });

  expect(
    Array.from(root.querySelectorAll('.rankings ol')).map(list => list.getAttribute('aria-label')),
  ).toEqual(['Most read pages', 'Where visitors come from', 'Pages not found']);
  expect(texts('.rankings bx-rank-list li').slice(0, 1)).toEqual(['/en Home page Views 59']);
  expect(plainText(root.querySelector('[data-ranking="missing"] .name'))).toBe(
    '/<img src=x onerror=alert(1)>',
  );
  expect(root.querySelectorAll('.rankings bx-rank-list li:not([aria-hidden])')).toHaveLength(11);
  expect(root.querySelector('bx-rank-list img, bx-rank-list a')).toBeNull();
  expect(root.querySelector('[data-ranking="missing"] button')).toBeNull();

  button('Most read pages: Show all 10').click();
  await update();
  expect(plainText(root.querySelector('dialog h2'))).toBe('Most read pages, 30 days');
  expect(texts('dialog li')).toHaveLength(10);
  expect(texts('dialog li')[0]).toContain('20.0%');

  button('Where visitors come from: Show all 6').click();
  await update();
  expect(root.querySelector('dialog .share')).toBeNull();
});

it('offers the complete names of a short ranking as soon as one of them is cut', async () => {
  const long = `/en/${'a-missing-page-'.repeat(6)}`;

  // jsdom has no layout: only the long name is wider than its line
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(200);
  jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return plainText(this) === long ? 600 : 200;
  });
  await render();
  await answer('30d', {
    pages: ranked(2),
    referrers: ranked(5),
    notFound: [
      { name: long, hits: 3 },
      { name: '/old', hits: 1 },
    ],
  });

  expect(root.querySelector('[data-ranking="pages"] button')).toBeNull();
  expect(root.querySelector('[data-ranking="referrers"] button')).toBeNull();
  button('Pages not found: Show all 2').click();
  await update();
  expect(texts('dialog .name')).toEqual([long, '/old']);
  expect(root.querySelector('dialog bx-rank-list')?.hasAttribute('data-wrap')).toBe(true);
});

it('keeps the choice of days when the chosen ones had no visits', async () => {
  await render();
  await answer('30d');
  button('7 days').click();
  await update();
  await answer('7d', {
    visitors: 0,
    pageViews: 0,
    daily: usageSummary('7d').daily.map(day => ({ ...day, visitors: 0, pageViews: 0 })),
    pages: [],
    referrers: [],
    notFound: [],
    previous: null,
  });

  expect(texts('bx-usage-key-figures .number').slice(0, 2)).toEqual(['0', '0']);
  expect(texts('.rankings .none')).toHaveLength(3);
  expect(button('7 days').getAttribute('aria-pressed')).toBe('true');

  button('30 days').click();
  await update();
  await answer('30d');
  expect(texts('bx-usage-key-figures .number')[1]).toBe('295');
});

it('says that a visited website counts nothing any more', async () => {
  await render();
  await answer('30d', { quiet: { since: '2031-03-01', average: 93 } });

  expect(texts('bx-card [role="heading"]')[0]).toBe('Nothing counted since 1 March');
  expect(plainText(root.querySelector('bx-card'))).toContain(
    'Before that it was 93 page views a day.',
  );
  const link = find<HTMLAnchorElement>(root, 'bx-card a');

  // the website opens beside the admin and gets no handle on it
  expect([link.getAttribute('href'), link.target, link.rel]).toEqual(['/en', '_blank', 'noopener']);
});

it('says that nothing was ever counted instead of showing zeros', async () => {
  await render();
  await answer('30d', { since: null, previous: null });

  expect(texts('bx-card [role="heading"]')).toEqual(['No visits counted yet']);
  expect(root.querySelector('bx-usage-ranges')).toBeNull();
  expect(meta()).toBeNull();
});

async function fail(range: UsageRange, status = 500): Promise<void> {
  requests(range)[0]?.flush({}, { status, statusText: 'Failed' });
  await update();
}

it('says what failed with its status, shows that it tries again and then moves the focus to the figures', async () => {
  await render();
  document.body.append(root);
  await fail('30d', 503);

  const alert = (): HTMLElement => find(root, '[role="alert"]');
  const retry = (): HTMLElement => find(root, 'bx-usage-problem button');
  const sentence = alert().querySelector('p');

  expect(plainText(alert())).toBe(
    'The numbers could not be loaded. Stored numbers are kept. Status 503',
  );
  retry().focus();
  retry().click();
  await update();
  expect(retry().getAttribute('aria-busy')).toBe('true');

  await fail('30d', 503);
  // the live region gets a new sentence, or nobody would hear the second failure
  expect(alert().querySelector('p')).not.toBe(sentence);
  retry().click();
  await update();
  await answer('30d');

  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(texts('bx-usage-key-figures .number')).toHaveLength(4);
  expect(plainText(document.activeElement)).toBe('Visits');
  root.remove();
});

it('keeps the figures when another range cannot be loaded, and can ask for it again', async () => {
  await render();
  await answer('30d');
  button('90 days').click();
  await update();
  await fail('90d');

  expect(root.querySelector('[role="alert"]')).not.toBeNull();
  expect(button('30 days').getAttribute('aria-pressed')).toBe('true');
  expect(find(root, '.figures[aria-busy]').getAttribute('aria-busy')).toBe('false');
  expect(texts('bx-usage-key-figures .number')[1]).toBe('295');
  expect(meta()).toBe('03/02 to 04/03/2031, compared with 04/01 to 02/02/2031');

  button('90 days').click();
  await update();
  await answer('90d');
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(button('90 days').getAttribute('aria-pressed')).toBe('true');
  expect(texts('bx-usage-key-figures .number')[1]).toBe('895');
});

it('announces the new period once its figures are there', async () => {
  await render();
  await answer('30d');
  expect(plainText(root.querySelector('[role="status"]'))).toBe('');

  button('7 days').click();
  await update();
  expect(plainText(root.querySelector('[role="status"]'))).toBe('');
  await answer('7d');
  expect(plainText(root.querySelector('[role="status"]'))).toBe('7 days: 26/02 to 04/03/2031');
});

it('says that a pause of the module is the reason for the missing comparison', async () => {
  await render();
  await answer('30d', { resumed: '2031-01-26', previous: null });

  expect(texts('bx-trend-chart .legend li').at(-1)).toBe(
    'Statistics was switched off until 26 January, comparison from 26 March',
  );
});

it.each([
  [0, '0'],
  [1, 'less than 0.1'],
  [10, '0.3'],
  [290, '10'],
])('writes %s page views in 29 days as an average of %s a day', async (pageViews, average) => {
  const previous = { from: '', to: '', days: 29, visitors: 1, pageViews, notFound: 0 };

  await render();
  await answer('30d', { previous });
  expect(texts('bx-trend-chart .legend li').at(-1)).toBe(
    `Page views before, ${average} a day on average`,
  );
});

it('says that the retention removed the days before the first one', async () => {
  await render();
  await answer('30d');
  button('90 days').click();
  await update();
  await answer('90d', { since: '2031-01-03', retentionDays: 60, previous: null });
  button('Table').click();
  await update();

  expect(plainText(root.querySelector('bx-trend-chart tfoot'))).toBe(
    'Numbers are kept for 60 days',
  );
});

it('writes one day in the singular', async () => {
  await render();
  await answer('30d', { retentionDays: 1, since: null });
  expect(TestBed.inject(UsageTexts).days(1)).toBe('1 day');
});

it.each(['Pacific/Auckland', 'America/Los_Angeles'])('keeps the calendar day in %s', async zone => {
  inTimeZone(zone);
  await render();
  await answer('30d', { quiet: { since: '2031-03-01', average: 93 } });

  expect(meta()).toBe('03/02 to 04/03/2031, compared with 04/01 to 02/02/2031');
  expect(texts('bx-card [role="heading"]')[0]).toBe('Nothing counted since 1 March');
});

it.each([
  [true, 1],
  [false, 0],
])('requests nothing while the module is off; administrator %s', async (administrator, links) => {
  await render({ active: false, administrator });

  expect(texts('bx-card [role="heading"]')).toEqual(['Statistics is switched off']);
  expect(root.querySelectorAll('a[href="/modules"]')).toHaveLength(links);
  expect(http.match(() => true)).toHaveLength(0);
});

it.each([
  [true, 1],
  [false, 0],
])(
  'hides every figure when the answer says that nothing is counted; administrator %s',
  async (administrator, links) => {
    await render({ administrator });
    await answer('30d', { enabled: false });

    expect(texts('bx-card [role="heading"]')).toEqual(['Statistics is switched off']);
    expect(root.querySelector('bx-usage-key-figures, bx-trend-chart, bx-rank-list')).toBeNull();
    expect(root.querySelector('bx-usage-ranges')).toBeNull();
    expect(root.querySelectorAll('a[href="/modules"]')).toHaveLength(links);
  },
);

it('accepts at once that counting is off, also on a website too young for 30 days', async () => {
  await render();
  await answer('30d', { enabled: false, since: '2031-03-02', previous: null });

  expect(texts('bx-card [role="heading"]')).toEqual(['Statistics is switched off']);
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(http.match(() => true)).toHaveLength(0);
});

it('names the module when somebody else switched it off meanwhile', async () => {
  await render();
  requests('30d')[0]?.flush({}, { status: 404, statusText: 'Not found' });
  await update();

  expect(texts('bx-card [role="heading"]')).toEqual(['Statistics is switched off']);
});

it('shows the same days as a table', async () => {
  await render();
  await answer('30d');
  button('Table').click();
  await update();

  expect(texts('bx-trend-chart tbody tr')).toHaveLength(30);
  expect(texts('bx-trend-chart tbody tr')[0]).toMatch(/^Tue.*4 March.*5 2$/);
});

it('names no day with a comparison when days are kept too briefly', async () => {
  await render();
  await answer('30d', { since: '2031-02-02', retentionDays: 30, previous: null });

  expect(texts('bx-trend-chart .legend li').at(-1)).toBe(
    'No comparison: numbers are kept for only 30 days',
  );
});

it.each(SUPPORTED_LOCALES)('has every text in %s', async locale => {
  await render({ locale });
  await answer('30d', { pages: ranked(6), quiet: { since: TODAY, average: 7 } });

  expect(root.textContent).not.toMatch(/admin\.|trend\.|\{\{/);
  expect(meta()).not.toMatch(/admin\.|\{\{/);
});
