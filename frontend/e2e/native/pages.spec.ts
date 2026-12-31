import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type APIRequestContext, expect } from '@playwright/test';

import { type ManagedPublicPage } from '../../libs/core/contexts/content/api/managed-pages';
import {
  type AdminNavigation,
  type ManagedPage,
  type PublicNavigation,
} from '../../libs/core/contexts/content/api/navigation';
import { type MediaAsset, type MediaUsages } from '../../libs/core/contexts/media/api/admin/media';
import { LANGUAGE_NAMES } from '../../libs/core/i18n/src/locales';
import { adminText, labelPattern, messagePattern } from '../helpers/admin-text';
import { gotoHydrated, unwatched as test } from '../helpers/browser';
import { headerLink } from '../helpers/header-link';
import {
  createContent,
  headerListing,
  type OwnedContentPlacement,
  openLanguageTab,
  placeBlogContent,
  postListing,
  publishedPage,
  removeContentPlacements,
} from '../helpers/managed-pages';
import { skipInProject } from '../helpers/modules';
import { ROOT, resetLimits } from '../helpers/native';
import { navigationCleanup } from '../helpers/navigation-cleanup';
import { qaAccount } from '../helpers/qa-account';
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

interface PagesState extends AdminNavigation {
  readonly pages: readonly ManagedPage[];
  readonly selectedId: string;
}
test.beforeEach(() => resetLimits());
let cleanup: (() => Promise<void>) | undefined;
let cleanupClient: APIRequestContext | undefined;
test.beforeAll(async () => {
  resetLimits();
  cleanupClient = await apiSession(createAdmin('pages-cleanup'));
  cleanup = await navigationCleanup(cleanupClient, API, SITE_ORIGIN);
});
test.afterAll(async () => {
  try {
    await cleanup?.();
  } finally {
    await cleanupClient?.dispose();
  }
});

test('a ready protected teaser is visible immediately and after saving and reopening its Page', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const account =
    process.env['PAGES_QA_ACCOUNT'] === '1' ? qaAccount() : createAdmin('pages-teaser');
  await signIn(page, account);
  const client = await apiSession(account);
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  const filename = 'Private-Page-teaser-' + RUN + '.png';
  const upload = await client.post(API + '/api/admin/media', {
    headers: { Origin: SITE_ORIGIN, 'X-Requested-With': 'XMLHttpRequest' },
    multipart: {
      file: {
        name: filename,
        mimeType: 'image/png',
        buffer: readFileSync(join(ROOT, 'frontend/e2e/fixtures/lake.png')),
      },
    },
  });
  expect(upload.status()).toBe(202);
  const id = ((await upload.json()) as MediaAsset).id;
  let entryId: string | undefined, contentId: string | undefined;
  const state = async (): Promise<PagesState> =>
    (await client.get(API + '/api/admin/pages')).json() as Promise<PagesState>;
  try {
    await expect
      .poll(
        async () =>
          ((await (await client.get(API + '/api/admin/media/' + id)).json()) as MediaAsset).status,
      )
      .toBe('ready');
    await page.goto(new URL('content/structure', REAL_ADMIN).href);
    const workspace = page.locator('bx-admin-navigation');
    await page
      .locator('.page-header')
      .getByRole('button', { name: adminText('admin.navigation.add'), exact: true })
      .click();
    const name = 'Private preview ' + RUN;
    await openLanguageTab(workspace);
    await workspace.getByLabel(adminText('admin.navigation.label'), { exact: true }).fill(name);
    await workspace
      .getByRole('button', { name: adminText('admin.blog.save'), exact: true })
      .click();
    await expect(workspace.getByRole('status').first()).toHaveText(adminText('admin.pages.saved'));
    const saved = (await state()).pages.find(row => row.labels[FIRST_LOCALE] === name);
    expect(saved?.contentId).not.toBeNull();
    if (!saved?.contentId) throw new Error('Saved Page content is missing.');
    entryId = saved.ownerId;
    contentId = saved.contentId;
    // the text and the teaser image belong to Content
    await workspace
      .getByRole('link', { name: adminText('admin.pages.editContent'), exact: true })
      .click();
    const content = page.locator('bx-admin-blog-editor');
    await openLanguageTab(content);
    await content
      .getByLabel(adminText('admin.blog.title'), { exact: true })
      .fill('A protected selected teaser');
    await content
      .getByLabel(adminText('admin.blog.body'), { exact: true })
      .fill('## Private draft\n\nThe preview does not release this image.');
    const teaser = content.locator('section.teaser');
    await teaser
      .getByRole('button', { name: adminText('admin.blog.chooseImage'), exact: true })
      .click();
    const picker = page
      .locator('bx-media-picker')
      .getByRole('dialog', { name: adminText('media.choose'), exact: true });
    await picker
      .getByRole('searchbox', { name: adminText('media.search'), exact: true })
      .fill(filename);
    await picker.getByLabel(adminText('media.searchScope'), { exact: true }).selectOption('all');
    await picker
      .locator(`li[data-media-id="${id}"]`)
      .getByRole('button', { name: adminText('media.select'), exact: true })
      .click();
    await expect(teaser.locator('.teaser-preview')).toBeVisible();
    await content.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(content.locator('.editor-toolbar').getByRole('status')).toHaveText(
      adminText('admin.pages.editor.saved'),
    );
    await page.reload();
    const image = teaser.locator('.teaser-preview');
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await expect(image).toHaveAttribute('src', new RegExp('/api/admin/media/' + id + '/preview/'));
    const asset = (await (await client.get(API + '/api/admin/media/' + id)).json()) as MediaAsset;
    expect(asset.releaseState).toBe('protected');
    expect(asset.publicUrl).toBeNull();
    const guest = await browser.newContext();
    expect(
      (
        await guest.request.get(new URL((await image.getAttribute('src')) ?? '', REAL_ADMIN).href)
      ).status(),
    ).toBe(401);
    await guest.close();
    const evidence = process.env['PAGES_EVIDENCE_DIR'];
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      await image.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(evidence, 'pages-private-teaser-1440-light.png') });
    }
  } finally {
    if (entryId) {
      const current = await state();
      expect(
        (
          await client.delete(API + '/api/admin/pages/' + entryId, {
            headers,
            params: {
              revision: String(current.revision),
              routesRevision: current.routesRevision ?? '',
              confirm: 'true',
              confirmPaths: 'true',
              confirmMembershipRemoval: 'true',
            },
          })
        ).status(),
      ).toBe(204);
    }
    if (contentId) expect(await deleteContent(client, headers, contentId)).toBe(204);
    let asset = (await (await client.get(API + '/api/admin/media/' + id)).json()) as MediaAsset;
    const usages = (await (
      await client.get(API + '/api/admin/media/' + id + '/usages')
    ).json()) as MediaUsages;
    if (!asset.trashed) {
      const trashed = await client.post(API + '/api/admin/media/' + id + '/trash', {
        headers,
        data: { version: asset.version, confirm: true, usageRevision: usages.revision },
      });
      expect(trashed.status(), await trashed.text()).toBe(200);
      asset = (await (await client.get(API + '/api/admin/media/' + id)).json()) as MediaAsset;
    }
    expect(
      (
        await client.delete(API + '/api/admin/media/' + id, {
          headers,
          params: {
            version: String(asset.version),
            confirm: 'true',
            usageRevision: usages.revision,
          },
        })
      ).status(),
    ).toBe(204);
    await client.dispose();
  }
});

