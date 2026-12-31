import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Locator, type Page, type Route } from '@playwright/test';

import type { UsageSummary } from '../../libs/core/api/admin/dashboard';
import { type AdminBlogTermPage } from '../../libs/core/contexts/blog/api/admin/blog-taxonomy';
import { type AdminNavigation } from '../../libs/core/contexts/content/api/navigation';
import { type MailSuppressionList } from '../../libs/core/contexts/email/api/mail-deliverability';
import { type MediaPage } from '../../libs/core/contexts/media/api/admin/media';
import { type ListsOverview } from '../../libs/core/contexts/newsletter/api/newsletter-lists';
import { INTL_LOCALES } from '../../libs/core/i18n/src/formatting';
import { LANGUAGE_NAMES } from '../../libs/core/i18n/src/locales';
import { framePaths } from '../../tools/admin-routes-source.mjs';
import { adminText, labelPattern } from '../helpers/admin-text';
import { blogRouteSample } from '../helpers/blog-route-sample';
import { test } from '../helpers/browser';
import { expectEntriesStay, LONGEST_WORDS } from '../helpers/bulk-bar';
import { customerRouteSample } from '../helpers/customer-route-sample';
import {
  brokenWords,
  expectAdminFrame,
  expectExcusedLines,
  settled,
  VIEWPORT_HEIGHT,
  watchRequests,
} from '../helpers/layout';
import { contactRequestId, outboxId, postLayoutContact } from '../helpers/layout-contact';
import { chooseFilter, openFilters } from '../helpers/list-filters';
import { includeAdminModuleRoute, requireModules, withActiveModule } from '../helpers/modules';
import { ROOT, resetLimits, sql } from '../helpers/native';
import {
  ADMIN_ORIGIN,
  API,
  apiSession,
  createAdmin,
  REAL_ADMIN,
  signIn,
  withAdminSweepModules,
} from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';

// Real-session authentication values must not be retained in browser artifacts.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

// Layout regression test of the admin pages (#400) on the admin production build against the real backend (project
// `layout-admin`): the admin frame (header row, breadcrumb, heading and every block of the page on one edge, the column
// and the page mode's width from the tokens, the gap next to the sidebar within its limit; issue 560), no horizontal
// scrolling, running text within the reading measure. The page list comes from the route
// definitions of the admin app, so a new page is measured as soon as it has a route. A page with a parameter (the detail
// of a request) is measured with a record: PARAMETER_SAMPLES names how to get one, and a parameterized route without
// a sample fails the test, so such a page cannot silently drop out.
const ROUTES = join(ROOT, 'frontend', 'apps', 'admin', 'src', 'app', 'app.routes.ts');

/** Pages outside the frame: one-line routes of a component (sign-in and the two link pages). */
function openPaths(source: string): { path: string; link: boolean }[] {
  return [...source.matchAll(/^ +\{ path: '([^']+)', (?:component|loadComponent): (\w+)/gm)].map(
    match => ({
      path: match[1] ?? '',
      // both link pages check the link when they open, so a made-up token shows the dead-link notice (#429, #465)
      link: match[2] === 'loadSetPassword',
    }),
  );
}

/** A token of the right shape, as the mail links carry it; the link pages ask the server when they open. */
const LINK_TOKEN = 'a'.repeat(43);

/** What a list answers that is empty on a fresh stack. */
const TWO = [1, 2] as const;
const ENTRY_TIME = '2026-12-20T10:00:00+00:00';
const entryId = (n: number): string => `019a1281-0000-7000-8000-00000000090${String(n)}`;
const ONE_PAGE = { total: TWO.length, page: 1, pages: 1 };

const media: MediaPage = {
  ...ONE_PAGE,
  items: TWO.map(n => ({
    id: entryId(n),
    kind: 'document',
    key: null,
    status: 'ready',
    releaseState: 'protected',
    releaseRevision: 0,
    publicUrl: null,
    originalUrl: null,
    width: null,
    height: null,
    variants: [],
    alt: {},
    title: { [FIRST_LOCALE]: `Menu ${String(n)}` },
    version: 1,
  })),
};

const overview: ListsOverview = {
  lists: TWO.map(n => ({
    id: entryId(n),
    key: `list-${String(n)}`,
    names: { [FIRST_LOCALE]: `List ${String(n)}` },
    public: true,
    members: n,
    confirmed: n,
  })),
  segments: TWO.map(n => ({
    id: entryId(n),
    name: `Segment ${String(n)}`,
    criteria: { locale: FIRST_LOCALE },
    confirmed: n,
  })),
};

const suppressions: MailSuppressionList = {
  ...ONE_PAGE,
  size: 25,
  newsletterHeld: false,
  items: TWO.map(n => ({
    id: entryId(n),
    address: `blocked-${String(n)}@example.invalid`,
    reason: 'hard_bounce',
    statusCode: '5.1.1',
    createdAt: ENTRY_TIME,
  })),
};

const terms = (kind: 'category' | 'tag'): AdminBlogTermPage => ({
  ...ONE_PAGE,
  pageSize: 25,
  unusedCount: 0,
  items: TWO.map(n => ({
    id: entryId(n),
    kind,
    trashed: false,
    parentId: null,
    sortOrder: n,
    depth: 0,
    translations: [{ locale: FIRST_LOCALE, name: `Term ${String(n)}`, slug: `term-${String(n)}` }],
    postCount: n,
    childCount: 0,
    paths: {},
    missingAncestors: {},
  })),
});

/**
 * Two entries for the lists that are empty on a fresh stack, so their layout can be measured. The answers have the
 * type of the real ones; everything else on the page comes from the server.
 */
async function answerEmptyLists(page: Page): Promise<void> {
  const answers: readonly (readonly [string, unknown])[] = [
    ['/api/admin/media', media],
    ['/api/admin/newsletter/lists', overview],
    ['/api/admin/mail/suppressions', suppressions],
    ['/api/admin/blog/categories', terms('category')],
    ['/api/admin/blog/tags', terms('tag')],
  ];
  for (const [path, json] of answers) {
    await page.route(
      url => url.pathname === path,
      async route => {
        const trash = new URL(route.request().url()).searchParams.get('trash') === '1';
        await (route.request().method() === 'GET'
          ? route.fulfill({ json: trash ? { ...ONE_PAGE, total: 0, items: [] } : json })
          : route.fallback());
      },
    );
  }
}

const rowsOf = (table: 'contact_request' | 'mail_intent' | 'newsletter_subscriber'): number =>
  Number(sql(`SELECT COUNT(*) AS rows FROM ${table}`)[0]?.['rows']);

// Contact may have exhausted the shared login and form windows, including on its last retry.
test.beforeEach(() => resetLimits());

let blogSample: ReturnType<typeof blogRouteSample> | undefined;
test.afterAll(() => blogSample?.remove());
let customerSample: ReturnType<typeof customerRouteSample> | undefined;
test.afterAll(() => customerSample?.remove());

function customerId(): Promise<string> {
  customerSample ??= customerRouteSample();
  return Promise.resolve(customerSample.id);
}

/** A record for every route with a parameter. */
/** The newest newsletter campaign; without one, a draft created through the API by its own administrator account. */
async function campaignId(): Promise<string> {
  const newest = sql('SELECT id FROM newsletter_campaign ORDER BY created_at DESC LIMIT 1')[0]?.[
    'id'
  ];

  if (typeof newest === 'string') {
    return newest;
  }

  const api = await apiSession(createAdmin('layout-campaign'));
  const created = await api.post(`${API}/api/admin/newsletter/campaigns`, {
    headers: { Origin: ADMIN_ORIGIN },
    data: {
      name: 'Layout sample',
      content: { [FIRST_LOCALE]: { subject: 'Layout', preheader: '', body: 'Layout' } },
    },
  });

  expect(created.status(), await created.text()).toBe(201);
  const id = String(((await created.json()) as { id: string }).id);
  await api.dispose();

  return id;
}

function contentId(): Promise<string> {
  blogSample ??= blogRouteSample();
  return Promise.resolve(blogSample.id);
}

async function subscriberId(): Promise<string> {
  const newest = sql('SELECT id FROM newsletter_subscriber ORDER BY created_at DESC LIMIT 1')[0]?.[
    'id'
  ];
  return typeof newest === 'string' ? newest : createSubscriber('layout-subscriber');
}

async function createSubscriber(name: string): Promise<string> {
  const api = await apiSession(createAdmin(name));
  try {
    const created = await api.post(`${API}/api/admin/newsletter/subscribers`, {
      headers: { Origin: ADMIN_ORIGIN },
      data: { email: `${name}@example.invalid`, locale: FIRST_LOCALE, lists: [] },
    });
    expect(created.status()).toBe(201);
    return String(((await created.json()) as { id: string }).id);
  } finally {
    await api.dispose();
  }
}

const PARAMETER_SAMPLES: Readonly<Record<string, (email?: string) => Promise<string>>> = {
  'customers/:id': customerId,
  'users/:id': email => {
    if (!email) throw new Error('The staff route needs the signed-in administrator.');
    const id = sql('SELECT id FROM app_user WHERE email = ?', email)[0]?.['id'];
    if (typeof id !== 'string') throw new Error('The signed-in administrator is missing.');
    return Promise.resolve(id);
  },
  'newsletter/campaigns/:id': campaignId,
  'newsletter/subscribers/:id': subscriberId,
  'contact/requests/:id': contactRequestId,
  'email/outbox/:id': outboxId,
  'content/:id': contentId,
  'blog/:id': contentId,
  'pages/content/:id': contentId,
  // v3 must not create or load the opt-in editor, even for a guessed record address.
  'content/pages/:id': () => Promise.resolve('switch-off'),
  'content/blocks/:id': () => Promise.resolve('switch-off'),
  // every legal document exists in every language: the first language’s privacy policy stands for the editor
  'settings/legal/:kind/:locale': () => Promise.resolve(`privacy/${FIRST_LOCALE}`),
};

// Running text that exceeds the reading measure today and has an owner (the Product Owner agrees to each entry): the
// element, named by its tag and the start of its text, and the viewports where it happens. Only that text at only those
// viewports is excused; every other line, and everything else about the page, stays blocking. A separate test asserts
// the excused text and must fail, so that fixing it turns that test red until the entry is removed.
interface KnownFailure {
  readonly excuse: readonly string[];
  readonly widths: readonly number[];
  /** Why, and who follows up. */
  readonly reason: string;
}

// None today: the last entries were fixed by #445.
const KNOWN_FAILURES: Readonly<Record<string, KnownFailure>> = {};

