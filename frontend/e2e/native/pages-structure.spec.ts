import { type APIRequestContext, expect, type Page } from '@playwright/test';

import { adminText, labelPattern } from '../helpers/admin-text';
import { gotoHydrated, test } from '../helpers/browser';
import {
  createContent,
  group,
  openLanguageTab,
  placeBlogContent,
  publishedPage,
  removeMedia,
  state,
} from '../helpers/managed-pages';
import { resetLimits } from '../helpers/native';
import { navigationCleanup } from '../helpers/navigation-cleanup';
import {
  API,
  apiSession,
  createAdmin,
  navigateIn,
  REAL_ADMIN,
  RUN,
  SITE_ORIGIN,
  signIn,
} from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';

// #934: Content and Structure are two areas. Every journey starts at the sign-in link of the home page.
const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
test.beforeEach(() => resetLimits());
let cleanup: (() => Promise<void>) | undefined;
let cleanupClient: APIRequestContext | undefined;
test.beforeAll(async () => {
  resetLimits();
  cleanupClient = await apiSession(createAdmin('pages-structure-cleanup'));
  cleanup = await navigationCleanup(cleanupClient, API, SITE_ORIGIN);
});
test.afterAll(async () => {
  try {
    await cleanup?.();
  } finally {
    await cleanupClient?.dispose();
  }
});

const open = async (page: Page): Promise<void> => {
  await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.pages'));
};

// A new Page is edited as blocks (issue 1341): one Text block gives it the content a save requires.
const addTextBlock = async (page: Page, text: string): Promise<void> => {
  const blocks = page.getByRole('region', { name: adminText('admin.blocks.heading') });
  await blocks.getByLabel(adminText('admin.blocks.type'), { exact: true }).selectOption('text');
  await blocks.getByRole('button', { name: adminText('admin.blocks.add'), exact: true }).click();
  await blocks.locator('textarea').first().fill(text);
};

test('a Group using its name in the address: create it, place a Page below it, publish and open the nested address', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = createAdmin('pages-group');
  const name = 'Guides ' + RUN;
  await signIn(page, account);
  await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.structure'));
  await page.getByRole('button', { name: adminText('admin.navigation.add'), exact: true }).click();
  await page.getByLabel(adminText('admin.pages.type'), { exact: true }).selectOption('group');
  await openLanguageTab(page);
  await page.getByLabel(adminText('admin.navigation.label'), { exact: true }).fill(name);
  await expect(
    page.getByRole('checkbox', { name: adminText('admin.pages.group.useName') }),
  ).toBeChecked();
  await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText(adminText('admin.pages.saved'));
  await expect(page.locator('.entry-row', { hasText: name }).locator('.address code')).toHaveText(
    `/${FIRST_LOCALE}/guides-` + RUN,
  );
  // content is written in its own area and placed from there
  await open(page);
  await createContent(page, 'page');
  const title = 'First guide ' + RUN;
  await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill(title);
  await addTextBlock(page, 'How to start.');
  await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await expect(
    page.getByRole('button', { name: adminText('admin.pages.area.place') }),
  ).toBeVisible();
  await page.getByRole('button', { name: adminText('admin.pages.area.place') }).click();
  const dialog = page.getByRole('dialog', { name: adminText('admin.pages.area.placeTitle') });
  await dialog
    .getByLabel(adminText('admin.pages.area.parent'), { exact: true })
    .selectOption({ label: name });
  // the preview is the real public path: language once, no doubled slash (issue 967)
  await expect(dialog.locator('.address code')).toHaveText(
    `/${FIRST_LOCALE}/guides-` + RUN + '/first-guide-' + RUN,
  );
  await dialog
    .getByLabel(adminText('admin.pages.area.parent'), { exact: true })
    .selectOption({ value: '' });
  await expect(dialog.locator('.address code')).toHaveText(`/${FIRST_LOCALE}/first-guide-` + RUN);
  await dialog
    .getByLabel(adminText('admin.pages.area.parent'), { exact: true })
    .selectOption({ label: name });
  await dialog
    .getByRole('button', { name: adminText('admin.pages.area.placeConfirm'), exact: true })
    .click();
  await expect(page.getByText(adminText('admin.pages.area.placed'))).toBeVisible();
  await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
  await page
    .locator('bx-publish-dialog dialog[open]')
    .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
    .click();
  await expect(page.getByText(adminText('admin.pages.editor.publishedNotice'))).toBeVisible();
  // the public site starts at its home page; the nested address answers
  await gotoHydrated(page, `/${FIRST_LOCALE}`);
  const response = await page.request.get(
    `${SITE_ORIGIN}/${FIRST_LOCALE}/guides-${RUN}/first-guide-${RUN}`,
  );
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('How to start.');
  // The shared route projection keeps the child's former address when its addressed parent changes.
  const client = await apiSession(account);
  const current = await state(client);
  const parent = current.items.find(row => row.labels[FIRST_LOCALE] === name);
  if (!parent) throw new Error('The addressed parent is missing.');
  const renamed = await client.put(`${API}/api/admin/pages/${parent.id}`, {
    headers,
    data: {
      revision: current.revision,
      routesRevision: current.routesRevision,
      kind: 'group',
      labels: { [FIRST_LOCALE]: 'Renamed guides ' + RUN },
      visible: true,
      newTab: false,
      confirmPaths: true,
    },
  });
  expect(renamed.status(), await renamed.text()).toBe(200);
  const oldPath = `/${FIRST_LOCALE}/guides-${RUN}/first-guide-${RUN}`;
  const newPath = `/${FIRST_LOCALE}/renamed-guides-${RUN}/first-guide-${RUN}`;
  const former = await page.request.get(`${SITE_ORIGIN}${oldPath}`, { maxRedirects: 0 });
  expect(former.status()).toBe(301);
  expect(former.headers()['location']).toBe(newPath);
  await gotoHydrated(page, `${SITE_ORIGIN}${oldPath}`);
  await expect(page).toHaveURL(`${SITE_ORIGIN}${newPath}`);
  await expect(page.locator('main')).toContainText('How to start.');
});