test('concurrent Header and Footer route writes reject stale catalog state without a partial placement', async () => {
  const account = process.env['PAGES_QA_ACCOUNT'] === '1' ? qaAccount() : createAdmin('pages-race');
  const client = await apiSession(account);
  const roots = ['nav:main', 'nav:footer'];
  const headers = {
    Origin: process.env['E2E_BASE_URL'] ?? 'http://localhost:10252',
    'Content-Type': 'application/json',
  };
  const state = async (root: string): Promise<PagesState> => {
    const reply = await client.get(API + '/api/admin/pages', { params: { root } });
    expect(reply.status()).toBe(200);
    return reply.json() as Promise<PagesState>;
  };
  const before = await Promise.all(roots.map(state));
  const previous = (index: number): PagesState => {
    const value = before[index];
    if (!value) throw new Error('The selected root snapshot is missing.');
    return value;
  };
  const rootAt = (index: number): string => {
    const value = roots[index];
    if (!value) throw new Error('The selected root is missing.');
    return value;
  };
  const body = (current: PagesState): object => ({
    revision: current.revision,
    routesRevision: current.routesRevision ?? '',
    kind: 'listing',
    labels: { [FIRST_LOCALE]: 'Concurrent route ' + RUN },
    parentId: null,
    visible: true,
    newTab: false,
    page: {
      slugs: { [FIRST_LOCALE]: { slug: 'concurrent-' + RUN, automatic: false } },
      members: [],
      listing: 'news',
      published: false,
      contentMode: 'new',
    },
  });
  const replies = await Promise.all(
    roots.map((root, index) =>
      client.post(API + '/api/admin/pages', {
        params: { root },
        headers,
        data: body(previous(index)),
      }),
    ),
  );
  expect(replies.map(reply => reply.status()).sort()).toEqual([200, 409]);
  const winner = replies.findIndex(reply => reply.status() === 200);
  const loser = 1 - winner;
  const winningReply = replies[winner];
  if (!winningReply) throw new Error('The successful concurrent response is missing.');
  const saved = (await winningReply.json()) as PagesState;
  try {
    const unchanged = await state(rootAt(loser));
    expect(unchanged.items).toEqual(previous(loser).items);
    expect(unchanged.revision).toBe(previous(loser).revision);
    const retry = await client.post(API + '/api/admin/pages', {
      params: { root: rootAt(loser) },
      headers,
      data: body(unchanged),
    });
    expect(retry.status()).toBe(422);
    expect((await state(rootAt(loser))).items).toEqual(previous(loser).items);
  } finally {
    const current = await state(rootAt(winner));
    const removed = await client.delete(API + '/api/admin/pages/' + saved.selectedId, {
      headers,
      params: {
        root: rootAt(winner),
        revision: String(current.revision),
        routesRevision: current.routesRevision ?? '',
        confirm: 'true',
        confirmPaths: 'true',
        confirmMembershipRemoval: 'true',
      },
    });
    expect(removed.status()).toBe(204);
    await client.dispose();
  }
});

test('Pages saves a Group and real content in one workspace and publishes the nested public address', {
  tag: '@smoke',
}, async ({ page }) => {
  // Measured 13 s before and more than 30 s after the two-core limit of the job containers (2026-11-25, 1734); the budget matches the sibling journeys.
  test.setTimeout(90_000);
  const account = process.env['PAGES_QA_ACCOUNT'] === '1' ? qaAccount() : createAdmin('pages');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const evidence = process.env['PAGES_EVIDENCE_DIR'];
  const groupName = evidence ? 'Studio' : 'Editorial ' + RUN;
  const pageName = evidence ? 'Welcome' : 'Welcome ' + RUN;
  const slug = evidence ? 'welcome' : 'welcome-' + RUN;
  await signIn(page, account);
  await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.structure'));
  const workspace = page.locator('bx-admin-navigation');
  await page
    .locator('.page-header')
    .getByRole('button', { name: adminText('admin.navigation.add'), exact: true })
    .click();
  const form = workspace.locator('.entry-form');
  await form.getByLabel(adminText('admin.pages.type'), { exact: true }).selectOption('group');
  await openLanguageTab(form);
  await form.getByLabel(adminText('admin.navigation.label'), { exact: true }).fill(groupName);
  await workspace.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await expect(workspace.locator('.entry-row').filter({ hasText: groupName })).toBeVisible();
  await workspace
    .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
    .click();
  await page
    .locator('.page-header')
    .getByRole('button', { name: adminText('admin.navigation.add'), exact: true })
    .click();
  await openLanguageTab(form);
  await form.getByLabel(adminText('admin.navigation.label'), { exact: true }).fill(pageName);
  await expect(form.getByLabel(adminText('admin.blog.slug'), { exact: true })).toHaveValue(slug);
  const group = await form
    .getByLabel(adminText('admin.pages.area.parent'), { exact: true })
    .getByRole('option', { name: groupName, exact: true })
    .getAttribute('value');
  await form
    .getByLabel(adminText('admin.pages.area.parent'), { exact: true })
    .selectOption(group ?? '');
  await workspace.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await expect(workspace.getByRole('status').first()).toHaveText(adminText('admin.pages.saved'));
  // the text is written and published in Content, reached from the inspector
  await workspace
    .getByRole('link', { name: adminText('admin.pages.editContent'), exact: true })
    .click();
  const content = page.locator('bx-admin-blog-editor');
  await openLanguageTab(content);
  await content
    .getByLabel(adminText('admin.blog.title'), { exact: true })
    .fill('Welcome to our site');
  await content
    .getByLabel(adminText('admin.pages.editor.excerpt'), { exact: true })
    .fill('A real introduction');
  await content
    .locator('bx-blog-body-editor textarea')
    .fill('## A real page\n\nThis content was saved through the unified Pages editor.');
  await content.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
  await content
    .locator(`bx-language-strip li[lang="${FIRST_LOCALE}"]`)
    .getByRole('button', { name: labelPattern(adminText('admin.blog.publish')) })
    .click();
  await expect(
    content
      .getByRole('region', { name: adminText('admin.blog.publication'), exact: true })
      .locator('bx-badge'),
  ).toHaveText(adminText('admin.blog.published'));
  if (evidence) {
    mkdirSync(evidence, { recursive: true });
    for (const width of [390, 1024, 1440]) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
        await page.reload();
        await openLanguageTab(content);
        await expect(
          content.getByLabel(adminText('admin.blog.title'), { exact: true }),
        ).toHaveValue('Welcome to our site');
        const markdown = await content.locator('bx-blog-body-editor textarea').boundingBox();
        if (!markdown) throw new Error('The real content editor must be mounted before capture.');
        expect(markdown.width, 'Content remains comfortably writable').toBeGreaterThanOrEqual(
          Math.min(450, width - 160),
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width + 1,
        );
        await page.evaluate(async () => {
          await document.fonts.ready;
          scrollTo(0, 0);
        });
        await page.screenshot({ path: join(evidence, `pages-editor-${width}-${scheme}.png`) });
      }
    }
  }
  const api = await apiSession(account);
  const saved = await api.get(API + '/api/admin/pages');
  expect(saved.status()).toBe(200);
  const data = (await saved.json()) as PagesState;
  const created = data.pages.filter(entry => entry.labels[FIRST_LOCALE] === pageName);
  expect(created).toHaveLength(1);
  // Groups use their name in the address by default (#844/27357), so the page is nested below it.
  const address = groupName.toLowerCase().replace(/ /g, '-') + '/' + slug;
  expect(created[0]?.paths?.[FIRST_LOCALE]).toBe(address);
  const editorUrl = page.url();
  const publicUrl = new URL(`/${FIRST_LOCALE}/` + address, SITE_ORIGIN).href;
  const response = await gotoHydrated(page, publicUrl);
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Welcome to our site', exact: true }),
  ).toBeVisible();
  await expect(page.locator('bx-rich-text')).toContainText(
    'This content was saved through the unified Pages editor.',
  );
  await page.goto(editorUrl);
  await openLanguageTab(content);
  const updated = 'The published page updates immediately after saving and publishing.';
  await content.locator('bx-blog-body-editor textarea').fill('## Updated page\n\n' + updated);
  await content
    .getByRole('button', { name: adminText('admin.contentPublish.saveAndPublish'), exact: true })
    .click();
  await expect(page.locator('bx-toast-region')).toContainText(
    adminText('admin.contentPublish.published', { languages: LANGUAGE_NAMES[FIRST_LOCALE] }),
  );
  await expect(content.locator('.website-status bx-badge')).toHaveText(
    adminText('admin.contentPublish.upToDate'),
  );
  await gotoHydrated(page, publicUrl);
  await expect(page.locator('bx-rich-text')).toContainText(updated);

  await page.goto(editorUrl);
  await openLanguageTab(content);
  const draft = 'This private draft becomes public only through the explicit publish button.';
  await content.locator('bx-blog-body-editor textarea').fill('## Draft page\n\n' + draft);
  await content
    .getByRole('button', { name: adminText('admin.contentPublish.saveAsDraft'), exact: true })
    .click();
  await expect(page.locator('bx-toast-region')).toContainText(
    adminText('admin.contentPublish.draftSaved'),
  );
  await expect(content.locator('.website-status bx-badge')).toHaveText(
    adminText('admin.languageStrip.unpublishedChanges'),
  );
  await expect(content.locator('.pending-languages')).toHaveText(LANGUAGE_NAMES[FIRST_LOCALE]);
  await expect(
    content.locator(`bx-language-strip li[lang="${FIRST_LOCALE}"] bx-badge[tone="warning"]`),
  ).toHaveText(adminText('admin.languageStrip.unpublishedChanges'));
  await gotoHydrated(page, publicUrl);
  await expect(page.locator('bx-rich-text')).toContainText(updated);
  await expect(page.locator('bx-rich-text')).not.toContainText(draft);
  await page.goto(editorUrl);
  await content
    .getByRole('button', { name: adminText('admin.contentPublish.saveAndPublish'), exact: true })
    .click();
  await expect(content.locator('.website-status bx-badge')).toHaveText(
    adminText('admin.contentPublish.upToDate'),
  );
  await gotoHydrated(page, publicUrl);
  await expect(page.locator('bx-rich-text')).toContainText(draft);
  if (evidence) {
    for (const width of [390, 1440]) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: SITE_ORIGIN }]);
        expect((await gotoHydrated(page, publicUrl))?.status()).toBe(200);
        await expect(page.locator('main h1')).toHaveText('Welcome to our site');
        await expect(page.locator('bx-rich-text')).toContainText(draft);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width + 1,
        );
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        await page.screenshot({
          path: join(evidence, `pages-public-${width}-${scheme}.png`),
          fullPage: true,
        });
      }
    }
  }
  await api.dispose();
});