/** Measure the rendered controls, including their calendar buttons, against the approved date-pair composition. */
async function expectNewsletterDates(page: Page, width: number): Promise<void> {
  const dates = page.locator('bx-admin-newsletter-subscribers .registration-dates');
  await expect(dates.locator(':scope > bx-form-field')).toHaveCount(2);
  const geometry = await dates.evaluate(pair => {
    const rect = (element: Element): DOMRect => element.getBoundingClientRect();
    const fields = [...pair.children];
    // the line of the filters; on a phone the same fields stand in the dialog of the filters (issue 2640)
    const line = pair.closest('.choices') ?? pair.closest('.filters') ?? pair;
    const others = [...line.querySelectorAll('bx-form-field')].filter(
      field => !pair.contains(field),
    );
    return {
      textUnit: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      pair: rect(pair).toJSON() as {
        x: number;
        y: number;
        width: number;
        height: number;
      },
      gap: Number.parseFloat(getComputedStyle(pair).columnGap),
      rowGap: Number.parseFloat(getComputedStyle(line).columnGap),
      fields: fields.map(field => {
        const editor = field.querySelector('bx-date-field .editor');
        const input = field.querySelector('input');
        const toggle = field.querySelector('button');
        if (!editor || !input || !toggle) throw new Error('A date needs its input and calendar.');
        const control = rect(editor);
        const inputBox = rect(input);
        const buttonBox = rect(toggle);
        return {
          x: control.x,
          y: control.y,
          width: control.width,
          height: control.height,
          bottom: rect(field).bottom,
          usable:
            inputBox.width >= 24 &&
            inputBox.height >= 24 &&
            buttonBox.width >= 24 &&
            buttonBox.height >= 24,
          contained:
            inputBox.left >= control.left &&
            inputBox.right <= buttonBox.left + 1 &&
            buttonBox.right <= control.right + 1,
        };
      }),
      overlaps: fields.some(field =>
        others.some(other => {
          if (other.getBoundingClientRect().width === 0) return false;
          const a = rect(field);
          const b = rect(other);
          return (
            a.left < b.right - 1 &&
            a.right > b.left + 1 &&
            a.top < b.bottom - 1 &&
            a.bottom > b.top + 1
          );
        }),
      ),
    };
  });
  const [from, to] = geometry.fields;
  if (!from || !to) throw new Error('Both date controls must be rendered.');
  expect(geometry.gap, 'The pair uses the filter-row gap').toBe(geometry.rowGap);
  expect(from.width, 'The dates share their width equally').toBeCloseTo(to.width, 0);
  expect(geometry.overlaps, 'The entire pair wraps clear of the other filters').toBe(false);
  for (const field of geometry.fields) {
    expect(field.usable, 'Input and calendar retain usable extents').toBe(true);
    expect(field.contained, 'The input and calendar do not overlap or escape').toBe(true);
    expect(field.x).toBeGreaterThanOrEqual(geometry.pair.x - 1);
    expect(field.x + field.width).toBeLessThanOrEqual(geometry.pair.x + geometry.pair.width + 1);
  }
  if (width < 768) {
    expect(from.x).toBeCloseTo(to.x, 0);
    expect(from.width).toBeCloseTo(geometry.pair.width, 0);
    expect(to.y, 'From stacks above To').toBeGreaterThanOrEqual(from.bottom + geometry.gap - 1);
  } else {
    expect(
      geometry.pair.width,
      'The date pair retains its text-relative minimum',
    ).toBeGreaterThanOrEqual(17 * geometry.textUnit - 1);
    for (const field of geometry.fields) {
      expect(field.width, 'Each date retains its text-relative minimum').toBeGreaterThanOrEqual(
        8 * geometry.textUnit - 1,
      );
    }
    expect(from.y, 'Both desktop controls remain on the same row').toBeCloseTo(to.y, 0);
    expect(to.x).toBeCloseTo(from.x + from.width + geometry.gap, 0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width + 1,
  );
}

test.describe('newsletter paging', () => {
  test.beforeEach(async ({ request }) => {
    await requireModules(request, test.info(), ['newsletter']);
  });

  test.setTimeout(240_000);

  for (const scheme of ['light', 'dark'] as const) {
    for (const enlarged of [false, true]) {
      for (const locale of ENABLED_LOCALES) {
        test(`newsletter paging date geometry ${locale} ${scheme} ${enlarged ? '200%' : '100%'}`, async ({
          page,
        }) => {
          watchRequests(page);
          const account = createAdmin(`newsletter-dates-${locale}-${scheme}-${enlarged}`);
          await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
          if (enlarged) {
            await page.addInitScript(() => {
              const sheet = new CSSStyleSheet();
              sheet.replaceSync('html{font-size:200% !important}');
              document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
            });
          }
          const copy = JSON.parse(
            readFileSync(join(ROOT, `frontend/libs/core/i18n/${locale}/admin.json`), 'utf8'),
          ) as {
            newsletter: { from: string; to: string };
          };
          try {
            await signIn(page, account);
            for (const width of [390, 640, 900, 1024, 1440, 3840]) {
              await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
              await openPage(
                page,
                `newsletter/subscribers?lang=${locale}&view=subscribers&size=20&from=2026-10-01&to=2026-10-31`,
              );
              await expect(page.locator('html')).toHaveAttribute('lang', locale);
              await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
              if (enlarged) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
              await openFilters(page);
              const dates = page.locator('.registration-dates');
              await expect(dates.locator('input').first()).toHaveAccessibleName(
                copy.newsletter.from,
              );
              await expect(dates.locator('input').last()).toHaveAccessibleName(copy.newsletter.to);
              await expectNewsletterDates(page, width);

              await openPage(
                page,
                `newsletter/subscribers?lang=${locale}&view=subscribers&size=20&from=2026-10-31&to=2026-10-01`,
              );
              await openFilters(page);
              const inputs = dates.locator('input');
              for (const input of await inputs.all()) {
                await expect(input).toHaveAttribute('aria-invalid', 'true');
                const id = await input.getAttribute('id');
                await expect(input).toHaveAttribute(
                  'aria-describedby',
                  new RegExp(`${id}-date-error`),
                );
                await expect(page.locator(`[id="${id}-date-error"]`)).not.toBeEmpty();
              }
              await expectNewsletterDates(page, width);
              if (width === 390 || width === 1024) {
                const toggle = dates.locator('button').first();
                await toggle.focus();
                await page.keyboard.press('Enter');
                const calendar = page.locator('mat-datepicker-content');
                await expect(calendar).toBeVisible();
                await settled(page, { animationFrames: true });
                const box = await calendar.boundingBox();
                if (box === null) throw new Error('The keyboard-opened calendar must be visible.');
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.y).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
                expect(box.y + box.height).toBeLessThanOrEqual(VIEWPORT_HEIGHT + 1);
                // Material ignores Escape while the calendar plays its enter animation (datepicker close() guard).
                await expect
                  .poll(() => calendar.evaluate(node => node.getAnimations().length))
                  .toBe(0);
                await page.keyboard.press('Escape');
                await expect(calendar).toBeHidden();
                await expect(toggle).toBeFocused();
              }
            }
          } finally {
            await page.goto('about:blank');
            sql('DELETE FROM app_user WHERE email = ?', account.email);
          }
        });
      }
    }
  }

  test('newsletter paging retains subscriber filters through detail, Back, reload and browser Back', async ({
    page,
  }) => {
    watchRequests(page);
    const account = createAdmin('newsletter-paging-subscribers');
    const api = await apiSession(account);
    const listKey = `paging-${randomUUID().slice(0, 32)}`;
    const ids: string[] = [];
    try {
      const list = await api.post(`${API}/api/admin/newsletter/lists`, {
        headers: { Origin: ADMIN_ORIGIN },
        data: {
          key: listKey,
          names: { [FIRST_LOCALE]: 'Synthetic paging audience' },
          public: false,
        },
      });
      expect(list.status()).toBe(201);
      const audience = ((await list.json()) as { id: string }).id;
      // Direct synthetic rows avoid creating confirmation mail. Only this test's audience is touched.
      const filterLocale = ENABLED_LOCALES.includes('de') ? 'de' : FIRST_LOCALE;
      for (let index = 0; index < 26; index += 1) {
        const id = randomUUID();
        ids.push(id);
        sql(
          "INSERT INTO newsletter_subscriber (id, email, locale, text_version, status, mails_sent, created_at) VALUES (?, ?, ?, 'synthetic', 'confirmed', 0, '2026-10-15 10:00:00')",
          id,
          `${listKey}-${id}@example.invalid`,
          filterLocale,
        );
        sql(
          "INSERT INTO newsletter_list_member (id, list_id, subscriber_id, created_at) VALUES (?, ?, ?, '2026-10-15 10:00:00')",
          randomUUID(),
          audience,
          id,
        );
      }
      await signIn(page, account);
      await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
      const filters = {
        view: 'subscribers',
        search: listKey,
        status: 'confirmed',
        locale: filterLocale,
        list: audience,
        from: '2026-10-01',
        to: '2026-10-31',
        other: 'keep',
      };
      await openPage(
        page,
        `newsletter/subscribers?${new URLSearchParams({ view: 'subscribers', search: listKey, other: 'keep', page: '2', size: '25' })}#rows`,
      );
      await page
        .getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true })
        .selectOption('20');
      await settled(page, { loadingStates: true });
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
        view: 'subscribers',
        search: listKey,
        other: 'keep',
        page: '1',
        size: '20',
      });
      const bar = page.locator('.subscriber-list > bx-list-toolbar bx-action-bar');
      await bar
        .getByLabel(adminText('admin.pages.area.column.status'), { exact: true })
        .selectOption('confirmed');
      await bar.getByLabel(adminText('language.label'), { exact: true }).selectOption(filterLocale);
      await bar
        .getByLabel(adminText('admin.newsletter.list'), { exact: true })
        .selectOption(audience);
      const october = (day: number): string =>
        new Intl.DateTimeFormat(INTL_LOCALES[FIRST_LOCALE], {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }).format(new Date(2026, 9, day));
      await bar.getByLabel(adminText('admin.newsletter.from'), { exact: true }).fill(october(1));
      await bar.getByLabel(adminText('admin.newsletter.to'), { exact: true }).fill(october(31));
      await settled(page, { loadingStates: true });
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
        ...filters,
        page: '1',
        size: '20',
      });
      await page
        .locator('bx-pagination')
        .getByRole('link', { name: adminText('pagination.page', { number: 2 }), exact: true })
        .click();
      await settled(page, { loadingStates: true });
      const context = page.url();
      expect(Object.fromEntries(new URL(context).searchParams)).toEqual({
        ...filters,
        page: '2',
        size: '20',
      });
      const row = page.locator('bx-table .row-link:visible').first();
      await row.click();
      await settled(page, { loadingStates: true });
      const detail = page.url();
      expect(ids).toContain(new URL(detail).pathname.split('/').at(-1));
      const back = page.locator('.page-header a.link');
      await expect(back).toHaveAttribute(
        'href',
        new URL(context).pathname + new URL(context).search + '#rows',
      );
      await back.click();
      await expect(page).toHaveURL(context);
      await page.reload();
      await settled(page, { loadingStates: true });
      await expect(page).toHaveURL(context);
      await expect(
        page.getByRole('tab', { name: adminText('admin.nav.subscribers'), exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
      await row.click();
      await expect(page).toHaveURL(detail);
      await page.goBack();
      await settled(page, { loadingStates: true });
      await expect(page).toHaveURL(context);
      await expect(
        page.getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true }),
      ).toHaveValue('20');
      await expect(
        page.getByRole('tab', { name: adminText('admin.nav.subscribers'), exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
    } finally {
      await page.goto('about:blank');
      for (const id of ids) {
        sql('DELETE FROM newsletter_list_member WHERE subscriber_id = ?', id);
        sql('DELETE FROM newsletter_subscriber WHERE id = ?', id);
      }
      sql('DELETE FROM newsletter_list WHERE list_key = ?', listKey);
      await api.dispose();
      sql('DELETE FROM app_user WHERE email = ?', account.email);
    }
  });

  test('newsletter paging retains campaign context through draft save, Back, reload and browser Back', async ({
    page,
  }) => {
    watchRequests(page);
    const account = createAdmin('newsletter-paging-campaigns');
    const api = await apiSession(account);
    const ids: string[] = [];
    try {
      for (let index = 0; index < 26; index += 1) {
        const created = await api.post(`${API}/api/admin/newsletter/campaigns`, {
          headers: { Origin: ADMIN_ORIGIN },
          data: {
            name: `Synthetic paging draft ${index}`,
            content: {
              [FIRST_LOCALE]: {
                subject: 'Paging',
                preheader: '',
                body: 'Synthetic draft only.',
              },
            },
          },
        });
        expect(created.status()).toBe(201);
        ids.push(((await created.json()) as { id: string }).id);
      }
      await signIn(page, account);
      await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
      await openPage(page, 'newsletter/campaigns?page=2&size=25&other=keep#rows');
      await page
        .getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true })
        .selectOption('20');
      await settled(page, { loadingStates: true });
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
        page: '1',
        size: '20',
        other: 'keep',
      });
      await page
        .locator('bx-pagination')
        .getByRole('link', { name: adminText('pagination.page', { number: 2 }), exact: true })
        .click();
      await settled(page, { loadingStates: true });
      const context = page.url();
      expect(Object.fromEntries(new URL(context).searchParams)).toEqual({
        page: '2',
        size: '20',
        other: 'keep',
      });
      const row = page
        .locator('bx-table .row-link:visible')
        .filter({ hasText: 'Synthetic paging draft' })
        .first();
      await row.click();
      await settled(page, { loadingStates: true });
      const detail = page.url();
      const id = new URL(detail).pathname.split('/').at(-1) ?? '';
      expect(ids).toContain(id);
      await page
        .getByLabel(adminText('admin.campaign.name'), { exact: true })
        .fill('Synthetic paging draft revised');
      const saved = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === `/api/admin/newsletter/campaigns/${id}` &&
          response.request().method() === 'PUT',
      );
      await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
      expect((await saved).status()).toBe(200);
      await settled(page, { loadingStates: true });
      await expect(page).toHaveURL(detail);
      const back = page.locator('.page-header a.link');
      await expect(back).toHaveAttribute(
        'href',
        new URL(context).pathname + new URL(context).search + '#rows',
      );
      await back.click();
      await expect(page).toHaveURL(context);
      await page.reload();
      await settled(page, { loadingStates: true });
      await expect(page).toHaveURL(context);
      await page
        .locator('bx-table .row-link:visible')
        .filter({ hasText: 'Synthetic paging draft revised' })
        .click();
      await expect(page).toHaveURL(detail);
      await page.goBack();
      await settled(page, { loadingStates: true });
      await expect(page).toHaveURL(context);
      await expect(
        page.getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true }),
      ).toHaveValue('20');
    } finally {
      await page.goto('about:blank');
      for (const id of ids) sql('DELETE FROM newsletter_campaign WHERE id = ?', id);
      await api.dispose();
      sql('DELETE FROM app_user WHERE email = ?', account.email);
    }
  });
});