test('the sections of Structure → Edit keep their state through a language switch and a save', async ({
  page,
}) => {
  test.skip(
    FIRST_LOCALE !== 'en' || !ENABLED_LOCALES.includes('de'),
    'Switches between the English and German editor tabs.',
  );
  test.setTimeout(120_000);
  const account = createAdmin('pages-sections');
  const client = await apiSession(account);
  const name = 'Sections ' + RUN;
  await group(client, name);
  await signIn(page, account);
  await navigateIn(page, 'Content', 'Structure');
  await page
    .locator('.entry-row', { hasText: name })
    .getByRole('button', { name, exact: true })
    .click();
  const identity = page.locator('bx-accordion-item', { hasText: 'Name and URL' }).first();
  const position = page
    .locator('bx-accordion-item', { hasText: 'Position in the structure' })
    .first();
  await expect(identity.locator('details')).not.toHaveAttribute('open', '');
  await identity.locator('summary').click();
  await expect(identity.locator('details')).toHaveAttribute('open', '');
  await page.getByRole('tab', { name: 'Deutsch' }).click();
  await expect(page.getByRole('tab', { name: 'Deutsch' })).toHaveAttribute('aria-selected', 'true');
  await expect(identity.locator('details')).toHaveAttribute('open', '');
  await expect(position.locator('details')).not.toHaveAttribute('open', '');
  await page.getByRole('tab', { name: 'English' }).click();
  await expect(identity.locator('details')).toHaveAttribute('open', '');
  await position.locator('summary').click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByRole('status').first()).toHaveText('Pages saved.');
  await expect(identity.locator('details')).toHaveAttribute('open', '');
  await expect(position.locator('details')).toHaveAttribute('open', '');
  await identity.locator('summary').click();
  await page.getByRole('tab', { name: 'Deutsch' }).click();
  await expect(identity.locator('details')).not.toHaveAttribute('open', '');
});