test('Footer references, shared content, independent copies and confirmed URL changes remain coherent', async ({
  page,
}) => {
  test.skip(
    FIRST_LOCALE !== 'en' || !ENABLED_LOCALES.includes('de'),
    'Compares a German listing with English aliases and copies.',
  );
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const account =
    process.env['PAGES_QA_ACCOUNT'] === '1' ? qaAccount() : createAdmin('pages-reuse');
  await signIn(page, account);
  const client = await apiSession(account);
  const headers = {
    Origin: process.env['E2E_BASE_URL'] ?? 'http://localhost:10252',
    'Content-Type': 'application/json',
  };
  const state = async (root = 'nav:main'): Promise<PagesState> => {
    const r = await client.get(API + '/api/admin/pages', { params: { root } });
    expect(r.status()).toBe(200);
    return r.json() as Promise<PagesState>;
  };
  const create = async (
    kind: string,
    labels: Record<string, string>,
    parentId: string | null,
    extra: Record<string, unknown> = {},
  ): Promise<PagesState> => {
    const current = await state();
    const r = await client.post(API + '/api/admin/pages', {
      headers,
      data: {
        revision: current.revision,
        routesRevision: current.routesRevision ?? '',
        kind,
        labels,
        parentId,
        visible: true,
        newTab: false,
        page: {
          slugs: Object.fromEntries(
            Object.keys(labels).map(locale => [locale, { slug: '', automatic: true }]),
          ),
          members: [],
          listing: 'news',
          published: kind === 'listing',
          contentMode: 'new',
        },
        ...extra,
      },
    });
    expect(r.status(), await r.text()).toBe(200);
    return r.json() as Promise<PagesState>;
  };
  const evidence = process.env['PAGES_EVIDENCE_DIR'];
  const capture = async (name: string): Promise<void> => {
    if (!evidence) return;
    mkdirSync(evidence, { recursive: true });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({ path: join(evidence, name) });
  };
  const owned: { id: string; root: string }[] = [];
  const contentIds = new Set<string>();
  try {
    // The listing for posts as the site has it, before this journey adds a visible News of its own.
    const blog = await headerListing({ request: client }, API);
    if (!blog) {
      skipInProject(test.info(), 'Compares two listings in the header; there is none for posts.');
      return;
    }
    const germanBlog = '/de/' + blog.paths.de;
    const group = await create(
      'group',
      {
        en: evidence ? 'Newsdesk' : 'Newsdesk ' + RUN,
        de: evidence ? 'Nachrichten' : 'Nachrichten ' + RUN,
      },
      null,
    );
    owned.push({ id: group.selectedId, root: 'nav:main' });
    const news = await create(
      'listing',
      { en: evidence ? 'News' : 'News ' + RUN, de: evidence ? 'News' : 'Meldungen ' + RUN },
      group.selectedId,
    );
    owned.push({ id: news.selectedId, root: 'nav:main' });
    const translations = ['en', 'de'].map(locale => ({
      locale,
      title: locale === 'en' ? 'Top news' : 'Top Meldung',
      slug: 'content-' + RUN,
      excerpt: 'An actual reusable page content.',
      bodyMarkdown:
        '## Reusable content\n\nShared intentionally across independent Page addresses.',
      seoTitle: null,
      metaDescription: null,
      noindex: false,
      nofollow: false,
    }));
    const source = await create(
      'page',
      {
        en: evidence ? 'Top news' : 'Top news ' + RUN,
        de: evidence ? 'Top News' : 'Top Meldung ' + RUN,
      },
      news.selectedId,
      {
        content: {
          status: 'draft',
          publishedAt: null,
          teaserMediaId: null,
          categoryIds: [],
          tagIds: [],
          translations,
        },
      },
    );
    owned.push({ id: source.selectedId, root: 'nav:main' });
    const sourcePage = source.pages.find(
      (row: { ownerId: string }) => row.ownerId === source.selectedId,
    );
    if (!sourcePage?.contentId) throw new Error('Missing source Page content');
    contentIds.add(sourcePage.contentId);
    expect(
      (
        await client.post(API + '/api/admin/blog/posts/' + sourcePage.contentId + '/publish', {
          data: {},
        })
      ).status(),
    ).toBe(200);
    const current = await state();
    const listing = current.pages.find(row => row.ownerId === news.selectedId);
    if (!listing) throw new Error('Missing real News listing');
    await page.goto(new URL('content/structure', REAL_ADMIN).href);
    const listingEditor = page.locator('bx-admin-navigation');
    await listingEditor
      .locator('.entry-row')
      .getByRole('button', { name: listing.labels.en ?? 'News', exact: true })
      .click();
    await expect(listingEditor.getByLabel('Section', { exact: true })).toHaveValue('news');
    await listingEditor
      .locator('.listing-members')
      .getByRole('checkbox', { name: sourcePage.labels.en ?? 'Top news', exact: true })
      .check();
    await expect(
      listingEditor.getByRole('checkbox', { name: 'Publish this listing', exact: true }),
    ).toBeChecked();
    const membershipSaved = page.waitForResponse(
      reply =>
        reply.request().method() === 'PUT' &&
        new URL(reply.url()).pathname === '/api/admin/pages/' + listing.ownerId,
    );
    await listingEditor.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await membershipSaved).status()).toBe(200);
    await expect(listingEditor.getByRole('status').first()).toHaveText('Pages saved.');
    await expect(
      listingEditor.getByText(
        'Publication applies to the whole listing in every available language version.',
        { exact: true },
      ),
    ).toBeVisible();
    expect((await state()).pages.find(row => row.id === listing.id)?.members).toEqual([
      sourcePage.id,
    ]);
    await capture('pages-listing-editor-1440-light.png');
    if (evidence) expect(sourcePage.paths.de).toBe('news/top-news');
    const germanNews = '/de/' + listing.paths.de;
    const article = await page.goto('/de/' + sourcePage.paths.de);
    expect(article?.status()).toBe(200);
    await expect(page.locator('main h1')).toHaveText('Top Meldung');
    const header = page.getByRole('banner');
    await expect(header).toBeVisible();
    // The starter's chevron and duplicate navigation layout are optional in a replacement.
    if (await page.locator('bx-public-shell > bx-public-header').count()) {
      await expect(await headerLink(page, germanBlog)).not.toHaveAttribute('aria-current', 'page');
      await page.goto('/de');
      // the Group has an address, so its chevron is named by the action, not by the link beside it (issue 1101)
      await header
        .locator('bx-navigation.wide ul.items > li')
        .filter({
          has: page.getByRole('link', {
            name: evidence ? 'Nachrichten' : 'Nachrichten ' + RUN,
            exact: true,
          }),
        })
        .first()
        // nested linked Groups carry the same name, the first button is the row's own chevron
        .getByRole('button', { name: 'Untermenü öffnen', exact: true })
        .first()
        .click();
      await expect(
        header.getByRole('link', { name: listing.labels.de ?? 'News', exact: true }),
      ).toHaveAttribute('href', germanNews);
      await header.getByRole('link', { name: listing.labels.de ?? 'News', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(germanNews + '$'));
      await expect(page.locator('main h1')).toHaveText(listing.labels.de ?? 'News');
    } else {
      await gotoHydrated(page, germanNews);
    }
    await page.locator('main').getByRole('link', { name: 'Top Meldung', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('/de/' + sourcePage.paths.de + '$'));
    await expect(page.locator('bx-rich-text')).toContainText(
      'Shared intentionally across independent Page addresses.',
    );
    const unrelatedBlog = await client.get(API + '/api/pages' + germanBlog);
    expect(unrelatedBlog.status()).toBe(200);
    const publicBlog = (await unrelatedBlog.json()) as ManagedPublicPage;
    expect(publicBlog.items.some(row => 'pageId' in row && row.pageId === sourcePage.id)).toBe(
      false,
    );
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      await page.screenshot({ path: join(evidence, 'pages-news-public-1440-light.png') });
    }
    const blogPage = await page.goto(germanBlog);
    expect(blogPage?.status()).toBe(200);
    await expect(page.locator('main h1')).toHaveText(blog.labels.de ?? 'Blog');
    await expect(
      page.locator('main').getByRole('link', { name: 'Top Meldung', exact: true }),
    ).toHaveCount(0);
    await page.goto(
      new URL('content/structure', process.env['E2E_ADMIN_URL'] ?? 'http://localhost:10244/admin/')
        .href,
    );
    const sourceHref = '/en/' + sourcePage.paths.en;
    expect((await page.request.get(sourceHref)).status()).toBe(200);
    await navigateIn(page, 'Content', 'Structure');
    const editor = page.locator('bx-admin-navigation'),
      form = editor.locator('.entry-form');
    const saveNew = async (method = 'POST'): Promise<void> => {
      const pending = page.waitForResponse(
        reply =>
          reply.request().method() === method &&
          (method === 'POST'
            ? new URL(reply.url()).pathname === '/api/admin/pages'
            : /^\/api\/admin\/pages\/[0-9a-f-]+$/.test(new URL(reply.url()).pathname)),
      );
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      const reply = await pending;
      expect(reply.status(), await reply.text()).toBe(200);
    };
    await editor.getByLabel('Root', { exact: true }).selectOption('nav:footer');
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Add entry', exact: true })
      .click();
    await form.getByLabel('Page type', { exact: true }).selectOption('link');
    await form.getByLabel('Label', { exact: true }).fill('Footer reference ' + RUN);
    await form.getByLabel('Target type', { exact: true }).selectOption('managed');
    await form.getByLabel('Destination', { exact: true }).selectOption(sourcePage.id);
    await expect(form.getByLabel('Slug', { exact: true })).toHaveCount(0);
    await saveNew();
    let footer = await state('nav:footer');
    const alias = footer.items.find(row => row.labels.en === 'Footer reference ' + RUN);
    if (!alias) throw new Error('Missing Footer reference');
    owned.push({ id: alias.id, root: 'nav:footer' });
    expect(footer.pages).toHaveLength(source.pages.length);
    const publicMenu = await client.get(API + '/api/navigation');
    const menu = (await publicMenu.json()) as PublicNavigation;
    expect(menu.footer?.find(row => row.labels.en === 'Footer reference ' + RUN)?.paths?.en).toBe(
      sourceHref,
    );
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goto(sourceHref);
    const footerLink = page
      .getByRole('contentinfo')
      .getByRole('link', { name: 'Footer reference ' + RUN, exact: true });
    await expect(footerLink).toHaveAttribute('href', sourceHref);
    await footerLink.scrollIntoViewIfNeeded();
    await capture('pages-footer-public-1440-light.png');
    await footerLink.click();
    await expect(page.locator('main h1')).toHaveText('Top news');
    await page.goto(new URL('content/structure', REAL_ADMIN).href);
    await editor.getByLabel('Root', { exact: true }).selectOption('nav:footer');
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Add entry', exact: true })
      .click();
    await form.getByLabel('Label', { exact: true }).fill('Shared view ' + RUN);
    await form.getByLabel('Content source', { exact: true }).selectOption('shared');
    await form.getByLabel('Existing Page', { exact: true }).selectOption(sourcePage.id);
    await saveNew();
    footer = await state('nav:footer');
    const shared = footer.pages.find(row => row.labels.en === 'Shared view ' + RUN);
    if (!shared) throw new Error('Missing shared Page');
    owned.push({ id: shared.ownerId, root: 'nav:footer' });
    expect(shared.contentId).toBe(sourcePage.contentId);
    expect(shared.id).not.toBe(sourcePage.id);
    // the text of a Page is edited in Content: the inspector links to it
    await editor.getByRole('link', { name: 'Edit content', exact: true }).click();
    const content = page.locator('bx-admin-blog-editor');
    await expect(content.getByLabel('Title', { exact: true })).toHaveValue('Top news');
    await content.getByLabel('Title', { exact: true }).fill('An intentional shared correction');
    await expect(content.getByLabel('Slug', { exact: true })).toHaveValue('content-' + RUN);
    await content.getByRole('button', { name: 'Save and publish', exact: true }).click();
    await expect(content.locator('.editor-toolbar').getByRole('status')).toHaveText(
      'Content saved. Live content: saving immediately updates every Page using it.',
    );
    const sharedResult = await client.get(API + '/api/pages/en/' + sourcePage.paths.en);
    expect(((await sharedResult.json()) as ManagedPublicPage).content?.title).toBe(
      'An intentional shared correction',
    );
    const website = await page.context().newPage();
    try {
      for (const path of [sourcePage.paths.en, shared.paths.en]) {
        expect((await gotoHydrated(website, '/en/' + path))?.status()).toBe(200);
        await expect(website.locator('main h1')).toHaveText('An intentional shared correction');
      }
    } finally {
      await website.close();
    }
    await expect(content).toContainText('This content is shared by 2 Pages.');
    await page.goto(new URL('content/structure?root=nav:footer', REAL_ADMIN).href);
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Add entry', exact: true })
      .click();
    await form.getByLabel('Label', { exact: true }).fill('Independent copy ' + RUN);
    await form.getByLabel('Content source', { exact: true }).selectOption('copy');
    await form.getByLabel('Existing Page', { exact: true }).selectOption(sourcePage.id);
    await saveNew();
    footer = await state('nav:footer');
    const copy = footer.pages.find(row => row.labels.en === 'Independent copy ' + RUN);
    if (!copy?.contentId) throw new Error('Missing independent content');
    owned.push({ id: copy.ownerId, root: 'nav:footer' });
    contentIds.add(copy.contentId);
    expect(copy.contentId).not.toBe(sourcePage.contentId);
    expect((await page.request.get('/en/' + copy.paths.en)).status()).toBe(404);
    await editor.getByRole('link', { name: 'Edit content', exact: true }).click();
    await expect(
      content.getByRole('region', { name: 'Publication', exact: true }).locator('bx-badge'),
    ).toHaveText('Draft');
    await content.getByLabel('Title', { exact: true }).fill('Independent draft title');
    await content.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(content.locator('.editor-toolbar').getByRole('status')).toHaveText(
      'Content saved.',
    );
    expect(
      (
        (await (
          await client.get(API + '/api/pages/en/' + sourcePage.paths.en)
        ).json()) as ManagedPublicPage
      ).content?.title,
    ).toBe('An intentional shared correction');
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Publish', exact: true })
      .click();
    await content
      .locator('bx-publish-dialog dialog[open]')
      .getByRole('button', { name: 'Publish', exact: true })
      .click();
    await expect(
      content.getByRole('region', { name: 'Publication', exact: true }).locator('bx-badge'),
    ).toHaveText('Published');
    await page.goto(new URL('content/structure?root=nav:footer', REAL_ADMIN).href);
    await editor
      .locator('.entry-row')
      .getByRole('button', { name: 'Independent copy ' + RUN, exact: true })
      .click();
    // an unsaved change of the entry itself is protected when the root changes
    await editor.locator('summary').filter({ hasText: 'Name and URL' }).click();
    await form.getByLabel('Label', { exact: true }).fill('Keep this label during root switch');
    await editor.getByLabel('Root', { exact: true }).selectOption('nav:main');
    const leaving = editor.getByRole('dialog', { name: 'Discard unsaved changes?', exact: true });
    await expect(leaving).toBeVisible();
    await page.setViewportSize({ width: 390, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      391,
    );
    await capture('pages-dirty-root-390-light.png');
    await leaving.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(editor.getByLabel('Root', { exact: true })).toHaveValue('nav:footer');
    await expect(form.getByLabel('Label', { exact: true })).toHaveValue(
      'Keep this label during root switch',
    );
    await form.getByLabel('Label', { exact: true }).fill('Independent copy ' + RUN);
    await form.getByLabel('Slug', { exact: true }).fill('manual-copy-' + RUN);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    const confirmation = editor.getByRole('dialog', {
      name: 'Change published URLs?',
      exact: true,
    });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await page.request.get('/en/' + copy.paths.en)).status()).toBe(200);
    await expect(form.getByLabel('Slug', { exact: true })).toHaveValue('manual-copy-' + RUN);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(editor.getByRole('status').first()).toHaveText('Pages saved.');
    const renamed = await page.request.get('/en/' + copy.paths.en, { maxRedirects: 0 });
    expect(renamed.status()).toBe(301);
    expect(renamed.headers()['location']).toBe('/en/manual-copy-' + RUN);
    expect(renamed.headers()['cache-control']).toContain('no-store');
    expect((await page.request.get('/en/manual-copy-' + RUN)).status()).toBe(200);
    footer = await state('nav:footer');
    expect(
      footer.pages.find((row: { id: string }) => row.id === copy.id)?.slugs.en?.automatic,
    ).toBe(false);
    await page.reload();
    await editor
      .locator('.entry-row')
      .getByRole('button', {
        name: 'Independent copy ' + RUN,
        exact: true,
      })
      .click();
    await editor.locator('summary').filter({ hasText: 'Name and URL' }).click();
    await expect(form.getByLabel('Slug', { exact: true })).toHaveValue('manual-copy-' + RUN);
    await expect(form).toContainText('Custom URL; renaming keeps it');
    await form.getByRole('button', { name: 'Restore automatic URL', exact: true }).click();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(editor.getByRole('status').first()).toHaveText('Pages saved.');
    await page.reload();
    await expect(
      editor.locator('.entry-row').filter({ hasText: 'Independent copy ' + RUN }),
    ).toBeVisible();
    const copyRow = editor
      .locator('.entry-row')
      .filter({ has: page.getByRole('heading', { name: 'Independent copy ' + RUN, exact: true }) });
    await copyRow
      .getByRole('button', { name: messagePattern('admin.blog.taxonomy.actions', 'name') })
      .click();
    await copyRow.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await editor.locator('summary').filter({ hasText: 'Name and URL' }).click();
    await expect(form.getByLabel('Slug', { exact: true })).toHaveValue('independent-copy-' + RUN);
    await expect(form).toContainText('Automatic URL from name');
    await test.step(
      'Cancel removal, then confirm URL withdrawal while retaining content',
      async () => {
        await copyRow
          .getByRole('button', { name: messagePattern('admin.blog.taxonomy.actions', 'name') })
          .click();
        await expect(
          copyRow.getByRole('menuitem', { name: adminText('admin.blog.delete'), exact: true }),
        ).toBeEnabled();
        await copyRow
          .getByRole('menuitem', { name: adminText('admin.blog.delete'), exact: true })
          .click();
        const removal = editor.getByRole('dialog', { name: 'Remove entry?', exact: true });
        await expect(removal).toContainText(adminText('admin.pages.deleteHint'));
        await removal.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(copyRow).toBeVisible();
        await copyRow
          .getByRole('button', { name: messagePattern('admin.blog.taxonomy.actions', 'name') })
          .click();
        await copyRow
          .getByRole('menuitem', { name: adminText('admin.blog.delete'), exact: true })
          .click();
        await removal.getByRole('button', { name: 'Confirm', exact: true }).click();
        await expect(confirmation).toBeVisible();
        await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
        await expect(copyRow).toHaveCount(0);
        await expect(editor.locator('bx-admin-blog-editor')).toHaveCount(0);
        expect((await page.request.get('/en/independent-copy-' + RUN)).status()).toBe(404);
        expect((await client.get(API + '/api/admin/blog/posts/' + copy.contentId)).status()).toBe(
          200,
        );
        expect((await page.request.get(sourceHref)).status()).toBe(200);
      },
      { timeout: 20_000 },
    );
  } finally {
    for (const entry of owned.reverse()) {
      const current = await state(entry.root);
      if (!current.items.some((row: { id: string }) => row.id === entry.id)) continue;
      const removed = await client.delete(API + '/api/admin/pages/' + entry.id, {
        headers,
        params: {
          root: entry.root,
          revision: String(current.revision),
          routesRevision: current.routesRevision ?? '',
          confirm: 'true',
          confirmPaths: 'true',
          confirmMembershipRemoval: 'true',
        },
      });
      expect(removed.status()).toBe(204);
    }
    for (const id of contentIds) expect(await deleteContent(client, headers, id)).toBe(204);
    await client.dispose();
  }
});