const SOURCE = readFileSync(ROUTES, 'utf8');
const FRAME = [...new Set(framePaths(SOURCE))];
const OPEN = openPaths(SOURCE);

/** Opens an admin page and waits for its data: the heading, no loading state and no error state in front of it. */
async function openPage(page: Page, path: string): Promise<void> {
  // M2 is allowed to merge before M1b (#688 assignment). Only while the real account lacks media.read,
  // measure this new page against its agreed wire fixture; once M1b lands this automatically uses the real API.
  let fixtureMedia = false;
  const mediaPermissions = async (route: Route): Promise<void> => {
    const response = await route.fetch();
    const me = (await response.json()) as { permissions: string[] };
    fixtureMedia = !me.permissions.includes('media.read');
    await route.fulfill({
      response,
      json: fixtureMedia
        ? {
            ...me,
            permissions: [
              ...me.permissions,
              'media.read',
              'media.upload',
              'media.update',
              'media.delete',
            ],
          }
        : me,
    });
  };
  const mediaList = async (route: Route): Promise<void> => {
    if (!fixtureMedia) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        items: [
          {
            id: 'layout-media',
            kind: 'image',
            status: 'ready',
            key: null,
            width: 2400,
            height: 800,
            version: 1,
            alt: { [FIRST_LOCALE]: 'Synthetic banner' },
            title: { [FIRST_LOCALE]: 'Layout image' },
            variants: [
              {
                name: 'preview',
                mime: 'image/png',
                width: 2400,
                height: 800,
                bytes: 1000,
                url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=',
              },
            ],
          },
        ],
        total: 1,
        page: 1,
        pages: 1,
      },
    });
  };
  if (path === 'media') {
    await page.route('**/api/me', mediaPermissions);
    await page.route('**/api/admin/media?*', mediaList);
  }
  await page.goto(`${REAL_ADMIN}${path}`);
  await expect(page.locator('main h1')).not.toBeEmpty();
  await settled(page, { loadingStates: true });
  await expect(
    page.locator('main bx-error-state'),
    `${path} shows an error, not its data`,
  ).toHaveCount(0);
  if (path === 'media') {
    await page.unroute('**/api/me', mediaPermissions);
    await page.unroute('**/api/admin/media?*', mediaList);
  }
}

/**
 * The inbox list pattern (#588, SR-09): below `lg` the populated list is labelled cards and nothing inside the page
 * scrolls sideways (the document check alone would pass a table that scrolls inside its own region); from `lg` it is
 * the dense table.
 */
async function expectInboxList(page: Page, width: number): Promise<void> {
  const phone = width < 1024;

  const cards = await page.locator('main .cards > li:visible').count();
  const tables = await page.locator('main table:visible').count();

  expect(cards > 0, `${String(width)}: cards are shown below lg`).toBe(phone);
  expect(tables > 0, `${String(width)}: the table is shown from lg`).toBe(!phone);
  if (!phone) return;

  const scrolling = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll('main *')).filter(element => {
        const style = getComputedStyle(element);
        const truncated =
          style.textOverflow === 'ellipsis' &&
          element.matches('.cell-text, .cell-detail, .card-title, bx-badge .text');
        return (
          element.scrollWidth > element.clientWidth + 1 &&
          style.overflowX !== 'visible' &&
          !truncated
        );
      }).length,
  );

  expect(scrolling, `${String(width)}: no region in the inbox scrolls sideways`).toBe(0);
}

