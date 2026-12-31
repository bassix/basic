import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import { gotoHydrated, test } from '../helpers/browser';
import {
  blogAddress,
  group,
  type OwnedContentPlacement,
  placeBlogContent,
  publishedPage,
  removeContentPlacements,
  state,
} from '../helpers/managed-pages';
import { requireModules } from '../helpers/modules';
import { resetLimits } from '../helpers/native';
import { API, apiSession, createAdmin, RUN, SITE_ORIGIN } from '../helpers/real-admin';

// #972: the header's parent items are links with a chevron, submenus open on hover, by keyboard and by touch, and the
// Blog listing has a list/grid choice that survives a reload. Every journey starts at the home page of the site.
const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
const LINKED = 'Lectures ' + RUN;
const TOGGLE = 'Memos ' + RUN;
const LINKED_CHILD = 'Lecture one ' + RUN;
const TOGGLE_CHILD = 'Memo one ' + RUN;

test.beforeEach(() => resetLimits());

let client: APIRequestContext;
const placements: OwnedContentPlacement[] = [];
const entries: string[] = [];

// A Group using its name in the address (a linked parent, overview mode) and a Group without an address (toggle only),
// each with one published Page below it, for the menu journeys.
test.beforeAll(async () => {
  test.setTimeout(180_000);
  client = await apiSession(createAdmin('header-listing'));
  const linked = await group(client, LINKED, { mode: 'overview' });
  const linkedChild = await publishedPage(client, LINKED_CHILD, linked);
  const toggle = await group(client, TOGGLE, { enabled: false });
  const toggleChild = await publishedPage(client, TOGGLE_CHILD, toggle);
  entries.push(toggleChild, toggle, linkedChild, linked);
  // other journeys add entries to the same menu: these two go first so that they never move behind More
  for (const id of [toggle, linked]) {
    const current = await state(client);
    const first = current.items
      .filter(row => row.parentId === null && row.id !== id)
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const moved = await client.post(API + `/api/admin/pages/${id}/move`, {
      headers,
      data: {
        revision: current.revision,
        routesRevision: current.routesRevision,
        parentId: null,
        beforeId: first?.id ?? null,
      },
    });
    expect(moved.status(), await moved.text()).toBe(200);
  }
});

// The Blog listing goes back to what other journeys expect: only the placements made here are removed.
test.afterAll(async () => {
  for (const placement of placements.reverse()) {
    await removeContentPlacements({ request: client }, placement, undefined, API);
  }
  // the two Groups sit at the front of the menu: leave it as other journeys (Structure ordering) expect it
  for (const id of entries) {
    const current = await state(client);
    const removed = await client.delete(API + '/api/admin/pages/' + id, {
      headers,
      params: {
        revision: String(current.revision),
        routesRevision: current.routesRevision ?? '',
        confirm: 'true',
        confirmPaths: 'true',
        confirmMembershipRemoval: 'true',
      },
    });
    expect(removed.status(), await removed.text()).toBe(204);
  }
});

const nav = (page: Page): Locator => page.locator('bx-public-header bx-navigation.nav');
const entry = (page: Page, label: string): Locator =>
  nav(page).locator('ul.items > li').filter({ hasText: label }).first();
// The chevron of a linked parent is named by the action, not by the link beside it (issue 1101).
const CHEVRON = 'Open submenu';
const chevron = (page: Page, label: string): Locator =>
  entry(page, label).getByRole('button', { name: CHEVRON, exact: true });
const submenu = (page: Page, label: string): Locator =>
  entry(page, label).locator('ul.submenu').first();

test.describe('pointer', { tag: '@starter-demo' }, () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('hover opens a submenu, leaving closes it, and the parent link goes to its Group page', {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en');
    await expect(nav(page).locator('ul.items')).toHaveAttribute('data-measured', '');
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);

    await expect(entry(page, LINKED)).not.toHaveClass(/overflowed/);
    await entry(page, LINKED).getByRole('link', { name: LINKED, exact: true }).hover();
    await expect(submenu(page, LINKED)).toBeVisible();
    await expect(chevron(page, LINKED)).toHaveAttribute('aria-expanded', 'true');
    // the pointer moves diagonally across the gap into the submenu: it stays open
    const target = await submenu(page, LINKED)
      .getByRole('link', { name: LINKED_CHILD })
      .boundingBox();

    expect(target).not.toBeNull();
    await page.mouse.move((target?.x ?? 0) + 12, (target?.y ?? 0) + (target?.height ?? 0) / 2, {
      steps: 12,
    });
    // the close delay (300 ms) has passed and the submenu is still there
    await page.waitForTimeout(500);
    await expect(submenu(page, LINKED)).toBeVisible();

    await page.mouse.move(700, 600);
    await expect(submenu(page, LINKED)).toBeHidden();
    await expect(chevron(page, LINKED)).toHaveAttribute('aria-expanded', 'false');

    // a click on the parent navigates to the overview of the Group
    await entry(page, LINKED).getByRole('link', { name: LINKED, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/en/lectures-${RUN}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(LINKED);
    await expectOneEdge(page, '.cards > *');
  });

  test('a Group without an address is a toggle only, and the keyboard opens and closes it', {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en');
    await expect(nav(page).locator('ul.items')).toHaveAttribute('data-measured', '');
    const toggle = entry(page, TOGGLE).locator('button.toggle');

    await expect(entry(page, TOGGLE).getByRole('link', { name: TOGGLE })).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(submenu(page, TOGGLE)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(submenu(page, TOGGLE).getByRole('link', { name: TOGGLE_CHILD })).toBeFocused();
  });

  test('the keyboard opens the chevron of a linked parent apart from its link', {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en');
    await expect(nav(page).locator('ul.items')).toHaveAttribute('data-measured', '');
    await entry(page, LINKED).getByRole('link', { name: LINKED, exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(chevron(page, LINKED)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(submenu(page, LINKED)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(submenu(page, LINKED)).toBeHidden();
    await expect(chevron(page, LINKED)).toBeFocused();
  });
});

test.describe('touch', { tag: '@starter-demo' }, () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } });

  test('a tap on the chevron toggles the submenu and a tap on the link navigates', {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en');
    await expect(nav(page).locator('ul.items')).toHaveAttribute('data-measured', '');
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);

    await chevron(page, LINKED).tap();
    await expect(submenu(page, LINKED)).toBeVisible();
    await chevron(page, LINKED).tap();
    await expect(submenu(page, LINKED)).toBeHidden();
    await entry(page, LINKED).getByRole('link', { name: LINKED, exact: true }).tap();
    await expect(page).toHaveURL(new RegExp(`/en/lectures-${RUN}$`));
  });
});