test('saved listing conversion, placement deletion and root deletion require accurate confirmation', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const account =
    process.env['PAGES_QA_ACCOUNT'] === '1' ? qaAccount() : createAdmin('pages-membership');
  const client = await apiSession(account);
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  const state = async (): Promise<PagesState> =>
    (await client.get(API + '/api/admin/pages')).json() as Promise<PagesState>;
  const owned: string[] = [];
  let contentId: string | undefined;
  let customRoot: string | undefined;
  try {
    let current = await state();
    const created = await client.post(API + '/api/admin/pages', {
      headers,
      data: {
        revision: current.revision,
        routesRevision: current.routesRevision ?? '',
        kind: 'page',
        labels: { [FIRST_LOCALE]: 'Retained member ' + RUN },
        parentId: null,
        visible: false,
        newTab: false,
        page: {
          slugs: { [FIRST_LOCALE]: { slug: 'retained-member-' + RUN, automatic: false } },
          members: [],
          listing: 'blog',
          published: false,
          contentMode: 'new',
        },
        content: {
          status: 'draft',
          publishedAt: null,
          teaserMediaId: null,
          categoryIds: [],
          tagIds: [],
          translations: [
            {
              locale: FIRST_LOCALE,
              title: 'Retained member content',
              slug: 'retained-text-' + RUN,
              excerpt: 'A retained selection member.',
              bodyMarkdown: 'Content remains available after conversion.',
              seoTitle: null,
              metaDescription: null,
              noindex: false,
              nofollow: false,
            },
          ],
        },
      },
    });
    expect(created.status(), await created.text()).toBe(200);
    current = (await created.json()) as PagesState;
    owned.push(current.selectedId);
    const member = current.pages.find(row => row.ownerId === current.selectedId);
    if (!member?.contentId) throw new Error('Missing member content');
    contentId = member.contentId;
    const name = 'Curated selection ' + RUN;
    const listingReply = await client.post(API + '/api/admin/pages', {
      headers,
      data: {
        revision: current.revision,
        routesRevision: current.routesRevision ?? '',
        kind: 'listing',
        labels: { [FIRST_LOCALE]: name },
        parentId: null,
        visible: true,
        newTab: false,
        page: {
          slugs: { [FIRST_LOCALE]: { slug: 'curated-selection-' + RUN, automatic: false } },
          members: [member.id],
          listing: 'news',
          published: false,
          contentMode: 'new',
        },
      },
    });
    expect(listingReply.status(), await listingReply.text()).toBe(200);
    current = (await listingReply.json()) as PagesState;
    const entryId = current.selectedId;
    owned.push(entryId);
    const listing = current.pages.find(row => row.ownerId === entryId);
    if (!listing) throw new Error('Missing curated listing');
    await signIn(page, account);
    await page.goto(new URL('content/structure', REAL_ADMIN).href);
    const editor = page.locator('bx-admin-navigation');
    await editor.locator('.entry-row').getByRole('button', { name, exact: true }).click();
    await editor
      .locator('summary')
      .filter({ hasText: adminText('admin.pages.identity') })
      .click();
    await editor.getByLabel(adminText('admin.pages.type'), { exact: true }).selectOption('page');
    const pageConfirmation = editor.getByRole('dialog', {
      name: adminText('admin.pages.confirmMembership'),
      exact: true,
    });
    if (FIRST_LOCALE === 'en') {
      await expect(pageConfirmation).toContainText(
        'saved listing selection removed by this type change',
      );
      await expect(pageConfirmation).toContainText(
        'Switching the type back does not restore removed selections',
      );
    } else {
      await expect(pageConfirmation).toContainText(adminText('admin.pages.confirmMembershipHint'));
    }
    if (process.env['PAGES_EVIDENCE_DIR']) {
      mkdirSync(process.env['PAGES_EVIDENCE_DIR'], { recursive: true });
      await page.screenshot({
        path: join(process.env['PAGES_EVIDENCE_DIR'], 'pages-membership-kind-confirmation.png'),
      });
    }
    await pageConfirmation
      .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
      .click();
    await expect(editor.getByLabel(adminText('admin.pages.type'), { exact: true })).toHaveValue(
      'listing',
    );
    expect((await state()).pages.find(row => row.id === listing.id)?.members).toEqual([member.id]);
    await editor.getByLabel(adminText('admin.pages.type'), { exact: true }).selectOption('group');
    const confirmation = editor.getByRole('dialog', {
      name: adminText('admin.pages.confirmMembership'),
      exact: true,
    });
    if (FIRST_LOCALE === 'en') {
      await expect(confirmation).toContainText(
        'saved listing selection removed by this type change',
      );
      await expect(confirmation).toContainText(
        'Switching the type back does not restore removed selections',
      );
    } else {
      await expect(confirmation).toContainText(adminText('admin.pages.confirmMembershipHint'));
    }
    if (process.env['PAGES_EVIDENCE_DIR']) {
      mkdirSync(process.env['PAGES_EVIDENCE_DIR'], { recursive: true });
      await page.screenshot({
        path: join(process.env['PAGES_EVIDENCE_DIR'], 'pages-membership-confirmation.png'),
      });
    }
    await confirmation
      .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
      .click();
    await expect(editor.getByLabel(adminText('admin.pages.type'), { exact: true })).toHaveValue(
      'listing',
    );
    expect((await state()).pages.find(row => row.id === listing.id)?.members).toEqual([member.id]);
    await editor.getByLabel(adminText('admin.pages.type'), { exact: true }).selectOption('group');
    await confirmation
      .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
      .click();
    // Accepting the type change alone has no persisted side effect.
    expect((await state()).pages.find(row => row.id === listing.id)?.members).toEqual([member.id]);
    await editor.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(editor.getByRole('status').first()).toHaveText(adminText('admin.pages.saved'));
    current = await state();
    expect(current.pages.some(row => row.id === listing.id)).toBe(false);
    expect(current.items.find(row => row.id === entryId)?.target.type).toBe('group');
    expect(current.pages.find(row => row.id === member.id)).toEqual(member);
    expect((await client.get(API + '/api/admin/blog/posts/' + contentId)).status()).toBe(200);
    const createListing = async (
      root: string,
      label: string,
      slug: string,
    ): Promise<ManagedPage> => {
      const before = (await (
        await client.get(API + '/api/admin/pages', { params: { root } })
      ).json()) as PagesState;
      const reply = await client.post(API + '/api/admin/pages', {
        headers,
        params: { root },
        data: {
          revision: before.revision,
          routesRevision: before.routesRevision,
          kind: 'listing',
          labels: { [FIRST_LOCALE]: label },
          parentId: null,
          visible: true,
          newTab: false,
          page: {
            slugs: { [FIRST_LOCALE]: { slug, automatic: false } },
            members: [member.id],
            listing: 'news',
            published: false,
            contentMode: 'new',
          },
        },
      });
      expect(reply.status(), await reply.text()).toBe(200);
      const saved = (await reply.json()) as PagesState;
      const result = saved.pages.find(row => row.ownerId === saved.selectedId);
      if (!result) throw new Error('Missing removal selection');
      if (root === 'nav:main') owned.push(result.ownerId);
      return result;
    };
    const captureRemoval = async (filename: string): Promise<void> => {
      const directory = process.env['PAGES_EVIDENCE_DIR'];
      if (!directory) return;
      mkdirSync(directory, { recursive: true });
      await page.screenshot({ path: join(directory, filename) });
    };
    await test.step('Cancel placement deletion, then confirm permanent selection removal', async () => {
      const label = 'Delete saved selection ' + RUN;
      const target = await createListing('nav:main', label, 'delete-selection-' + RUN);
      await page.reload();
      const row = editor
        .locator('.entry-row')
        .filter({ has: page.getByRole('heading', { name: label, exact: true }) });
      await row
        .getByRole('button', { name: messagePattern('admin.blog.taxonomy.actions', 'name') })
        .click();
      await row
        .getByRole('menuitem', { name: adminText('admin.blog.delete'), exact: true })
        .click();
      const removal = editor.getByRole('dialog', {
        name: adminText('admin.navigation.confirmDelete'),
        exact: true,
      });
      if (FIRST_LOCALE === 'en') {
        await expect(removal).toContainText('permanently loses its saved page selection');
        await expect(removal).toContainText(
          'Recreating the listing does not restore its selection',
        );
      } else {
        await expect(removal).toContainText(adminText('admin.pages.removeMembershipHint'));
      }
      await captureRemoval('pages-membership-delete-confirmation.png');
      await removal
        .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
        .click();
      expect((await state()).pages.find(value => value.id === target.id)?.members).toEqual([
        member.id,
      ]);
      await row
        .getByRole('button', { name: messagePattern('admin.blog.taxonomy.actions', 'name') })
        .click();
      await row
        .getByRole('menuitem', { name: adminText('admin.blog.delete'), exact: true })
        .click();
      await removal
        .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
        .click();
      await expect(row).toHaveCount(0);
      expect((await state()).pages.some(value => value.id === target.id)).toBe(false);
      expect((await state()).pages.find(value => value.id === member.id)).toEqual(member);
    });
    await test.step('Cancel root deletion, then acknowledge its selection effects and confirm', async () => {
      const catalogReply = await client.get(API + '/api/admin/navigation/roots');
      const catalog = (await catalogReply.json()) as { revision: number; items: { key: string }[] };
      const rootLabel = 'Selection removal root ' + RUN;
      const createdRoot = await client.post(API + '/api/admin/navigation/roots', {
        headers,
        data: { revision: catalog.revision, labels: { [FIRST_LOCALE]: rootLabel } },
      });
      expect(createdRoot.status()).toBe(201);
      const next = (await createdRoot.json()) as { items: { key: string }[] };
      customRoot = next.items.find(
        row => !catalog.items.some(previous => previous.key === row.key),
      )?.key;
      if (!customRoot) throw new Error('Missing removal root');
      const target = await createListing(
        customRoot,
        'Root saved selection ' + RUN,
        'root-selection-' + RUN,
      );
      const address = new URL('content/structure', REAL_ADMIN);
      address.searchParams.set('root', customRoot);
      await page.goto(address.href);
      const toolbar = editor.locator('.roots-toolbar');
      await toolbar
        .getByRole('button', {
          name: adminText('admin.blog.roots.actions', { name: rootLabel }),
          exact: true,
        })
        .click();
      await toolbar
        .getByRole('menuitem', { name: adminText('admin.blog.roots.delete'), exact: true })
        .click();
      const removal = editor.getByRole('dialog', {
        name: adminText('admin.blog.roots.delete'),
        exact: true,
      });
      if (FIRST_LOCALE === 'en') {
        await expect(removal).toContainText('permanently loses its saved page selection');
        await expect(removal).toContainText(
          'Recreating the listing does not restore its selection',
        );
      } else {
        await expect(removal).toContainText(adminText('admin.pages.removeMembershipHint'));
      }
      await expect(
        removal.getByRole('button', { name: adminText('admin.blog.confirm'), exact: true }),
      ).toBeDisabled();
      await captureRemoval('pages-membership-root-confirmation.png');
      await removal
        .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
        .click();
      expect((await state()).pages.find(value => value.id === target.id)?.members).toEqual([
        member.id,
      ]);
      await toolbar
        .getByRole('button', {
          name: adminText('admin.blog.roots.actions', { name: rootLabel }),
          exact: true,
        })
        .click();
      await toolbar
        .getByRole('menuitem', { name: adminText('admin.blog.roots.delete'), exact: true })
        .click();
      await expect(removal.getByRole('checkbox')).not.toBeChecked();
      await removal.getByRole('checkbox').check();
      await removal
        .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
        .click();
      await expect(removal).toHaveCount(0);
      await expect(
        editor.getByLabel(adminText('admin.blog.roots.selected'), { exact: true }),
      ).toHaveValue('nav:main');
      const roots = (await (await client.get(API + '/api/admin/navigation/roots')).json()) as {
        items: { key: string }[];
      };
      expect(roots.items.some(row => row.key === customRoot)).toBe(false);
      expect((await state()).pages.some(value => value.id === target.id)).toBe(false);
      expect((await state()).pages.find(value => value.id === member.id)).toEqual(member);
      expect((await client.get(API + '/api/admin/blog/posts/' + contentId)).status()).toBe(200);
    });
  } finally {
    if (customRoot) {
      const previewReply = await client.get(
        API + '/api/admin/navigation/roots/' + customRoot + '/removal',
      );
      if (previewReply.status() === 200) {
        const preview = (await previewReply.json()) as {
          removal: { revision: number; treeRevision: number; usageRevision: string };
        };
        expect(
          (
            await client.post(API + '/api/admin/navigation/roots/' + customRoot + '/remove', {
              headers,
              data: {
                revision: preview.removal.revision,
                treeRevision: preview.removal.treeRevision,
                usageRevision: preview.removal.usageRevision,
                confirm: true,
                confirmMembershipRemoval: true,
              },
            })
          ).status(),
        ).toBe(200);
      }
    }
    for (const id of owned.reverse()) {
      const current = await state();
      if (!current.items.some(row => row.id === id)) continue;
      expect(
        (
          await client.delete(API + '/api/admin/pages/' + id, {
            headers,
            params: {
              revision: String(current.revision),
              routesRevision: current.routesRevision ?? '',
              confirm: 'true',
              confirmPaths: 'true',
              confirmMembershipRemoval: 'true',
            },
          })
        ).status(),
      ).toBe(204);
    }
    if (contentId) expect(await deleteContent(client, headers, contentId)).toBe(204);
    await client.dispose();
  }
});