test('a Group in redirect mode forwards to its first published subpage, one in overview mode lists them', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = createAdmin('pages-modes');
  const client = await apiSession(account);
  const redirect = await group(client, 'Forward ' + RUN);
  await publishedPage(client, 'Target ' + RUN, redirect);
  const overview = await group(client, 'Library ' + RUN, { mode: 'overview' });
  await publishedPage(client, 'Alpha ' + RUN, overview);
  await publishedPage(client, 'Beta ' + RUN, overview);
  await signIn(page, account);
  await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.structure'));
  await page
    .locator('.entry-row', { hasText: 'Library ' + RUN })
    .getByRole('button', { name: 'Library ' + RUN, exact: true })
    .click();
  await expect(page.getByLabel(adminText('admin.pages.group.mode'))).toHaveValue('overview');
  await page.getByLabel(adminText('admin.pages.group.mode')).selectOption('redirect_first_child');
  await expect(page.getByLabel(adminText('admin.pages.group.depth'))).toHaveCount(0);
  await gotoHydrated(page, `${SITE_ORIGIN}/${FIRST_LOCALE}/forward-${RUN}`);
  await expect(page).toHaveURL(new RegExp(`/${FIRST_LOCALE}/forward-${RUN}/target-${RUN}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Target ' + RUN);
  const plain = await page.request.get(`${SITE_ORIGIN}/${FIRST_LOCALE}/forward-${RUN}`, {
    maxRedirects: 0,
  });
  expect([301, 302, 303, 307, 308]).toContain(plain.status());
  await gotoHydrated(page, `${SITE_ORIGIN}/${FIRST_LOCALE}/library-${RUN}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Library ' + RUN);
  await expect(page.locator('bx-page-card')).toHaveCount(2);
  await expect(page.locator('bx-page-card').first()).toContainText('Alpha ' + RUN);
  await expect(page.locator('bx-page-card').first()).toContainText('Teaser of Alpha ' + RUN);
});

test('Content: server-side search over the text, click-to-filter chips and a reset', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = createAdmin('pages-search');
  const client = await apiSession(account);
  await publishedPage(client, 'Needle page ' + RUN, null, 'contains the zebrafish ' + RUN);
  await publishedPage(client, 'Plain page ' + RUN, null, 'nothing special');
  await signIn(page, account);
  await open(page);
  await page
    .getByLabel(adminText('admin.pages.area.searchLabel'), { exact: true })
    .fill('zebrafish ' + RUN);
  await page
    .getByRole('button', { name: adminText('admin.blog.searchSubmit'), exact: true })
    .click();
  const rows = page.locator('bx-table tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Needle page ' + RUN);
  await expect(
    page.getByRole('group', { name: adminText('admin.pages.area.active') }),
  ).toBeVisible();
  await page.getByRole('button', { name: adminText('admin.pages.area.reset') }).click();
  await expect(
    page.getByLabel(adminText('admin.pages.area.searchLabel'), { exact: true }),
  ).toHaveValue('');
  const statusCell = rows
    .filter({ hasText: 'Plain page ' + RUN })
    .getByRole('cell')
    .filter({ has: page.getByText(adminText('admin.blog.published'), { exact: true }) });
  await expect(statusCell.locator('bx-badge')).toHaveText(adminText('admin.blog.published'));
  await expect(
    statusCell.getByRole('button', {
      name: adminText('admin.pages.area.publication.unpublishLabel', {
        title: `Plain page ${RUN}`,
      }),
      exact: true,
    }),
  ).toBeVisible();
  await page.getByLabel(adminText('admin.blog.status'), { exact: true }).selectOption('published');
  await expect(page).toHaveURL(/status=published/);
  await page
    .getByRole('button', {
      name: adminText('chip.remove', {
        label: adminText('admin.list.chip', {
          name: adminText('admin.blog.status'),
          value: adminText('admin.blog.published'),
        }),
      }),
    })
    .click();
  await expect(page).not.toHaveURL(/status=/);
  const title = adminText('admin.pages.area.column.title');
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.locator('th[aria-sort="ascending"]')).toContainText(title);
  await expect(page).toHaveURL(/sort=title/);
});

test('publishing content that is not placed shows the neutral hint until it is placed', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = createAdmin('pages-unplaced');
  await signIn(page, account);
  await open(page);
  await createContent(page, 'page');
  await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill('Loose page ' + RUN);
  await addTextBlock(page, 'Not placed yet.');
  await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await expect(
    page.getByRole('button', { name: adminText('admin.pages.area.place') }),
  ).toBeVisible();
  await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
  await page
    .locator('bx-publish-dialog dialog[open]')
    .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
    .click();
  await expect(page.getByText(adminText('admin.pages.editor.publishedNotice'))).toBeVisible();
  await expect(page.getByText(adminText('admin.pages.area.unplacedHint'))).toBeVisible();
  await page.getByRole('button', { name: adminText('admin.pages.area.place') }).click();
  await page
    .getByRole('dialog', { name: adminText('admin.pages.area.placeTitle') })
    .getByRole('button', { name: adminText('admin.pages.area.placeConfirm'), exact: true })
    .click();
  await expect(page.getByText(adminText('admin.pages.area.placed'))).toBeVisible();
  const hint = adminText('admin.pages.area.unplacedHint').split(':')[0];
  if (!hint) throw new Error('Missing unplaced hint');
  await expect(page.getByText(hint)).toHaveCount(0);
});