/** Enlarged text must reflow inside the viewport; normal frame dimensions apply only at production font sizes. */
async function expectContactReflow(page: Page, label: string): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const content = await page.locator('main .content').first().boundingBox();
  if (content === null) throw new Error('Contact content must be visible.');

  await expect(page.locator('html')).toHaveCSS('font-size', '32px');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    `${label}: horizontal scrolling`,
  ).toBeLessThanOrEqual(width);
  expect(content.x, `${label}: content starts inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(
    content.x + content.width,
    `${label}: content ends inside the viewport`,
  ).toBeLessThanOrEqual(width + 1);
}

/**
 * Null when the page does not scroll sideways; otherwise the widths and the elements that reach beyond the viewport, widest
 * first, so a failure on a runner names its cause (run 4769 reported only "408" for Users at 390 px, #1828).
 */
async function sidewaysOverflow(page: Page, width: number): Promise<string | null> {
  return page.evaluate(limit => {
    const root = document.documentElement;
    if (root.scrollWidth <= limit) return null;
    const beyond = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map(element => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.right > limit + 0.5)
      .sort((a, b) => b.box.right - a.box.right)
      .slice(0, 12)
      .map(({ element, box }) => {
        const classes = typeof element.className === 'string' ? element.className.trim() : '';
        const name =
          element.tagName.toLowerCase() +
          (classes === '' ? '' : `.${classes.replace(/\s+/g, '.')}`);
        const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        return `${name} left=${Math.round(box.left)} right=${Math.round(box.right)} width=${Math.round(box.width)} "${text}"`;
      });
    return [
      `scrollWidth ${root.scrollWidth}, clientWidth ${root.clientWidth}, innerWidth ${window.innerWidth}`,
      ...beyond,
    ].join('\n');
  }, width);
}

/** An answer of `GET /api/admin/insights/summary` with invented large figures. */
function busyUsage(days: number): UsageSummary {
  const dayAt = (index: number): string =>
    new Date(Date.UTC(2031, 2, 4 + index - days + 1)).toISOString().slice(0, 10);
  const daily = Array.from({ length: days }, (_, index) => ({
    day: dayAt(index),
    visitors: 12_345,
    pageViews: 98_765,
    notFound: 123,
  }));
  const ranked = [{ name: '/a-long-address-without-any-gap-in-it', hits: 987_654 }];

  return {
    range: '30d',
    enabled: true,
    from: dayAt(0),
    to: dayAt(days - 1),
    visitors: days * 12_345,
    pageViews: days * 98_765,
    daily,
    pages: ranked,
    referrers: ranked,
    notFound: ranked,
    notFoundTotal: days * 123,
    since: dayAt(0),
    resumed: null,
    retentionDays: 400,
    previous: null,
    quiet: null,
  };
}

/** One missing address, too long for a phone: the button beside the heading shows it in full. */
async function expectCompleteName(page: Page, width: number, label: string): Promise<void> {
  const name = page.locator('dialog[open] bx-rank-list .name');

  await page.locator('[data-ranking="missing"] button').click();
  await expect(name).toBeVisible();
  const hidden = await name.evaluate(element => element.scrollWidth - element.clientWidth);

  expect.soft(hidden, `${label}: the dialog cuts the address`).toBeLessThanOrEqual(0);
  expect.soft(await sidewaysOverflow(page, width), `${label}: dialog scrolls sideways`).toBeNull();
  await page.keyboard.press('Escape');
  await expect(name).toBeHidden();
}

async function expectDashboardRows(page: Page, width: number): Promise<void> {
  const rows = await page.locator('bx-admin-kpis bx-card article').evaluateAll(cards => {
    const groups: { top: number; heights: number[]; count: number; left: number; right: number }[] =
      [];
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      let row = groups.find(group => Math.abs(group.top - box.top) <= 1);
      if (row === undefined) {
        row = { top: box.top, heights: [], count: 0, left: box.left, right: box.right };
        groups.push(row);
      }
      row.count += 1;
      row.heights.push(box.height);
      row.left = Math.min(row.left, box.left);
      row.right = Math.max(row.right, box.right);
    }
    return groups;
  });
  // Issue 1566 calls for full rows with equal-height tiles. Issue 1570 keeps Content and media
  // separate from Communication: at tablet width Content spans both columns, then Media fills
  // its own row; Communication has two tiles followed by one full-width tile.
  const expected =
    width === 390
      ? Array(8).fill(1)
      : width === 1024
        ? [1, 1, 2, 1, 1, 1, 1]
        : width === 1440
          ? [2, 3, 1, 1, 1]
          : [5, 1, 2];
  expect(
    rows.map(row => row.count),
    `dashboard rows at ${width}px`,
  ).toEqual(expected);
  const grid = await page.locator('bx-admin-dashboard').boundingBox();
  expect(grid).not.toBeNull();
  if (grid === null) return;
  for (const row of rows) {
    if (row.heights.length > 1)
      expect(
        Math.max(...row.heights) - Math.min(...row.heights),
        `equal heights at ${width}px`,
      ).toBeLessThanOrEqual(1);
    expect(Math.abs(row.left - grid.x), `full row start at ${width}px`).toBeLessThanOrEqual(1);
    expect(
      Math.abs(row.right - grid.x - grid.width),
      `full row end at ${width}px`,
    ).toBeLessThanOrEqual(1);
  }
}

/** Page panels share the measured header offset and window bound; Media reuses this assertion. */
async function expectPageSidePanel(page: Page, panel: Locator, tall = false): Promise<void> {
  await expect(panel).toHaveCSS('position', 'sticky');
  await expect(panel).not.toHaveAttribute('tabindex');
  const geometry = (): Promise<{ topError: number; heightExcess: number; overflow: number }> =>
    panel.evaluate(element => {
      const header = element.closest('.layout')?.querySelector('.header');
      if (!header) throw new Error('A page panel needs its layout header.');
      const gapToken = getComputedStyle(element).getPropertyValue('--bx-layout-sticky-gap').trim();
      const gap =
        Number.parseFloat(gapToken) *
        (gapToken.endsWith('rem')
          ? Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
          : 1);
      const box = element.getBoundingClientRect();
      const headerBottom = header.getBoundingClientRect().bottom;
      return {
        topError: Math.abs(box.top - headerBottom - gap),
        heightExcess: box.height - (innerHeight - headerBottom - 2 * gap),
        overflow: element.scrollHeight - element.clientHeight,
      };
    });
  await expect.poll(async () => (await geometry()).topError).toBeLessThanOrEqual(1);
  expect((await geometry()).heightExcess, 'The panel clears both window edges').toBeLessThanOrEqual(
    1,
  );
  await expect(panel).toHaveCSS('overflow-y', 'auto');
  await expect(panel).toHaveCSS('overscroll-behavior-y', 'contain');
  if (tall) {
    expect((await geometry()).overflow, 'The fixture exercises inner scrolling').toBeGreaterThan(1);
    const controls = panel.locator(
      'a[href]:visible, button:enabled:visible, select:enabled:visible, input:enabled:visible',
    );
    const count = await controls.count();
    expect(count).toBeGreaterThan(1);
    await controls.nth(count - 2).focus();
    await page.keyboard.press('Tab');
    await expect(controls.last()).toBeFocused();
    const visible = await controls.last().evaluate(control => {
      const region = control.closest('.inspector, .navigator');
      if (!region) throw new Error('The final control needs its scrolling panel.');
      const box = control.getBoundingClientRect();
      const panelBox = region.getBoundingClientRect();
      return (
        box.top >= panelBox.top && box.bottom <= panelBox.bottom + 1 && box.bottom <= innerHeight
      );
    });
    expect(visible, 'Keyboard focus reveals the final control inside the panel').toBe(true);
  }
  expect(
    await panel.evaluate(element => {
      let scrollingAncestors = 0;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent === document.scrollingElement) continue;
        if (
          /(auto|scroll)/.test(getComputedStyle(parent).overflowY) &&
          parent.scrollHeight > parent.clientHeight + 1
        )
          scrollingAncestors += 1;
      }
      return scrollingAncestors;
    }),
    'The page has no second vertical scrollport',
  ).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
}

test.describe('admin layout', () => {
  test.setTimeout(240_000);

  test('Structure pins both inspector states at xl, flows below it and exposes the final tall-preview link', async ({
    page,
  }) => {
    watchRequests(page);
    resetLimits();
    const account = createAdmin('layout-structure-panel');
    const api = await apiSession(account);
    const headers = { Origin: ADMIN_ORIGIN };
    const label = `Synthetic panel ${randomUUID()}`;
    let root: string | undefined;
    try {
      const catalog = (await (await api.get(`${API}/api/admin/navigation/roots`)).json()) as {
        revision: number;
      };
      const created = await api.post(`${API}/api/admin/navigation/roots`, {
        headers,
        data: { revision: catalog.revision, labels: { [FIRST_LOCALE]: label } },
      });
      expect(created.status()).toBe(201);
      const roots = (await created.json()) as {
        items: { key: string; labels: Record<string, string | undefined> }[];
      };
      root = roots.items.find(item => item.labels[FIRST_LOCALE] === label)?.key;
      if (!root) throw new Error('The owned Structure root is missing.');
      const params = { root };
      const read = async (): Promise<AdminNavigation> => {
        const response = await api.get(`${API}/api/admin/pages`, { params });
        expect(response.status()).toBe(200);
        return response.json() as Promise<AdminNavigation>;
      };
      let snapshot = await read();
      for (let index = 0; index < 36; index += 1) {
        const response = await api.post(`${API}/api/admin/pages`, {
          headers,
          params,
          data: {
            revision: snapshot.revision,
            routesRevision: snapshot.routesRevision,
            kind: 'link',
            labels: { [FIRST_LOCALE]: `Synthetic entry ${index}` },
            parentId: null,
            visible: true,
            newTab: false,
            target: { type: 'link', value: `https://example.invalid/panel-${index}` },
          },
        });
        expect(response.status()).toBe(200);
        snapshot = (await response.json()) as AdminNavigation;
      }
      await signIn(page, account);
      await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
      await openPage(page, `content/structure?lang=${FIRST_LOCALE}&${new URLSearchParams(params)}`);
      await expect(page).toHaveURL(
        new RegExp(`${new URL('content/structure', REAL_ADMIN).pathname}\\?`),
      );
      const workspace = page.locator('bx-admin-navigation .workspace');
      const panel = workspace.locator('.inspector');
      await expect(workspace.locator('.entry-row')).toHaveCount(36);
      await expect(panel.locator('nav a')).toHaveCount(36);
      const scrollWorkspace = async (): Promise<void> => {
        await workspace.evaluate(element =>
          scrollTo(0, scrollY + element.getBoundingClientRect().top + 300),
        );
        await settled(page, { animationFrames: true });
      };
      await scrollWorkspace();
      await expectPageSidePanel(page, panel);
      // At the document end the grid item must still end inside its own workspace.
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const contained = await workspace.evaluate(element => {
        const inspector = element.querySelector('.inspector');
        return (
          inspector !== null &&
          inspector.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom + 1
        );
      });
      expect(contained, 'The inspector stops at the workspace end').toBe(true);
      await workspace.locator('.select-entry').last().click();
      await expect(panel.locator('.entry-form')).toBeVisible();
      await expect(panel).toHaveAccessibleName(adminText('admin.pages.area.edit'));
      await expectPageSidePanel(page, panel);
      // A short edit form retains its natural height rather than filling the available window.
      expect(
        await panel.evaluate(element => element.scrollHeight - element.clientHeight),
      ).toBeLessThanOrEqual(1);
      await panel
        .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
        .click();
      await expect(panel).toHaveAccessibleName(adminText('admin.pages.area.preview'));
      await page.setViewportSize({ width: 1024, height: VIEWPORT_HEIGHT });
      await page.evaluate(() => scrollTo(0, 0));
      await expect(panel).toHaveCSS('position', 'static');
      await expect(panel).toHaveCSS('max-height', 'none');
      const before = await panel.evaluate(element => element.getBoundingClientRect().top);
      await page.evaluate(() => scrollTo(0, 300));
      const after = await panel.evaluate(element => element.getBoundingClientRect().top);
      expect(before - after, 'Below xl the inspector moves with the document').toBeCloseTo(300, 0);
      await page.setViewportSize({ width: 1440, height: 480 });
      await scrollWorkspace();
      await expectPageSidePanel(page, panel, true);
    } finally {
      await page.goto('about:blank');
      try {
        if (root) {
          const response = await api.get(
            `${API}/api/admin/navigation/roots/${encodeURIComponent(root)}/removal`,
          );
          expect(response.status()).toBe(200);
          const preview = (await response.json()) as {
            removal: { revision: number; treeRevision: number; usageRevision: string };
          };
          const removed = await api.post(
            `${API}/api/admin/navigation/roots/${encodeURIComponent(root)}/remove`,
            {
              headers,
              data: {
                revision: preview.removal.revision,
                treeRevision: preview.removal.treeRevision,
                usageRevision: preview.removal.usageRevision,
                confirm: true,
                confirmMembershipRemoval: true,
              },
            },
          );
          expect(removed.status()).toBe(200);
        }
      } finally {
        await api.dispose();
        sql('DELETE FROM app_user WHERE email = ?', account.email);
      }
    }
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const enlargedText of [false, true]) {
      const textSize = enlargedText ? '200%' : 'production';
      const behavior = enlargedText ? 'reflow with 200% text' : 'retain their production frame';
      test(`Contact requests and detail ${behavior} in ${scheme}`, async ({ page, request }) => {
        await requireModules(request, test.info(), ['contact']);
        watchRequests(page);
        const account = createAdmin(`layout-contact-${scheme}-${String(enlargedText)}`);
        await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
        if (enlargedText) {
          await page.addInitScript(() => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync('html{font-size:200% !important}');
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          });
        }
        try {
          await signIn(page, account);
          const sample = PARAMETER_SAMPLES['contact/requests/:id'];
          if (sample === undefined) throw new Error('Contact detail requires its route sample.');
          // The setup of this project does not run after a red website case, but this file does: the sample is made here
          // if it is missing, so that one red case is not followed by others that name a wrong cause (issue 3086).
          const id = await sample();
          for (const width of [390, 1024, 1280, 1440, 3840]) {
            await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
            await openPage(page, 'contact/requests?status=open&size=25');
            await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
            const inboxLabel = `Contact requests ${width}px ${scheme} ${textSize}`;
            if (enlargedText) await expectContactReflow(page, inboxLabel);
            else await expectAdminFrame(page, inboxLabel);
            const heading = page.locator('main .page-header h1');
            const parents = page.locator('header bx-breadcrumbs li > :is(a, span)');
            if (width === 390) {
              await expect(page.locator('header .phone-title')).toHaveText(
                adminText('admin.nav.contact'),
              );
              await expect(heading).toHaveText(adminText('admin.nav.contact'));
              expect((await heading.boundingBox())?.width).toBe(1);
            } else {
              await expect(parents).toHaveText([
                adminText('admin.nav.dashboard'),
                adminText('admin.moduleNames.contact'),
              ]);
              expect((await heading.boundingBox())?.width).toBeGreaterThan(1);
            }
            // The final parent must still fit at 200% text (#1828).
            if (enlargedText && width === 1440) {
              const trail = await page.evaluate(() => {
                const item = document.querySelector('header bx-breadcrumbs li:last-child');
                if (item === null) return null;
                const style = getComputedStyle(item);
                const lineHeight =
                  Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5;
                return { height: item.getBoundingClientRect().height, lineHeight };
              });
              expect(trail, 'the breadcrumb trail is in the header').not.toBeNull();
              expect(
                trail?.height ?? 0,
                'the last breadcrumb is at most three lines high',
              ).toBeLessThanOrEqual(3 * (trail?.lineHeight ?? 0));
            }
            const footer = page.locator('bx-admin-contact-inbox bx-pagination:visible');
            await expect(footer.getByLabel(adminText('pagination.pageSize'))).toHaveValue('25');
            await expect(footer.locator('option')).toHaveText(['20', '25', '50']);
            await expect(footer.locator('.range')).toBeVisible();
            const box = await footer.boundingBox();
            const container = await footer.locator('..').boundingBox();
            if (box === null || container === null)
              throw new Error('Contact footer must be visible.');
            expect(box.x).toBeCloseTo(container.x, 0);
            expect(box.x + box.width).toBeLessThanOrEqual(container.x + container.width + 1);

            await openPage(page, `contact/requests/${id}?status=open&page=1&size=25`);
            await expect(page.locator('.conversation')).toHaveAttribute('aria-busy', 'false');
            const detailLabel = `Contact detail ${width}px ${scheme} ${textSize}`;
            if (enlargedText) await expectContactReflow(page, detailLabel);
            else await expectAdminFrame(page, detailLabel);
            expect((await heading.boundingBox())?.width).toBeGreaterThan(1);
            if (width !== 390)
              await expect(parents).toHaveText([
                adminText('admin.nav.dashboard'),
                adminText('admin.moduleNames.contact'),
                adminText('admin.nav.contact'),
              ]);
            const details = page.locator('.details');
            await expect(details).not.toHaveAttribute('tabindex');
            const split = await page.evaluate(() => matchMedia('(min-width: 64rem)').matches);
            await expect(details).toHaveCSS('position', split ? 'sticky' : 'static');
            await expect(details).toHaveCSS('overflow-y', split ? 'auto' : 'visible');
            await expect
              .poll(() =>
                details.evaluate(element => {
                  const cap = Number.parseFloat(getComputedStyle(element).maxHeight);
                  return Number.isNaN(cap) || element.getBoundingClientRect().height <= cap + 1;
                }),
              )
              .toBe(true);
            const back = page.getByRole('link', {
              name: adminText('admin.contact.back'),
              exact: true,
            });
            expect(
              Object.fromEntries(
                new URL((await back.getAttribute('href')) ?? '', page.url()).searchParams,
              ),
            ).toEqual({ status: 'open', page: '1', size: '25' });

            // the lists that scrolled sideways at 200 % text (#1801, #1811): Users, Content and Tags reflow inside the viewport
            if (enlargedText) {
              for (const list of ['users', 'content', 'content/tags']) {
                await openPage(page, list);
                // soft: one list that scrolls must not hide the state of the next ones
                expect
                  .soft(
                    await sidewaysOverflow(page, width),
                    `${list} ${width}px ${scheme} ${textSize}: horizontal scrolling`,
                  )
                  .toBeNull();
              }
            }

            // the pages whose badges, preview columns, entry rows and headings scrolled sideways at 200 % text (#1828)
            if (enlargedText && width === 390) {
              const outbox = PARAMETER_SAMPLES['email/outbox/:id'];
              if (outbox === undefined) throw new Error('Outbox detail requires its route sample.');
              const mail = await outbox();
              for (const path of [
                '',
                'settings/website',
                'content/structure',
                'profile',
                `email/outbox/${mail}`,
              ]) {
                await openPage(page, path);
                if (path === 'profile') {
                  const role = page.locator('.roles bx-badge .text').filter({
                    hasText: adminText('admin.users.profile.ROLE_ADMIN'),
                  });
                  await expect(role).toBeVisible();
                  await page.evaluate(() => document.fonts.ready.then(() => undefined));
                  expect(
                    await role.evaluate(element => {
                      const range = document.createRange();
                      range.selectNodeContents(element);
                      return range.getClientRects().length;
                    }),
                  ).toBe(1);
                }
                expect(
                  await page.evaluate(() => document.documentElement.scrollWidth),
                  `${path === '' ? 'dashboard' : path} ${width}px ${scheme} ${textSize}: horizontal scrolling`,
                ).toBeLessThanOrEqual(width);
              }
            }
          }
        } finally {
          await page.goto('about:blank');
          sql('DELETE FROM app_user WHERE email = ?', account.email);
        }
      });
    }
  }

  const setMailStates = (page: Page) =>
    page.route('**/api/admin/mail-account?view=status', route =>
      route.fulfill({
        json: {
          smtp: { verified: false },
          copyMode: 'imap',
          imap: { verified: true },
          runtime: { newsletterBlockedReason: null },
        },
      }),
    );

  // The longest word of a tile in Dutch, "Nieuwsbriefaanmelding", once reached beyond its tile and the window (#2651).
  for (const locale of ['nl', 'de', 'pl'] as const) {
    test(`the dashboard reflows in ${locale} with 200% text`, async ({ page }) => {
      const account = createAdmin(`layout-${locale}`);
      try {
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        await signIn(page, account);

        await setMailStates(page);
        const total = 98_765;
        const figure = new Intl.NumberFormat(locale).format(total);
        const counts = {
          published: total,
          draft: total,
          scheduled: total,
          expired: total,
          notPlaced: total,
        };
        await page.route('**/api/admin/content-summary*', route =>
          route.fulfill({ json: { pages: counts, posts: counts, truncated: false, recent: [] } }),
        );
        await page.route('**/api/admin/contact-requests?*', route =>
          route.fulfill({ json: { items: [], total, counts: { new: total, read: total } } }),
        );
        await page.route('**/api/admin/outbox?*', route =>
          route.fulfill({ json: { items: [], total } }),
        );
        await page.route('**/api/admin/insights/summary?*', route =>
          route.fulfill({ json: busyUsage(30) }),
        );
        // Exercise the real formatter even when the library is empty (issue 2875).
        for (const [bytes, size] of [
          [314_573, /307,2\s*kB/i],
          [314_573 * 1024, /307,2\s*MB/i],
        ] as const) {
          const media = '**/api/admin/media-summary';
          await page.route(media, route =>
            route.fulfill({ json: { count: total, bytes, notReleased: 12_345, recent: [] } }),
          );
          await page.goto(`${REAL_ADMIN}?lang=${locale}`);
          const longWord = page.locator('bx-admin-mail-tile dt', {
            hasText: adminText('admin.dashboard.kpi.mail.newsletterSignUp', {}, locale),
          });
          // Only the loaded tile has a list of terms. Hidden texts reserve space while it loads.
          await expect(longWord).toBeVisible();
          await expect(page.locator('#bx-kpi-media-storage-value')).toHaveText(size);
          await expect(page.locator('#bx-kpi-media-count-value')).toHaveText(figure);
          await expect(page.locator('#bx-kpi-pages-published-value')).toHaveText(figure);
          await expect(page.locator('bx-admin-kpis bx-skeleton')).toHaveCount(0);
          await expect(page.locator('html')).toHaveCSS('font-size', '32px');
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          for (const width of [390, 1024, 1280, 1440]) {
            await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
            await expect(longWord).toBeVisible();
            const label = `${locale} ${bytes} bytes at ${width}px`;
            if (width === 390) {
              const search = await page.locator('header bx-command-palette .trigger').boundingBox();
              const help = await page.locator('header .help-button').boundingBox();
              expect(
                search &&
                  help &&
                  (search.x + search.width <= help.x || search.y + search.height <= help.y),
                label,
              ).toBe(true);
            }
            if (width === 390 || width === 1280) {
              const badges = page.locator('bx-admin-mail-tile dd bx-badge:not(.alternative) .text');
              await expect(badges.first()).toBeVisible();
              const smtp = page.locator('#bx-kpi-mail-smtp-value bx-badge:not(.alternative) .text');
              await expect(smtp).toBeVisible();
              await expect(smtp).toHaveText(
                adminText('admin.dashboard.kpi.mail.notVerified', {}, locale),
              );
              await expect(
                page.locator('#bx-kpi-mail-imap-value bx-badge:not(.alternative) .text'),
              ).toHaveText(adminText('admin.dashboard.kpi.mail.verified', {}, locale));
              const split = await badges.evaluateAll(labels =>
                labels.flatMap(element => {
                  const node = element.firstChild;
                  if (node?.nodeType !== Node.TEXT_NODE) return [];
                  const range = document.createRange();
                  return [...(node.textContent ?? '').matchAll(/\S+/gu)]
                    .filter(word => {
                      range.setStart(node, word.index);
                      range.setEnd(node, word.index + word[0].length);
                      return range.getClientRects().length > 1;
                    })
                    .map(word => word[0]);
                }),
              );
              expect(split, label).toEqual([]);
            }
            expect
              .soft(await sidewaysOverflow(page, width), `${label}: scrolls sideways`)
              .toBeNull();
            const overflow = await page
              .locator('bx-admin-kpi-tile dd')
              .evaluateAll(values =>
                values
                  .filter(value => value.scrollWidth > value.clientWidth)
                  .map(value => value.textContent),
              );
            expect.soft(overflow, `${label}: values exceed their columns`).toEqual([]);
          }
          await page.unroute(media);
        }
      } finally {
        await page.goto('about:blank');
        sql('DELETE FROM app_user WHERE email = ?', account.email);
      }
    });
  }

  test('dashboard rows fill the grid and share a height at all four widths', async ({
    page,
    request,
  }) => {
    await requireModules(request, test.info(), ['contact']);
    const account = createAdmin('layout-dashboard');
    const api = await apiSession(account);
    try {
      await withActiveModule(api, API, test.info(), 'statistics', async statistics => {
        await signIn(page, account);
        await setMailStates(page);
        await openPage(page, '');
        await expect(page.locator('bx-admin-kpis bx-skeleton')).toHaveCount(0);
        const smtp = page.locator('#bx-kpi-mail-smtp-value bx-badge:not(.alternative) .badge');
        for (const width of [320, 390, 768, 1024, 1280, 1440, 1920]) {
          await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
          await expect(smtp).toHaveCSS('padding-inline-start', '12px');
          if (width === 1280) {
            const tops = await page
              .locator('bx-admin-mail-tile dd')
              .evaluateAll(values =>
                values.slice(0, 2).map(value => value.getBoundingClientRect().top),
              );
            expect(tops).toHaveLength(2);
            expect(tops[0]).toBe(tops[1]);
          }
        }
        for (const width of [390, 1024, 1440, 3840]) {
          await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
          await expectAdminFrame(page, '/admin/');
          if (statistics) await expectDashboardRows(page, width);
        }
      });
    } finally {
      await api.dispose();
    }
  });

  // Usage figures of a large website, so that every number and name is long (#2615): the tile once made the dashboard
  // wider than the window at 200% text, and the values of a day reached beyond the page.
  test('the usage tile and the page Statistics reflow with 200% text', async ({ page }) => {
    const account = createAdmin('layout-usage');
    const api = await apiSession(account);
    try {
      await withActiveModule(api, API, test.info(), 'statistics', async statistics => {
        if (!statistics) return;
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        const usage = busyUsage(30);
        const pageViews = new Intl.NumberFormat(INTL_LOCALES[FIRST_LOCALE]).format(usage.pageViews);
        await page.route('**/api/admin/insights/summary?*', route =>
          route.fulfill({ json: usage }),
        );
        await signIn(page, account);
        for (const width of [390, 1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
          for (const path of ['', 'statistics']) {
            await openPage(page, path);
            const chart = page.locator('bx-usage-trend');
            const label = `${path === '' ? 'dashboard' : path} ${width}px 200% text`;
            const numbers = page.locator('bx-usage-key-figures .number');
            // the shapes of loading figures are numbers too, so wait for the page views; the tile shows three figures
            await expect(numbers.nth(1)).toHaveText(pageViews);
            await expect(numbers).toHaveCount(path === '' ? 3 : 4);
            await expect(page.locator('html')).toHaveCSS('font-size', '32px');
            await chart.getByRole('slider').focus();
            // the first, a middle and the last day: the box opens to either side of the marked day
            for (const key of ['Home', 'PageDown', 'End']) {
              await page.keyboard.press(key);
              await expect(chart.locator('.values')).toBeVisible();
              expect
                .soft(await sidewaysOverflow(page, width), `${label}, ${key}: scrolls sideways`)
                .toBeNull();
              const box = await chart.locator('.values').boundingBox();
              expect.soft(box?.x ?? -1, `${label}, ${key}: left edge`).toBeGreaterThanOrEqual(0);
              expect
                .soft((box?.x ?? 0) + (box?.width ?? width), `${label}, ${key}: right edge`)
                .toBeLessThanOrEqual(width);
            }
            if (path === 'statistics' && width === 390) {
              await expectCompleteName(page, width, label);
            }
          }
        }
      });
    } finally {
      await api.dispose();
    }
  });

  // The foot rule of the sidebar (#2070, spec 4.2): the platform entries sit after a rule at the bottom edge while the
  // list fits, and scroll with the list in one scroll container when it does not, so no entry hides behind a pinned
  // foot. 1440 x 900 shows the first, 1440 x 640 with every home open the second.
  test('the sidebar foot sits at the bottom edge while everything fits and scrolls with the list at 1440 x 640', async ({
    page,
  }) => {
    const account = createAdmin('layout-sidebar-foot');
    const nav = page.locator('.sidebar bx-admin-nav');
    const setAll = async (open: boolean): Promise<void> => {
      // Expansion changes the filtered list asynchronously. Wait for the same button before moving on.
      const buttons = nav.locator('button.home-head');
      for (const button of await buttons.all()) {
        if ((await button.getAttribute('aria-expanded')) !== String(open)) await button.click();
        await expect(button).toHaveAttribute('aria-expanded', String(open));
      }
      const unsettled = nav.locator(`button.home-head[aria-expanded="${String(!open)}"]`);
      await expect(unsettled).toHaveCount(0);
    };
    const geometry = (): Promise<{
      host: { top: number; bottom: number; scroll: number; client: number; overflowY: string };
      work: { bottom: number };
      foot: { top: number; bottom: number };
      links: { top: number; bottom: number; text: string }[];
    }> =>
      nav.evaluate(host => {
        const box = (element: Element | null): DOMRect => {
          if (element === null) throw new Error('the navigation lacks its work or foot slot');

          return element.getBoundingClientRect();
        };
        const area = host.getBoundingClientRect();
        const foot = host.querySelector('.foot');

        return {
          host: {
            top: area.top,
            bottom: area.bottom,
            scroll: host.scrollHeight,
            client: host.clientHeight,
            overflowY: getComputedStyle(host).overflowY,
          },
          work: { bottom: box(host.querySelector('.work')).bottom },
          foot: { top: box(foot).top, bottom: box(foot).bottom },
          links: Array.from(foot?.querySelectorAll('.home-head') ?? []).map(link => ({
            top: link.getBoundingClientRect().top,
            bottom: link.getBoundingClientRect().bottom,
            text: link.textContent?.trim() ?? '',
          })),
        };
      });

    await signIn(page, account);

    // everything fits: the foot is the last thing in the sidebar, at its bottom edge, under the work slot
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await expect(nav.locator('.foot .home-head').first()).toBeVisible();
    await setAll(false);
    const fits = await geometry();

    expect(fits.host.scroll, 'a closed list needs no scrolling at 1440 x 900').toBeLessThanOrEqual(
      fits.host.client,
    );
    expect(fits.foot.bottom).toBeGreaterThan(fits.host.bottom - 16);
    expect(fits.foot.top).toBeGreaterThanOrEqual(fits.work.bottom);

    // every home open at 1440 x 640: one scroll container, the foot behind the work slot, every foot entry reachable
    await page.setViewportSize({ width: 1440, height: 640 });
    await setAll(true);
    const tall = await geometry();

    expect(['auto', 'scroll'], 'the host of the navigation is the scroll container').toContain(
      tall.host.overflowY,
    );
    expect(tall.host.scroll, 'the open list is taller than the viewport').toBeGreaterThan(
      tall.host.client,
    );
    expect(tall.foot.top, 'the foot follows the work slot').toBeGreaterThanOrEqual(
      tall.work.bottom - 1,
    );
    expect(tall.links.map(link => link.text)).toEqual(
      expect.arrayContaining([
        adminText('admin.nav.users'),
        adminText('admin.nav.settings'),
        adminText('admin.nav.modules'),
      ]),
    );
    for (const name of [
      adminText('admin.moduleNames.email'),
      adminText('admin.nav.users'),
      adminText('admin.nav.settings'),
      adminText('admin.nav.modules'),
    ]) {
      const home = nav
        .locator('.foot')
        .getByRole(
          name === adminText('admin.nav.users') || name === adminText('admin.nav.modules')
            ? 'link'
            : 'button',
          {
            name,
            exact: true,
          },
        );

      await home.scrollIntoViewIfNeeded();
      await expect(home).toBeInViewport({ ratio: 1 });
    }
    await nav.evaluate(host => host.scrollTo({ top: host.scrollHeight }));
    const end = await geometry();
    const last = end.links.at(-1);

    expect(last?.text).toBe(adminText('admin.nav.modules'));
    expect(last?.bottom ?? Infinity).toBeLessThanOrEqual(end.host.bottom + 1);
    expect(last?.top ?? -Infinity).toBeGreaterThanOrEqual(end.host.top);
  });

  test('the pages without a session', async ({ page }) => {
    watchRequests(page);
    expect(OPEN.length, 'pages outside the frame').toBeGreaterThan(2);
    expect(
      OPEN.filter(entry => entry.link).length,
      'pages that open with a mail link',
    ).toBeGreaterThan(1);
    for (const width of [390]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      for (const { path, link } of OPEN) {
        // a link page is measured three times: without a token and with a made-up one (the dead-link notice), and
        // with the check answered 204 (the password form of a usable link, a real link needs the mail worker)
        const cases = link
          ? [
              { query: '', usable: false },
              { query: `?token=${LINK_TOKEN}`, usable: false },
              { query: `?token=${LINK_TOKEN}`, usable: true },
            ]
          : [{ query: '', usable: false }];

        for (const { query, usable } of cases) {
          // each opening with a token asks the server whether the link is usable and takes a unit of its budget
          resetLimits();
          await page.route(/\/api\/(?:password|invitations)\/check$/, route =>
            usable ? route.fulfill({ status: 204 }) : route.continue(),
          );
          await page.goto(`${REAL_ADMIN}${path}${query}`);
          await expect(page.locator('.shell .card').first()).toBeVisible();
          if (query !== '') {
            await expect(page.locator(usable ? 'input[type="password"]' : '.done')).toBeVisible();
          }
          await settled(page, { loadingStates: true });
          await expectAdminFrame(
            page,
            `/admin/${path}${query === '' ? '' : usable ? ' with a usable link' : ' with a dead link'}`,
          );
          await page.unroute(/\/api\/(?:password|invitations)\/check$/);
        }
      }
    }
  });

  test('the pages of a signed-in administrator', async ({ page }) => {
    const account = createAdmin('layout');
    watchRequests(page);
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await withAdminSweepModules(account, async modules => {
      await signIn(page, account);
      await measureAdminPages(page, modules, account.email);
    });
  });

  // Every list by name, so none can drop out. Pages, posts and contents need the v4 model: content-v4.spec.ts. The
  // comments need a project that makes the module available: comments.spec.ts.
  const LISTS: readonly { path: string; refresh?: string; views?: typeof LONGEST_WORDS }[] = [
    { path: 'contact/requests', refresh: 'admin.contact.refresh', views: LONGEST_WORDS },
    { path: 'content' },
    { path: 'media' },
    { path: 'users' },
    { path: 'customers' },
    { path: 'newsletter/subscribers' },
    { path: 'newsletter/lists' },
    { path: 'newsletter/subscribers?view=segments' },
    { path: 'content/categories?view=list' },
    { path: 'content/tags' },
    { path: 'email/outbox', refresh: 'mail.refresh', views: LONGEST_WORDS },
    { path: 'email/delivery' },
  ];

  test('no list moves its entries when they are selected or load again', async ({ page }) => {
    const account = createAdmin('layout-lists');
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await withAdminSweepModules(account, async modules => {
      // Two entries each for the lists of the server: with a single one, "one entry" already is the whole page.
      // `answerEmptyLists` has the others.
      for (const table of ['contact_request', 'mail_intent'] as const)
        while (rowsOf(table) < 2) {
          const before = rowsOf(table);
          await postLayoutContact();
          await expect.poll(() => rowsOf(table), { message: table }).toBeGreaterThan(before);
        }
      await contentId();
      await customerId();
      const newsletter = modules.includes('newsletter');
      if (newsletter) await subscriberId();
      const second = [blogRouteSample(), customerRouteSample()];
      try {
        if (newsletter && rowsOf('newsletter_subscriber') < 2)
          await createSubscriber('layout-second');
        await signIn(page, account);
        await answerEmptyLists(page);
        for (const { path, refresh, views } of LISTS) {
          const route = path.replace(/\?.*/, '');
          if (!includeAdminModuleRoute(route, modules, test.info())) continue;
          await openPage(page, path);
          await expectEntriesStay(page, path, { views, refresh });
        }
      } finally {
        for (const sample of second) sample.remove();
      }
    });
  });

  // On a phone the rows come first: the fields used to fill the first screen (#2640).
  test('a list shows its first row on a phone and keeps its filters behind one button', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const lists: readonly (readonly [string, string | null])[] = [
      ['users', null],
      ['content/pages', null],
      ['content/posts', 'blog'],
      ['contact/requests', 'contact'],
      ['email/outbox', null],
      ['media', 'media'],
      ['newsletter/subscribers', 'newsletter'],
      ['customers', 'customers'],
    ];
    const active = new Set(await requireModules(request, test.info(), []));
    await signIn(page, createAdmin('layout-phone-filters'));
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [path, module] of lists) {
      if (module !== null && !active.has(module)) continue;
      for (const locale of ENABLED_LOCALES) {
        await openPage(page, `${path}?lang=${locale}`);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        const name = `${path} ${locale}`;
        await expect(page.locator('bx-list-filters .opener'), name).toBeVisible();
        await expect(page.locator('bx-list-filters .choices'), name).toBeHidden();
        const first = page
          .locator('bx-list-rows')
          .locator('.cards > li, .accounts > li, .gallery > li, bx-empty-state')
          .filter({ visible: true })
          .first();
        await expect(first, name).toBeVisible();
        // the whole row, or of a tall card its picture or name and the first facts; the list may still take new rows
        await expect
          .poll(
            async () => {
              const box = await first.boundingBox();
              return box === null ? Infinity : box.y + Math.min(box.height, 200);
            },
            { message: name },
          )
          .toBeLessThanOrEqual(844);
      }
    }
    await openPage(page, `users?lang=${FIRST_LOCALE}`);
    const opener = page.locator('bx-list-filters .opener').getByRole('button');
    const chips = page.locator('bx-active-filters bx-chip');
    await expect(opener).toHaveText(adminText('admin.list.filters.title'));
    await chooseFilter(page, adminText('admin.users.profiles'), 'ROLE_ADMIN');
    await expect(opener).toHaveText(adminText('admin.list.filters.set', { count: 1 }));
    await expect(opener).toBeFocused();
    await expect(chips).toHaveText([
      adminText('admin.list.chip', {
        name: adminText('admin.users.profiles'),
        value: adminText('admin.users.profile.ROLE_ADMIN'),
      }),
    ]);
    await expect(page.locator('.accounts > li').first()).toBeInViewport();
    await chips.getByRole('button').click();
    await expect(chips).toHaveCount(0);
    await expect(opener).toHaveText(adminText('admin.list.filters.title'));
    await expect(opener).toBeFocused();

    // A chip says which filter it is, so it is long: it wraps between words, whole and inside the page (issue 2743).
    await page.setViewportSize({ width: 320, height: 844 });
    for (const locale of ENABLED_LOCALES) {
      await openPage(
        page,
        `email/outbox?q=layout&kind=contact-reply&from=2026-12-24&lang=${locale}`,
      );
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(chips).toHaveCount(3);
      for (const chip of await chips.locator('.label').all()) {
        await expect(chip, locale).toContainText(': ');
        expect.soft(await brokenWords(chip), locale).toEqual([]);
      }
      expect
        .soft(
          await chips.evaluateAll(items =>
            items.map(item => {
              const box = item.getBoundingClientRect();
              const label = item.querySelector('.label');
              return (
                box.left >= 0 &&
                box.right <= document.documentElement.clientWidth &&
                label !== null &&
                label.scrollWidth <= label.clientWidth
              );
            }),
          ),
          locale,
        )
        .toEqual([true, true, true]);
    }
  });

  // The longest state line of the mailbox and "Reset filters" once squeezed the date fields to "TT.MM" (#2651).
  test('the date filters of the contact list show the whole date beside a long state line', async ({
    page,
    request,
  }) => {
    await requireModules(request, test.info(), ['contact']);
    await page.route('**/api/admin/contact-import-status*', route =>
      route.fulfill({
        json: {
          state: 'recovery_failed',
          importedCount: 0,
          unmatchedCount: 0,
          page: 1,
          pages: 1,
          requestIds: [],
          lastCheckedAt: '2026-12-23T06:00:00Z',
        },
      }),
    );
    await signIn(page, createAdmin('layout-contact-dates'));
    for (const locale of ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl']) {
      await openPage(page, `contact/requests?lang=${locale}&search=e`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('bx-admin-contact-inbox [bar-status]')).not.toBeEmpty();
      for (const width of [1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        const missing = await page
          .locator('bx-admin-contact-inbox bx-date-field input')
          .evaluateAll(inputs =>
            inputs.map(input => {
              const field = input as HTMLInputElement;
              const style = getComputedStyle(field);
              const context = document.createElement('canvas').getContext('2d');
              if (context === null) throw new Error('No canvas to measure the text with.');
              context.font = style.font;
              const text = Math.max(
                context.measureText(field.placeholder).width,
                context.measureText('28.08.2028').width,
              );
              const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
              return Math.max(0, Math.ceil(text + padding - field.clientWidth));
            }),
          );
        expect
          .soft(missing, `${locale} ${String(width)}: pixels missing for the date`)
          .toEqual([0, 0]);
      }
    }
  });

  async function measureAdminPages(
    page: Page,
    modules: readonly string[],
    email: string,
  ): Promise<void> {
    expect(FRAME.length, 'pages in the frame').toBeGreaterThan(5);
    // the list of the requests is measured with an entry, also when the setup of this project did not run
    if (modules.includes('contact')) await contactRequestId();

    // every route with a parameter has a sample record; the sample becomes the path
    const paths: { pattern: string; path: string }[] = [];

    for (const pattern of FRAME) {
      const sample = PARAMETER_SAMPLES[pattern];
      const parameterized = pattern.includes(':');

      expect(
        !parameterized || sample !== undefined,
        `no sample record for the route ${pattern}`,
      ).toBe(true);
      if (!includeAdminModuleRoute(pattern, modules, test.info())) continue;
      paths.push({
        pattern,
        path:
          parameterized && sample !== undefined
            ? pattern.replace(/:\w+(?:\/:\w+)*/, await sample(email))
            : pattern,
      });
    }
    for (const width of [1440]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const measured = new Set<string>();

      for (const { pattern, path } of paths) {
        // opening a request in the detail marks it read, so the New folder of the inbox is filled again first
        if (path === 'contact/requests') sql("UPDATE contact_request SET status = 'new'");
        await openPage(page, path === 'content/new' ? 'content/new?kind=page' : path);
        const pathname = new URL(page.url()).pathname;
        if (pathname.endsWith('/content/categories') || pathname.endsWith('/content/tags')) {
          await expect(page.locator('bx-admin-blog-taxonomy bx-skeleton')).toHaveCount(0);
          await expect(
            page
              .locator('bx-admin-blog-taxonomy .term-row, bx-admin-blog-taxonomy bx-empty-state')
              .first(),
          ).toBeVisible();
        } else if (pathname.endsWith('/content/new') || PARAMETER_SAMPLES[pattern] === contentId) {
          await expect(
            page.locator('bx-admin-blog-editor .translation bx-form-field').first(),
          ).toBeVisible();
        }
        // a redirect shows a page that is measured once
        if (measured.has(page.url())) continue;
        measured.add(page.url());

        const known = KNOWN_FAILURES[pathname];

        await expectAdminFrame(page, pathname, {
          excuse: known?.widths.includes(width) === true ? known.excuse : [],
        });
        if (pathname.endsWith('/contact/requests')) await expectInboxList(page, width);
      }
    }
  }

  test('Content taxonomy workspaces and their open editors keep the frame at phone, rail and maximum widths', async ({
    page,
    request,
  }) => {
    await requireModules(request, test.info(), ['blog']);
    watchRequests(page);
    await signIn(page, createAdmin('layout-structure'));

    for (const kind of ['categories', 'tags']) {
      await openPage(page, `content/${kind}`);
      await expect(page.locator('bx-admin-blog-taxonomy bx-skeleton')).toHaveCount(0);

      for (const width of [390, 1024, 1440, 3840]) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        await expectAdminFrame(page, `/admin/content/${kind}`);
        const search = await page
          .locator('bx-admin-blog-taxonomy')
          .getByRole('searchbox')
          .boundingBox();
        if (search === null) throw new Error('The collection search must be visible.');
        expect(
          search.width,
          'Search retains a usable width beside collection actions',
        ).toBeGreaterThanOrEqual(240);
      }

      const workspace = page.locator('bx-admin-blog-taxonomy');
      if (kind === 'categories') {
        await expect(workspace.locator('bx-pagination')).toHaveCount(0);
        await workspace
          .getByRole('button', { name: adminText('admin.blog.taxonomy.list'), exact: true })
          .click();
      }
      const size = workspace.locator('bx-pagination').getByLabel(adminText('pagination.pageSize'));
      await expect(size.locator('option')).toHaveText(['20', '25', '50', '100']);
      await size.selectOption('25');
      await expect(page).toHaveURL(/page=1.*size=25|size=25.*page=1/);
      await page.reload();
      await expect(
        page
          .locator('bx-admin-blog-taxonomy bx-pagination')
          .getByLabel(adminText('pagination.pageSize')),
      ).toHaveValue('25');
      if (kind === 'categories') {
        await page
          .locator('bx-admin-blog-taxonomy')
          .getByRole('button', { name: adminText('admin.blog.taxonomy.tree'), exact: true })
          .click();
        await expect(page.locator('bx-admin-blog-taxonomy bx-pagination')).toHaveCount(0);
      }

      await page.locator('.page-header .new-term button').click();
      await expect(page.locator('bx-admin-blog-taxonomy .term-form')).toBeVisible();

      for (const width of [390, 1024, 1440, 3840]) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        await expect(page.locator('bx-admin-blog-taxonomy .term-form')).toBeVisible();
        await expectAdminFrame(page, `/admin/content/${kind} with editor`);
        const inspector = page.locator('bx-admin-blog-taxonomy .inspector');
        const form = await inspector.locator('.term-form').boundingBox();
        const actions = await inspector.locator('.term-form > .actions').boundingBox();
        const panel = await inspector.boundingBox();
        if (form === null || actions === null || panel === null)
          throw new Error('The inspector, form and its contextual actions must be visible.');
        expect(actions.x, 'Inspector actions start with the form fields').toBeCloseTo(form.x, 0);
        expect(
          actions.x + actions.width,
          'Inspector actions stay inside their form',
        ).toBeLessThanOrEqual(form.x + form.width + 1);
        expect(
          actions.y + actions.height,
          'Inspector actions stay inside the editing surface',
        ).toBeLessThanOrEqual(panel.y + panel.height + 1);
        await expect(
          inspector.getByRole('button', { name: adminText('admin.blog.save'), exact: true }),
        ).toBeVisible();
        await expect(
          inspector.getByRole('button', {
            name: adminText('admin.blog.taxonomy.backToList'),
            exact: true,
          }),
        ).toBeVisible();
      }
    }
  });

  test('Navigation collection and inspector retain the frame and usable search at all supported widths', async ({
    page,
  }) => {
    watchRequests(page);
    await signIn(page, createAdmin('layout-navigation-roots'));
    await openPage(page, 'content/structure');
    const navigation = page.locator('bx-admin-navigation');
    await expect(navigation).toBeVisible();
    await expect(navigation.locator('bx-skeleton')).toHaveCount(0);
    for (const width of [390, 1024, 1440, 3840]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await expectAdminFrame(page, '/admin/content/structure collection');
      const search = await navigation
        .getByLabel(adminText('admin.pages.search'), { exact: true })
        .boundingBox();
      if (search === null) throw new Error('Navigation search must be visible');
      expect(search.width).toBeGreaterThanOrEqual(240);
    }
    await page
      .locator('.page-header')
      .getByRole('button', { name: adminText('admin.navigation.add'), exact: true })
      .click();
    await expect(navigation.locator('.entry-form')).toBeVisible();
    for (const width of [390, 1024, 1440, 3840]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await expectAdminFrame(page, '/admin/content/structure inspector');
      await expect(
        navigation
          .locator('.inspector')
          .getByRole('button', { name: adminText('admin.blog.save'), exact: true }),
      ).toBeVisible();
    }
  });

  test('Media Explorer keeps a usable collection and compact image list at supported widths', async ({
    page,
  }) => {
    // The upload waits up to 90 s for the media worker.
    test.setTimeout(180_000);
    watchRequests(page);
    const account = createAdmin('layout-media-explorer');
    await signIn(page, account);
    const origin = new URL(REAL_ADMIN).origin;
    const name = `explorer-layout-${Date.now()}.png`;
    const uploaded = await page.request.post(`${origin}/api/admin/media`, {
      headers: { Origin: origin, 'X-Requested-With': 'XMLHttpRequest' },
      multipart: {
        file: {
          name,
          mimeType: 'image/png',
          buffer: readFileSync(join(ROOT, 'frontend/e2e/fixtures/lake.png')),
        },
      },
    });
    expect(uploaded.status()).toBe(202);
    const asset = (await uploaded.json()) as { id: string };
    try {
      await expect
        .poll(
          async () => {
            const response = await page.request.get(`${origin}/api/admin/media/${asset.id}`);
            return ((await response.json()) as { status: string }).status;
          },
          { timeout: 90_000 },
        )
        .toBe('ready');
      await openPage(page, 'media');
      const browser = page.locator('bx-media-browser');
      const filtered = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/admin/media' && url.searchParams.get('q') === name;
      });
      await browser
        .getByRole('searchbox', { name: adminText('media.search'), exact: true })
        .fill(name);
      expect((await filtered).status()).toBe(200);
      const row = browser.locator(`[data-media-id="${asset.id}"]`);
      await expect(browser.locator('.asset')).toHaveCount(1);
      await expect(row).toContainText(name);
      for (const view of [adminText('media.grid'), adminText('media.list')]) {
        await browser.getByRole('button', { name: view, exact: true }).click();
        for (const width of [390, 1024, 1440, 3840]) {
          await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
          await expectAdminFrame(page, `/admin/media ${view}`);
          const search = await browser
            .getByRole('searchbox', { name: adminText('media.search'), exact: true })
            .boundingBox();
          if (search === null) throw new Error('Media search must be visible');
          expect(search.width).toBeGreaterThanOrEqual(240);
          await expect(row.locator('img')).toBeVisible();
          await expect(row.getByRole('heading')).toBeVisible();
          await expect(
            row.getByText(adminText('media.queue.processing'), { exact: true }),
          ).toHaveCount(0);
          if (view === adminText('media.list')) {
            const preview = await row.locator('.preview').boundingBox();
            const title = await row.getByRole('heading').boundingBox();
            const card = await row.boundingBox();
            if (preview === null || title === null || card === null)
              throw new Error('The compact list needs an image, title and row');
            expect(preview.width).toBeLessThan(card.width / 2);
            expect(title.x).toBeGreaterThanOrEqual(preview.x + preview.width);
          }
        }
      }
      await row
        .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
        .click();
      await expect(browser.locator('bx-media-detail')).toBeVisible();
      for (const width of [1024, 1440, 3840]) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        const columns = await browser
          .locator('.gallery.list')
          .evaluate(element => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/));
        expect(columns, 'A real list retains one row column beside its inspector').toHaveLength(1);
        const collection = await browser.locator('.collection').boundingBox();
        const card = await row.boundingBox();
        const title = await row.getByRole('heading').boundingBox();
        if (collection === null || card === null || title === null)
          throw new Error('The selected list needs usable context beside the inspector');
        expect(card.width, 'The list row uses the entire collection width').toBeGreaterThanOrEqual(
          collection.width - 2,
        );
        expect(
          title.width,
          'Names retain a readable text area beside the inspector',
        ).toBeGreaterThanOrEqual(200);
      }
    } finally {
      const current = await page.request.get(`${origin}/api/admin/media/${asset.id}`);
      if (current.ok()) {
        let latest = (await current.json()) as { version: number; trashed: boolean };
        if (!latest.trashed) {
          const trashed = await page.request.post(`${origin}/api/admin/media/${asset.id}/trash`, {
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            data: { version: latest.version },
          });
          expect(trashed.status()).toBe(200);
          latest = (await (
            await page.request.get(`${origin}/api/admin/media/${asset.id}`)
          ).json()) as { version: number; trashed: boolean };
        }
        const removed = await page.request.delete(
          `${origin}/api/admin/media/${asset.id}?version=${latest.version}`,
          { headers: { Origin: origin, 'Content-Type': 'application/json' } },
        );
        expect(removed.status()).toBe(204);
      }
      sql('DELETE FROM app_user WHERE email = ?', account.email);
    }
  });

  // An entry that shrank below its content let the next one cover "Retry" and "Cancel" (issue 2729). The answers of the
  // server are made here, so the test needs no worker, no stored picture and leaves nothing in the library.
  test('every button of the upload window can be tapped with a failed, a waiting and a finished file', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const long = 'a-long-filename-from-a-camera-'.repeat(3);
    const files = ['failed', 'ready', 'open-1', 'open-2', 'open-3', 'waiting'].map(
      state => `${state}-${long}2026.png`,
    );
    await page.route('**/api/admin/media', async route => {
      const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
      const file = files.find(entry => body.includes(entry));
      if (route.request().method() !== 'POST' || file === undefined) return route.fallback();
      // three open requests are the most the queue sends at once, so the last file waits
      if (file.startsWith('open')) return;
      const ready = file.startsWith('ready');
      await route.fulfill({
        status: 201,
        json: {
          id: `upload-${ready ? 'ready' : 'failed'}`,
          kind: 'image',
          status: ready ? 'ready' : 'failed',
          ...(ready ? {} : { error: { code: 'processing_unavailable' } }),
          filename: file,
          variants: [],
          alt: {},
          title: {},
          caption: {},
          version: 1,
        },
      });
    });
    await signIn(page, createAdmin('layout-upload-window'));
    page.on('dialog', dialog => void dialog.accept());
    const dock = page.locator('bx-media-upload-dock aside');
    const rows = dock.locator('.queue > li');
    const tapped = async (label: string): Promise<string[]> => {
      const names: string[] = [];
      for (const button of await dock.getByRole('button').all()) {
        await button.scrollIntoViewIfNeeded({ timeout: 10_000 });
        const [text, reached] = await button.evaluate(element => {
          const box = element.getBoundingClientRect();
          const hit = element.ownerDocument.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return [element.textContent.trim(), element.contains(hit)] as const;
        });
        expect.soft(reached, `${label}: a tap on "${text}"`).toBe(true);
        names.push(text);
      }
      return names;
    };
    for (const locale of ENABLED_LOCALES) {
      const text = (key: string): string => adminText(key, {}, locale);
      await openPage(page, `media?lang=${locale}`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page
        .locator('bx-media-upload input[type=file]')
        .setInputFiles(
          files.map(file => ({ name: file, mimeType: 'image/png', buffer: Buffer.from(file) })),
        );
      await expect(rows).toHaveCount(files.length);
      for (const [index, state] of [
        [0, 'failed'],
        [1, 'ready'],
        [5, 'waiting'],
      ] as const)
        await expect(rows.nth(index)).toContainText(text(`media.queue.${state}`));
      for (const width of [320, 390, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme });
          const label = `${locale} ${String(width)} ${colorScheme}`;
          const names = await tapped(label);
          expect(names, label).toContain(text('media.retry'));
          expect(
            names.filter(name => name === text('media.cancel')),
            label,
          ).toHaveLength(5);
          // "Schließen" once stood there as "Schließ-en" (issue 2743)
          for (const button of await dock.locator('.dock-actions .text').all())
            expect.soft(await brokenWords(button), label).toEqual([]);
        }
        await dock.getByRole('button', { name: text('media.dock.collapse'), exact: true }).click();
        await expect(rows.first()).toBeHidden();
        expect(await tapped(`${locale} ${String(width)} collapsed`)).toContain(
          text('media.dock.expand'),
        );
        await dock.getByRole('button', { name: text('media.dock.expand'), exact: true }).click();
        await expect(rows.first()).toBeVisible();
      }
    }
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('Users app bar and list actions at phone, rail and desktop widths', async ({ page }) => {
    await signIn(page, createAdmin('layout-users'));
    await openPage(page, 'users');
    const bar = page.locator('.header-row');
    const heading = page.locator('main .page-header h1');
    const invite = page.locator('main .page-actions bx-button button');
    const account = bar.locator('.user > button.trigger');
    await expect(invite).toBeVisible();

    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const phone = width === 390;
      const height = phone ? 44 : 36;
      expect((await bar.boundingBox())?.height).toBe(56);
      await expect(account.locator('bx-avatar')).toBeVisible();
      expect((await account.boundingBox())?.height).toBe(44);
      await expect(bar.locator('.menu')).toBeVisible({ visible: phone });
      await expect(bar.locator('.phone-title')).toBeVisible({ visible: phone });
      await expect(bar.locator('.breadcrumbs li').first()).toBeVisible({ visible: !phone });
      await expect(bar.locator('.view-website')).toBeVisible({ visible: !phone });
      const title = await heading.boundingBox();
      const action = await invite.boundingBox();
      if (!title || !action) throw new Error('Users needs its heading and invitation action.');
      expect(action.height).toBe(height);
      if (phone) {
        await expect(bar.locator('.phone-title')).toHaveText(await heading.innerText());
        expect([title.width, title.height]).toEqual([1, 1]);
      } else {
        expect(title.width).toBeGreaterThan(1);
        expect(title.height).toBeGreaterThan(1);
        const parents = await bar.locator('.breadcrumbs li').allTextContents();
        expect(parents.map(parent => parent.trim())).not.toContain(await heading.innerText());
      }
      if (width === 1440) {
        expect(action.x).toBeGreaterThan(title.x + title.width);
        expect(action.y + action.height / 2).toBeCloseTo(title.y + title.height / 2, 0);
      } else {
        expect(action.y).toBeGreaterThan(title.y + title.height);
      }
      await account.click();
      const profile = bar.locator('.user .profile');
      await expect(profile).toBeVisible();
      expect((await profile.boundingBox())?.height).toBe(height);
      await page.keyboard.press('Escape');
      await expect(profile).toBeHidden();
    }
  });

  test.describe('coarse pointer', () => {
    test.use({ hasTouch: true });

    test('desktop actions retain touch height', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
      await signIn(page, createAdmin('layout-touch'));
      await openPage(page, 'users');
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const invite = page.locator('main .page-actions bx-button button');
      await expect(invite).toBeVisible();
      expect((await invite.boundingBox())?.height).toBe(44);
      expect((await page.locator('.header-row .view-website').boundingBox())?.height).toBe(44);
    });
  });

  test('the dashboard frame at phone, rail and maximum widths', async ({ page }) => {
    await signIn(page, createAdmin('layout-dashboard-frame'));
    for (const width of [390, 1024, 3840]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await openPage(page, '');
      await expectAdminFrame(page, 'dashboard');
    }
  });

  test('the rail tooltip appears beside the sidebar and above the header', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: VIEWPORT_HEIGHT });
    await signIn(page, createAdmin('layout-rail-tooltip'));
    const skipLink = page.locator('bx-skip-link a');
    const dashboard = page
      .locator('.sidebar nav')
      .getByRole('link', { name: adminText('admin.nav.dashboard'), exact: true });

    const showsDashboardTooltip = (): Promise<boolean> =>
      dashboard.evaluate((link, label) => {
        const sidebar = link.closest('.sidebar');
        // The descriptor-based navigation renders the tooltip in an overlay outside the sidebar.
        const tip =
          document.querySelector('.bx-admin-rail-pop .tip') ?? link.querySelector('.label');
        if (sidebar === null || tip?.textContent?.trim() !== label) return false;

        const box = tip.getBoundingClientRect();
        const rail = sidebar.getBoundingClientRect();
        const railEdge = rail.right - Number.parseFloat(getComputedStyle(sidebar).borderRightWidth);
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);

        return (
          box.width > 40 &&
          box.height > 0 &&
          box.left >= railEdge &&
          box.right <= innerWidth &&
          box.top >= 0 &&
          box.bottom <= innerHeight &&
          tip.contains(target)
        );
      }, adminText('admin.nav.dashboard'));

    await expect.poll(showsDashboardTooltip).toBe(false);
    await skipLink.focus();
    await dashboard.hover();
    await expect
      .poll(showsDashboardTooltip, { message: 'hover exposes the full tooltip' })
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect
      .poll(showsDashboardTooltip, { message: 'Escape dismisses the tooltip' })
      .toBe(false);

    await page.mouse.move(700, 600);
    await skipLink.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dashboard).toBeFocused();
    await expect
      .poll(showsDashboardTooltip, { message: 'keyboard focus exposes the full tooltip' })
      .toBe(true);
  });

  test('a slow API response is waited for: the form is measured, not its loading state', async ({
    page,
  }) => {
    watchRequests(page);
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await signIn(page, createAdmin('layout-slow'));
    await page.route(
      url => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/me'),
      async route => {
        await new Promise(resolve => setTimeout(resolve, 2_000));
        await route.continue();
      },
    );
    await openPage(page, 'settings/website');
    expect(await page.locator('main .loading').count(), 'no loading state is left').toBe(0);
    await expect(page.locator('main form').first(), 'the form has arrived').toBeVisible();
  });

  for (const editor of [
    {
      name: 'operator',
      route: 'settings/website',
      field: adminText('admin.operator.field.city'),
      api: '**/api/admin/operator',
    },
    {
      name: 'settings',
      route: 'settings/website',
      field: adminText('admin.settings.identity.siteName'),
      api: '**/api/admin/settings/website',
    },
  ]) {
    test(`a pending ${editor.name} save releases controls, retains edits and offers retry or reload`, async ({
      page,
    }) => {
      await page.clock.install();
      await signIn(page, createAdmin('save-deadline-' + editor.name));
      await openPage(page, editor.route);
      const fields =
        editor.name === 'operator'
          ? page.locator('section[aria-labelledby="operator-address"]')
          : page.locator('main form');
      const city = fields.getByRole('textbox', { name: editor.field, exact: true });
      const savedCity = await city.inputValue();
      await city.fill('Pending save draft');
      let pending: Route | undefined;
      await page.route(editor.api, route => {
        if (route.request().method() === (editor.name === 'operator' ? 'PUT' : 'PATCH')) {
          pending = route;
          return;
        }
        return route.continue();
      });
      try {
        const section = page.locator(
          editor.name === 'operator' ? 'bx-admin-operator' : '[data-section="settings-site"]',
        );
        const save = section.getByRole('button', {
          name: adminText('admin.blog.save'),
          exact: true,
        });
        await save.click();
        await expect.poll(() => pending !== undefined).toBe(true);
        // The live loading announcement changes the accessible name. Track the visible label.
        const saving = section.getByRole('button').filter({
          has: page.getByText(adminText('admin.blog.save'), { exact: true }),
        });
        await expect(saving).toHaveAttribute('aria-busy', 'true');
        await page.clock.fastForward(30_000);
        await expect(page.getByRole('alert')).toContainText(
          adminText('admin.operator.saveUnknown'),
        );
        await expect(city).toHaveValue('Pending save draft');
        await expect(
          section.getByText(adminText('sectionFooter.oneChange'), { exact: true }),
        ).toBeVisible();
        const retry = page.getByRole('button', {
          name: adminText('admin.operator.retrySave'),
          exact: true,
        });
        await expect(retry).toBeEnabled();
        await expect(retry).not.toHaveAttribute('aria-busy');
        await page
          .getByRole('button', { name: adminText('admin.operator.reloadSaved'), exact: true })
          .click();
        await expect(city).toHaveValue(savedCity);
        await expect(
          section.getByText(adminText('sectionFooter.unchanged'), { exact: true }),
        ).toBeVisible();
      } finally {
        await pending?.abort();
        await page.unroute(editor.api);
        await page.clock.resume();
      }
    });
  }

  test('every drawer entry hands focus to the page heading at 390px', async ({ page }) => {
    watchRequests(page);
    await page.setViewportSize({ width: 390, height: VIEWPORT_HEIGHT });
    await signIn(page, createAdmin('drawer-focus'));
    const menu = page.locator('header button.menu');
    const drawer = page.getByRole('dialog');
    await menu.click();
    const nav = drawer.locator('bx-admin-nav');
    const folders = nav.locator('button.home-head');
    await expect(folders.first()).toBeVisible();
    for (const folder of await folders.all()) {
      if ((await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
      await expect(folder).toHaveAttribute('aria-expanded', 'true');
    }
    const links = nav.locator('a[href]');
    await expect(links.nth(5)).toBeVisible();
    const entries = await links.evaluateAll(items => items.map(item => item.getAttribute('href')));
    expect(entries.length).toBeGreaterThan(5);
    for (const [index, href] of entries.entries()) {
      if (index > 0) await menu.click();
      const entry = links.nth(index);
      await expect(entry).toHaveAttribute('href', String(href));
      await entry.click();
      await expect(drawer).toBeHidden();
      await settled(page, { loadingStates: true });
      await expect(page.locator('main h1'), `focus after selecting ${href}`).toBeFocused();
    }
  });

  test('the phone toolbar: one row in long languages, the drawer closes on the current page, focused fields stay in view', async ({
    page,
  }) => {
    watchRequests(page);
    await page.setViewportSize({ width: 390, height: VIEWPORT_HEIGHT });
    const account = createAdmin('toolbar');
    const name = 'Maximiliane Wolkenstein-Oberhausen von Hohenzollern-Sigmaringen';

    sql('UPDATE app_user SET display_name = ? WHERE email = ?', name, account.email);
    await signIn(page, account);

    const menu = page.locator('header button.menu');
    const drawer = page.getByRole('dialog');
    const current = drawer.getByRole('link', {
      name: adminText('admin.nav.dashboard'),
      exact: true,
    });
    const accountMenu = page.locator('header bx-menu-button.user');
    const user = accountMenu.locator(':scope > button.trigger');
    const heading = page.locator('main .page-header h1');
    const target = async (control: Locator): Promise<number> =>
      control.evaluate(element => {
        const box = element.getBoundingClientRect();

        return Math.min(box.width, box.height);
      });

    // Choosing even the current page hands focus to its heading despite the skipped navigation (#335, #2329).
    const shown = page.url();

    await menu.click();
    await expect(current).toHaveAttribute('aria-current', 'page');
    await current.click();
    await expect(drawer).toBeHidden();
    await expect(heading).toBeFocused();
    await menu.press('Enter');
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(current).toBeFocused();
    await expect(current).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Enter');
    await expect(drawer).toBeHidden();
    await expect(heading).toBeFocused();
    expect(page.url(), 'the page stays the same').toBe(shown);

    await menu.click();
    // Escape reaches the drawer once it has the focus; before that there is nothing to close.
    await expect(drawer.locator(':focus')).toHaveCount(1);
    await expect(drawer.locator('bx-admin-language-menu, bx-theme-toggle')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();

    // the account action is the icon on a touch target; the long name stays in its accessible name
    await expect(user).toHaveAccessibleName(new RegExp(name));
    expect(await target(menu), 'touch target of the menu button').toBeGreaterThanOrEqual(44);
    expect(await target(user), 'touch target of the account action').toBeGreaterThanOrEqual(44);

    // The avatar owns language and scheme. Long translated labels still fit one app bar row.
    for (const locale of ENABLED_LOCALES) {
      const language = LANGUAGE_NAMES[locale];
      await page.setViewportSize({ width: 390, height: VIEWPORT_HEIGHT });
      await openPage(page, 'settings/website');
      await user.click();
      const languages = accountMenu.locator('bx-admin-language-menu');
      const trigger = languages.locator('button.trigger');
      await expect(trigger).toBeVisible();
      expect(await target(trigger), 'touch target of the language menu').toBeGreaterThanOrEqual(44);
      const schemes = accountMenu.locator('.schemes button[role="menuitemradio"]');
      await expect(schemes).toHaveCount(3);
      for (const option of await schemes.all()) {
        expect(await target(option), 'touch target of each scheme').toBeGreaterThanOrEqual(44);
      }
      await trigger.click();
      await languages.getByRole('menuitemradio', { name: language }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(trigger).toBeHidden();
      await expect(user).toBeFocused();
      for (const width of [390]) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        for (const path of ['', 'settings/website']) {
          await openPage(page, path);
          await expectAdminFrame(page, `/admin/${path} in ${locale} with a long name`);
        }
      }
    }

    // the software keyboard, as far as a desktop browser can show it: the viewport of a phone with the keyboard open;
    // every field of a form reached with Tab is drawn below the toolbar and inside the viewport
    await page.setViewportSize({ width: 390, height: 460 });
    await openPage(page, 'settings/website');
    const fields = page.locator('bx-admin-operator form :is(input, select, textarea)');

    await fields.first().focus();
    for (let field = 0; field < 8; field += 1) {
      const place = await page.evaluate(() => {
        const box = document.activeElement?.getBoundingClientRect();
        const header = document.querySelector('.page > .header')?.getBoundingClientRect();

        return {
          field: document.activeElement?.closest('main form') !== null,
          top: box?.top ?? -1,
          bottom: box?.bottom ?? -1,
          below: header?.bottom ?? 0,
          height: window.innerHeight,
          // what is drawn at the middle of the field: the field, not the toolbar or a bar over it
          seen:
            box !== undefined &&
            document.activeElement?.contains(
              document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
            ) === true,
          what: document.activeElement?.outerHTML.slice(0, 80),
        };
      });

      expect(place.field, `field ${field} is a field of the form`).toBe(true);
      expect
        .soft(place.top, `field ${field} starts below the toolbar`)
        .toBeGreaterThanOrEqual(place.below - 1);
      expect
        .soft(place.bottom, `field ${field} ends in the viewport`)
        .toBeLessThanOrEqual(place.height + 1);
      expect.soft(place.seen, `field ${field} is not covered: ${place.what}`).toBe(true);
      await page.keyboard.press('Tab');
    }
  });

  for (const [pathname, { excuse, widths }] of Object.entries(KNOWN_FAILURES)) {
    test(`known failure ${pathname}: the excused text is still too wide`, async ({ page }) => {
      watchRequests(page);
      await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
      await signIn(page, createAdmin(`known${pathname.replaceAll('/', '-')}`));
      for (const width of widths) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        await openPage(page, pathname.replace('/admin/', ''));
        await expectExcusedLines(page, pathname, excuse);
      }
    });
  }
});