test('content placement helpers preserve existing listing settings and member order through cleanup', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const account = createAdmin('placement-preservation');
  await signIn(page, account);
  const path = new URL(REAL_ADMIN).origin + '/api/admin/pages';
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  const { listing, root } = await postListing(page);
  const params = { root };
  const read = async (): Promise<PagesState> => {
    const response = await page.request.get(path, { params });
    expect(response.status()).toBe(200);
    return response.json() as Promise<PagesState>;
  };
  const initial = await read();
  const owner = initial.items.find(row => row.id === listing.ownerId);
  const address = listing.slugs[FIRST_LOCALE]?.slug;
  if (!owner || !address) throw new Error('The Blog listing of the site is incomplete.');
  let expected = initial;
  const saveSettings = async (
    restore: boolean,
    invalidNewTab = false,
    beforePut?: () => Promise<void>,
    expectedStatus = 200,
  ): Promise<void> => {
    const current = await read();
    const saved = current.pages.find(row => row.id === listing.id);
    if (!saved) throw new Error('The listing disappeared during fixture cleanup.');
    const expectedPage = expected.pages.find(row => row.id === listing.id);
    const expectedOwner = expected.items.find(row => row.id === owner.id);
    if (
      !expectedPage ||
      !expectedOwner ||
      current.revision !== expected.revision ||
      JSON.stringify(current.items) !== JSON.stringify(expected.items) ||
      JSON.stringify(saved) !== JSON.stringify(expectedPage) ||
      JSON.stringify(current.items.find(row => row.id === owner.id)) !==
        JSON.stringify(expectedOwner)
    ) {
      throw new Error('Fixture listing changed; refusing to overwrite another writer.');
    }
    await beforePut?.();
    const response = await page.request.put(path + '/' + owner.id, {
      headers,
      params,
      data: {
        revision: current.revision,
        routesRevision: current.routesRevision ?? '',
        kind: 'listing',
        labels: restore
          ? listing.labels
          : { ...listing.labels, [FIRST_LOCALE]: 'Retained fixture settings' },
        parentId: owner.parentId,
        visible: restore ? owner.visible : false,
        newTab: invalidNewTab || owner.newTab,
        confirmPaths: true,
        page: {
          id: listing.id,
          version: expectedPage.version,
          slugs: restore
            ? listing.slugs
            : { ...listing.slugs, [FIRST_LOCALE]: { slug: address, automatic: false } },
          members: listing.members,
          listing: restore ? listing.listing : 'news',
          published: restore ? listing.published : false,
        },
      },
    });
    expect(response.status(), await response.text()).toBe(invalidNewTab ? 422 : expectedStatus);
    if (response.status() === 200) {
      const changed = (await response.json()) as PagesState;
      const labels = restore
        ? listing.labels
        : { ...listing.labels, [FIRST_LOCALE]: 'Retained fixture settings' };
      // A response read can also race: accept only the exact target and root revision written by this fixture.
      expect(changed.revision).toBe(current.revision + 1);
      expect(changed.pages.find(row => row.id === listing.id)).toEqual({
        ...listing,
        labels,
        version: expectedPage.version + 1,
        slugs: restore
          ? listing.slugs
          : { ...listing.slugs, [FIRST_LOCALE]: { slug: address, automatic: false } },
        listing: restore ? listing.listing : 'news',
        published: restore ? listing.published : false,
      });
      expect(changed.items.find(row => row.id === owner.id)).toEqual({
        ...owner,
        labels,
        visible: restore ? owner.visible : false,
        newTab: invalidNewTab || owner.newTab,
      });
      expected = changed;
    }
  };
  const concurrentEdit = async (): Promise<PagesState> => {
    const saved = expected.pages.find(row => row.id === listing.id);
    const savedOwner = expected.items.find(row => row.id === owner.id);
    if (!saved || !savedOwner) throw new Error('The expected fixture listing is missing.');
    const response = await page.request.put(path + '/' + owner.id, {
      headers,
      params,
      data: {
        revision: expected.revision,
        routesRevision: expected.routesRevision,
        kind: 'listing',
        labels: { ...saved.labels, [FIRST_LOCALE]: 'Concurrent fixture edit' },
        parentId: savedOwner.parentId,
        visible: !savedOwner.visible,
        newTab: savedOwner.newTab,
        confirmPaths: true,
        page: {
          id: saved.id,
          version: saved.version,
          slugs: { ...saved.slugs, [FIRST_LOCALE]: { slug: address, automatic: false } },
          members: [...saved.members].reverse(),
          listing: saved.listing,
          published: saved.published,
        },
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    const changed = (await response.json()) as PagesState;
    expect(changed.revision).toBe(expected.revision + 1);
    const labels = { ...saved.labels, [FIRST_LOCALE]: 'Concurrent fixture edit' };
    expect(changed.pages.find(row => row.id === listing.id)).toEqual({
      ...saved,
      labels,
      version: saved.version + 1,
      slugs: { ...saved.slugs, [FIRST_LOCALE]: { slug: address, automatic: false } },
      members: [...saved.members].reverse(),
    });
    expect(changed.items.find(row => row.id === owner.id)).toEqual({
      ...savedOwner,
      labels,
      visible: !savedOwner.visible,
    });
    return changed;
  };
  const rejectConcurrentEdit = async (restore: boolean, afterRead = false): Promise<void> => {
    let changed: PagesState | undefined;
    const write = async (): Promise<void> => {
      changed = await concurrentEdit();
    };
    if (afterRead) {
      await saveSettings(restore, false, write, 409);
    } else {
      await write();
      await expect(saveSettings(restore)).rejects.toThrow('Fixture listing changed');
    }
    if (!changed) throw new Error('The controlled concurrent edit did not complete.');
    const current = await read();
    expect(current.pages).toEqual(changed.pages);
    expect(current.items).toEqual(changed.items);
    expect(current.revision).toBe(changed.revision);
    expect(current.routesRevision).toBe(changed.routesRevision);
    // This response belongs to our deliberately injected writer, so only its known changes may be restored.
    expected = changed;
    await saveSettings(true);
  };
  let contentId: string | undefined;
  let placement: OwnedContentPlacement | undefined;
  try {
    await test.step('refuse a concurrent edit before fixture setup', () =>
      rejectConcurrentEdit(false));
    const invalidBefore = await read();
    // Managed listings cannot open a new tab; rejected fixture setup must leave all state intact.
    await saveSettings(false, true);
    expect(await read()).toEqual(invalidBefore);
    await saveSettings(false);
    const before = expected;
    const expectedPage = before.pages.find(row => row.id === listing.id);
    const expectedOwner = before.items.find(row => row.id === owner.id);
    if (!expectedPage || !expectedOwner) throw new Error('The configured listing is missing.');
    await page.goto(new URL('content', REAL_ADMIN).href);
    await createContent(page, 'post');
    await page
      .getByLabel(adminText('admin.blog.title'), { exact: true })
      .fill('Owned placement preservation ' + RUN);
    await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill('owned-' + RUN);
    await page
      .getByLabel(adminText('admin.blog.body'), { exact: true })
      .fill('A synthetic owned placement.');
    await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    contentId = new URL(page.url()).pathname.split('/').at(-1);
    if (!contentId) throw new Error('The owned content was not saved.');
    placement = await placeBlogContent(
      page,
      contentId,
      'preserved-' + RUN,
      'Owned placement ' + RUN,
      undefined,
      undefined,
      listing.id,
    );
    const placed = await read();
    const member = placed.pages.find(row => row.contentId === contentId);
    expect(member).toBeDefined();
    expect(placed.items.find(row => row.id === owner.id)).toEqual(expectedOwner);
    expect(placed.pages.find(row => row.id === listing.id)).toEqual({
      ...expectedPage,
      version: expectedPage.version + 1,
      members: [member?.id, ...expectedPage.members],
    });
    expect(placed.revision).toBe(before.revision + 2);
    expected = placed;
    if (placement) await removeContentPlacements(page, placement);
    const cleaned = await read();
    expect(cleaned.items.find(row => row.id === owner.id)).toEqual(expectedOwner);
    expect(cleaned.pages.find(row => row.id === listing.id)).toEqual({
      ...expectedPage,
      version: expectedPage.version + 2,
    });
    expect(cleaned.pages.some(row => row.contentId === contentId)).toBe(false);
    expect(cleaned.revision).toBe(placed.revision + 1);
    expected = cleaned;
    await test.step('refuse a concurrent edit before fixture cleanup', () =>
      rejectConcurrentEdit(true));
    await test.step('reject a concurrent edit between the cleanup read and PUT with409', () =>
      rejectConcurrentEdit(true, true));
  } finally {
    if (placement) await removeContentPlacements(page, placement);
    // Shared synthetic content is retained; cleanup never detaches an independent Page.
    await saveSettings(true);
  }
});

test('owned placement cleanup preserves independent shared content and rejects changed selections and races', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const account = createAdmin('placement-ownership');
  await signIn(page, account);
  const origin = new URL(REAL_ADMIN).origin;
  const path = origin + '/api/admin/pages';
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  // The independent Pages stand in the main menu, an owned placement below the root of its listing.
  const read = async (root = 'nav:main'): Promise<PagesState> => {
    const response = await page.request.get(path, { params: { root } });
    expect(response.status()).toBe(200);
    return response.json() as Promise<PagesState>;
  };
  const post = await page.request.post(origin + '/api/admin/blog/posts', {
    headers,
    data: {
      status: 'draft',
      publishedAt: null,
      teaserMediaId: null,
      categoryIds: [],
      tagIds: [],
      translations: [
        {
          locale: FIRST_LOCALE,
          title: 'Shared ownership ' + RUN,
          slug: 'shared-ownership-' + RUN,
          excerpt: 'Retained synthetic content.',
          bodyMarkdown: 'A real shared-content cleanup proof.',
          seoTitle: null,
          metaDescription: null,
          noindex: false,
          nofollow: false,
        },
      ],
    },
  });
  expect(post.status(), await post.text()).toBe(201);
  const content = (await post.json()) as { id: string };
  const create = async (
    kind: 'page' | 'listing',
    slug: string,
    members: readonly string[] = [],
  ): Promise<ManagedPage> => {
    const state = await read();
    const response = await page.request.post(path, {
      headers,
      data: {
        revision: state.revision,
        routesRevision: state.routesRevision,
        kind,
        labels: { [FIRST_LOCALE]: slug },
        parentId: null,
        visible: false,
        newTab: false,
        page: {
          slugs: { [FIRST_LOCALE]: { slug, automatic: false } },
          members,
          listing: 'news',
          published: false,
          ...(kind === 'page' ? { contentMode: 'existing', contentId: content.id } : {}),
        },
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    const next = (await response.json()) as PagesState;
    expect(next.revision).toBe(state.revision + 1);
    const created = next.pages.find(row => row.ownerId === next.selectedId);
    if (!created) throw new Error('Missing independent fixture Page.');
    return created;
  };
  const change = async (
    id: string,
    members?: readonly string[],
    root = 'nav:main',
  ): Promise<PagesState> => {
    const state = await read(root);
    const target = state.pages.find(row => row.id === id);
    const owner = state.items.find(row => row.id === target?.ownerId);
    if (!target || !owner) throw new Error('Missing concurrent writer target.');
    const response = await page.request.put(path + '/' + owner.id, {
      headers,
      params: { root },
      data: {
        revision: state.revision,
        routesRevision: state.routesRevision,
        confirmPaths: true,
        kind: target.kind,
        labels: { ...owner.labels, [FIRST_LOCALE]: 'Independent writer ' + RUN },
        parentId: owner.parentId,
        visible: owner.visible,
        newTab: owner.newTab,
        page: {
          id: target.id,
          version: target.version,
          slugs: target.slugs,
          members: members ?? target.members,
          listing: target.listing,
          published: target.published,
        },
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json() as Promise<PagesState>;
  };
  const first = await placeBlogContent(page, content.id, 'owned-first-' + RUN, 'First owned');
  const second = await placeBlogContent(page, content.id, 'owned-second-' + RUN, 'Second owned');
  const independent = await create('page', 'independent-content-' + RUN);
  const selection = await create('listing', 'independent-selection-' + RUN, [independent.id]);
  await removeContentPlacements(page, second);
  await removeContentPlacements(page, first);
  await removeContentPlacements(page, first); // An exact completed receipt is idempotent.
  let state = await read();
  expect(state.pages.find(row => row.id === independent.id)).toEqual(independent);
  expect(state.pages.find(row => row.id === selection.id)).toEqual(selection);
  expect(state.pages.some(row => row.id === first.page.id || row.id === second.page.id)).toBe(
    false,
  );
  expect((await page.request.get(origin + '/api/admin/blog/posts/' + content.id)).status()).toBe(
    200,
  );

  const selected = await placeBlogContent(
    page,
    content.id,
    'owned-selection-' + RUN,
    'Selected owned',
  );
  const changedSelection = await change(selection.id, [independent.id, selected.page.id]);
  await expect(removeContentPlacements(page, selected)).rejects.toThrow('Owned placement changed');
  expect(await read()).toEqual({ ...changedSelection, selectedId: null });

  const edited = await placeBlogContent(page, content.id, 'owned-edited-' + RUN, 'Edited owned');
  const changedPlacement = await change(edited.page.id, undefined, edited.root);
  await expect(removeContentPlacements(page, edited)).rejects.toThrow('Owned placement changed');
  expect(await read(edited.root)).toEqual({ ...changedPlacement, selectedId: null });

  const raced = await placeBlogContent(page, content.id, 'owned-raced-' + RUN, 'Raced owned');
  let concurrent: PagesState | undefined;
  await expect(
    removeContentPlacements(page, raced, async () => {
      concurrent = await change(raced.page.id, undefined, raced.root);
    }),
  ).rejects.toThrow(/409/);
  expect(await read(raced.root)).toEqual({ ...concurrent, selectedId: null });
  state = await read();
  expect(state.pages.find(row => row.id === independent.id)).toEqual(independent);
  expect(state.pages.find(row => row.id === selection.id)?.members).toEqual([
    independent.id,
    selected.page.id,
  ]);
  expect((await page.request.get(origin + '/api/admin/blog/posts/' + content.id)).status()).toBe(
    200,
  );
  // Keep these references through the assertions; the spec teardown removes its synthetic navigation afterwards.
});

test('renamed public Page addresses redirect once, trash and purge answer Gone', async ({
  page,
}) => {
  const account = createAdmin('address-history');
  await signIn(page, account);
  const client = await apiSession(account);
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  let contentId: string | undefined;
  try {
    const ownerId = await publishedPage(client, 'History ' + RUN, null);
    const read = async (): Promise<PagesState> =>
      (await client.get(API + '/api/admin/pages')).json() as Promise<PagesState>;
    let state = await read();
    let placement = state.pages.find(row => row.ownerId === ownerId);
    if (!placement?.paths[FIRST_LOCALE] || !placement.contentId)
      throw new Error('Missing public fixture');
    contentId = placement.contentId;
    const oldPath = placement.paths[FIRST_LOCALE];
    let intermediate = '';
    for (const suffix of ['second', 'final']) {
      const nextSlug = 'history-' + suffix + '-' + RUN;
      const saved = await client.put(API + '/api/admin/pages/' + ownerId, {
        headers,
        data: {
          revision: state.revision,
          routesRevision: state.routesRevision,
          kind: 'page',
          labels: placement.labels,
          visible: true,
          newTab: false,
          confirmPaths: true,
          page: {
            version: placement.version,
            slugs: { [FIRST_LOCALE]: { slug: nextSlug, automatic: false } },
          },
        },
      });
      expect(saved.status(), await saved.text()).toBe(200);
      state = await read();
      placement = state.pages.find(row => row.ownerId === ownerId);
      const renamedPath = placement?.paths[FIRST_LOCALE];
      if (!placement || !renamedPath) throw new Error('Missing renamed fixture');
      if (!intermediate) intermediate = renamedPath;
    }
    for (const path of [oldPath, intermediate]) {
      const moved = await page.request.get(`/${FIRST_LOCALE}/` + path, { maxRedirects: 0 });
      expect(moved.status()).toBe(301);
      expect(moved.headers()['cache-control']).toContain('no-store');
      expect(moved.headers()['location']).toBe(`/${FIRST_LOCALE}/` + placement.paths[FIRST_LOCALE]);
    }
    const outOfRange = await page.request.get(`/${FIRST_LOCALE}/` + oldPath + '?page=999', {
      maxRedirects: 0,
    });
    expect(outOfRange.status()).toBe(301);
    expect(outOfRange.headers()['location']).toBe(
      `/${FIRST_LOCALE}/` + placement.paths[FIRST_LOCALE] + '?page=999',
    );
    expect(
      (
        await page.request.get(`/${FIRST_LOCALE}/` + placement.paths[FIRST_LOCALE] + '?page=999')
      ).status(),
    ).toBe(404);
    await gotoHydrated(page, `/${FIRST_LOCALE}/` + oldPath);
    await expect(page).toHaveURL(
      new RegExp(`/${FIRST_LOCALE}/` + placement.paths[FIRST_LOCALE] + '$'),
    );
    const detail = (await (
      await client.get(API + '/api/admin/blog/posts/' + contentId)
    ).json()) as { version: number };
    expect(
      (
        await client.post(API + '/api/admin/blog/posts/' + contentId + '/trash', {
          headers,
          data: { version: detail.version },
        })
      ).status(),
    ).toBe(200);
    for (const path of [oldPath, intermediate, placement.paths[FIRST_LOCALE]]) {
      expect((await page.request.get(`/${FIRST_LOCALE}/` + path)).status()).toBe(410);
    }
    expect(
      (await client.delete(API + '/api/admin/blog/posts/' + contentId, { headers })).status(),
    ).toBe(204);
    contentId = undefined;
    expect((await page.request.get(`/${FIRST_LOCALE}/` + oldPath)).status()).toBe(410);
  } finally {
    if (contentId) await deleteContent(client, headers, contentId);
    await client.dispose();
  }
});

/** Permanent deletion is only possible from the trash (#1770): move the content there first, then delete it. */
async function deleteContent(
  client: APIRequestContext,
  headers: Record<string, string>,
  id: string,
): Promise<number> {
  const url = API + '/api/admin/blog/posts/' + id;
  const detail = (await (await client.get(url)).json()) as { version: number; trashed: boolean };
  if (!detail.trashed) {
    const trashed = await client.post(url + '/trash', {
      headers,
      data: { version: detail.version },
    });
    expect(trashed.status(), await trashed.text()).toBe(200);
  }
  return (await client.delete(url, { headers })).status();
}