test('removing the last placement of content that sits in a listing asks before the saved selection is lost', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = createAdmin('pages-structure-membership');
  const client = await apiSession(account);
  // Posts have no placement panel since pages and posts became one model by type: a Page is placed.
  const title = 'Listed page ' + RUN;
  const created = await client.post(API + '/api/admin/blog/posts', {
    headers,
    data: {
      kind: 'page',
      status: 'draft',
      publishedAt: null,
      teaserMediaId: null,
      translations: [
        {
          locale: FIRST_LOCALE,
          title,
          slug: 'listed-' + RUN,
          excerpt: '',
          bodyMarkdown: 'A listed page.',
          seoTitle: null,
          metaDescription: null,
          noindex: false,
          nofollow: false,
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const contentId = ((await created.json()) as { id: string }).id;
  await signIn(page, account);
  const placed = await placeBlogContent(page, contentId, 'listed-' + RUN, title);
  await open(page);
  await page.getByLabel(adminText('admin.pages.area.type'), { exact: true }).selectOption('page');
  await page.getByRole('link', { name: title, exact: true }).first().click();
  const remove = page.getByRole('button', {
    name: labelPattern(adminText('admin.pages.area.removePlacement')),
  });
  await expect(remove).toBeVisible();
  await remove.click();
  await page
    .getByRole('dialog', { name: adminText('admin.pages.area.removeTitle') })
    .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
    .click();
  const warning = page.getByRole('dialog', { name: adminText('admin.pages.confirmMembership') });
  await expect(warning).toBeVisible();
  await warning
    .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
    .click();
  const memberOf = async (): Promise<boolean> =>
    ((await state(client)).pages ?? []).some(row => row.members.includes(placed.page.id));
  expect(await memberOf()).toBe(true);
  // declining keeps the placement and the removal dialog, which is confirmed again
  const removal = page.getByRole('dialog', { name: adminText('admin.pages.area.removeTitle') });
  await removal.getByRole('button', { name: adminText('admin.blog.confirm'), exact: true }).click();
  await page
    .getByRole('dialog', { name: adminText('admin.pages.confirmMembership') })
    .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
    .click();
  await expect(page.getByText(adminText('admin.pages.area.removed'))).toBeVisible();
  expect(await memberOf()).toBe(false);
});

test('choose a library document in Structure and follow its public menu address', async ({
  page,
}) => {
  const client = cleanupClient;
  if (!client) throw new Error('Missing Structure client.');
  const name = 'Catalogue ' + RUN;
  await signIn(page, createAdmin('structure-document'));
  const origin = new URL(REAL_ADMIN).origin;
  const media = origin + '/api/admin/media';
  const uploaded = await page.request.post(media, {
    headers: { Origin: origin, 'X-Requested-With': 'XMLHttpRequest' },
    multipart: {
      file: {
        name: name + '.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from(
          `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${RUN}\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`,
        ),
      },
    },
  });
  expect(uploaded.status()).toBe(202);
  const { id, version } = (await uploaded.json()) as { id: string; version: number };
  try {
    const released = await page.request.post(media + '/' + id + '/release', {
      headers: { Origin: origin },
      data: { version, released: true, publicName: 'catalogue-' + RUN },
    });
    expect(released.status()).toBe(200);
    const { publicUrl } = (await released.json()) as { publicUrl: string };
    await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.structure'));
    const action = (key: string) => page.getByRole('button', { name: adminText(key), exact: true });
    const field = (key: string) => page.getByLabel(adminText(key), { exact: true });
    await action('admin.navigation.add').click();
    await field('admin.pages.type').selectOption('link');
    await field('admin.navigation.type').selectOption('link');
    await field('admin.navigation.label').fill(name);
    await action('media.chooseDocument').press('Enter');
    await page
      .locator(`bx-media-picker [data-media-id="${id}"]`)
      .getByRole('button', { name: adminText('media.selectDocument'), exact: true })
      .click();
    // The field names the document; the stored address holds its id, so the entry follows a new name.
    await expect(field('admin.navigation.url')).toHaveValue(name);
    await expect(page.locator('.document-link')).toContainText(name);
    await action('admin.blog.save').click();
    await expect(page.getByText(adminText('admin.pages.saved'), { exact: true })).toBeVisible();
    expect((await state(client)).items.map(entry => entry.target)).toContainEqual({
      type: 'link',
      value: 'media:' + id,
    });
    await gotoHydrated(page, `/${FIRST_LOCALE}`);
    const link = page.locator('header a').filter({ hasText: name }).first();
    await expect(link).toHaveAttribute('href', publicUrl);
    const download = await page.request.get(new URL(publicUrl, SITE_ORIGIN).href);
    expect(download.status()).toBe(200);
    expect(download.headers()['content-type']).toContain('application/pdf');
  } finally {
    // The menu entry goes first: a document in use stays in the library.
    const current = await state(client);
    for (const entry of current.items.filter(item => item.target.value === 'media:' + id)) {
      const removed = await client.delete(API + '/api/admin/pages/' + entry.id, {
        headers,
        params: {
          revision: String(current.revision),
          routesRevision: current.routesRevision ?? '',
          confirm: 'true',
          confirmPaths: 'true',
        },
      });
      expect(removed.status(), await removed.text()).toBe(204);
    }
    await removeMedia(page, id);
  }
});