test('phone: the parent stays a link in the menu and its chevron expands the children inline', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/en');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const dialog = page.getByRole('dialog');
  const row = dialog.locator('ul.items > li').filter({ hasText: LINKED }).first();
  const button = row.getByRole('button', { name: CHEVRON, exact: true });

  await expect(row.getByRole('link', { name: LINKED, exact: true })).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(row.getByRole('link', { name: LINKED_CHILD })).toBeVisible();
  await row.getByRole('link', { name: LINKED, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/en/lectures-${RUN}$`));
});

test('the More menu keeps a linked parent a link with its own chevron', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoHydrated(page, '/en');
  await nav(page).evaluate(element => {
    element.style.maxWidth = '150px';
  });
  const more = nav(page).locator('.more > .parent > button');

  await expect(more).toBeVisible();
  await more.click();
  const row = nav(page).locator('.more-menu > li').filter({ hasText: LINKED }).first();

  await expect(row.getByRole('link', { name: LINKED, exact: true })).toBeVisible();
  await row.getByRole('button', { name: CHEVRON, exact: true }).click();
  await expect(row.getByRole('link', { name: LINKED_CHILD })).toBeVisible();
});

/** Heading and first card or row of a list begin at one edge (issue 2789). */
async function expectOneEdge(page: Page, first: string): Promise<void> {
  const left = (selector: string): Promise<number> =>
    page
      .locator(selector)
      .first()
      .evaluate(node => Math.round(node.getBoundingClientRect().left));
  await expect.poll(async () => (await left('h1')) - (await left(first))).toBe(0);
}

test.describe('listing', { tag: '@starter-demo' }, () => {
  test.beforeAll(async ({ request }) => {
    await requireModules(request, test.info(), ['blog']);
    for (const index of [1, 2, 3]) {
      const title = `Listing post ${index} ${RUN}`;
      const created = await client.post(API + '/api/admin/blog/posts', {
        headers,
        data: {
          kind: 'post',
          status: 'draft',
          publishedAt: null,
          teaserMediaId: null,
          translations: [
            {
              locale: 'en',
              title,
              slug: `listing-post-${index}-${RUN}`,
              excerpt: 'Excerpt ' + index,
              bodyMarkdown: 'Body ' + index,
              seoTitle: null,
              metaDescription: null,
              noindex: false,
              nofollow: false,
            },
          ],
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      const id = ((await created.json()) as { id: string }).id;
      placements.push(
        await placeBlogContent({ request: client }, id, `listing-post-${index}-${RUN}`, title, API),
      );
      const published = await client.post(API + `/api/admin/blog/posts/${id}/publish`, {
        headers,
        data: {},
      });
      expect(published.status(), await published.text()).toBe(200);
    }
  });

  for (const width of [390, 1440]) {
    test(`the list/grid choice persists after a reload at ${width} px`, {
      tag: '@starter-demo',
    }, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await gotoHydrated(page, '/en');
      if (width < 1024) await page.getByRole('button', { name: 'Open menu' }).click();
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Blog', exact: true })
        .first()
        .click();
      await expect(page).toHaveURL(await blogAddress({ request: client }, 'en', API));
      const list = page.getByRole('button', { name: 'List view' });
      const grid = page.getByRole('button', { name: 'Grid view' });
      const cards = page.locator('.post-grid');

      // the default is the grid
      await expect(grid).toHaveAttribute('aria-pressed', 'true');
      await expect(cards).not.toHaveClass(/post-list/);
      await expectOneEdge(page, '.post-grid > *');
      await list.click();
      await expect(list).toHaveAttribute('aria-pressed', 'true');
      await expect(cards).toHaveClass(/post-list/);
      await expectOneEdge(page, '.post-grid > *');

      await page.reload();
      // before hydration the root attribute already carries the choice, so the layout does not move
      await expect(page.locator('html')).toHaveAttribute('data-listing', 'list');
      await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('.post-grid')).toHaveClass(/post-list/);
      await page.getByRole('button', { name: 'Grid view' }).click();
      await page.reload();
      await expect(page.getByRole('button', { name: 'Grid view' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('.post-grid')).not.toHaveClass(/post-list/);
    });
  }
});
