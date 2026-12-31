import { expect, type Page } from '@playwright/test';

import { type ContentSummary } from '../../libs/core/api/admin/dashboard';
import { type EditorPage } from '../../libs/core/contexts/content/api/admin/editor-pages';
import { test } from '../helpers/browser';
import { resetLimits, sql } from '../helpers/native';
import { createAdmin, REAL_ADMIN, RUN, SITE_ORIGIN, signIn } from '../helpers/real-admin';

test('v4 Content tile counts draft, published and scheduled posts and expired pages', async ({
  page,
}) => {
  test.setTimeout(90_000);
  resetLimits();
  const account = createAdmin('dashboard-posts');
  const previous = sql("SELECT * FROM blog_post WHERE kind = 'post' ORDER BY id");
  let expiredPage: string | undefined;
  const created: string[] = [];
  const contents: string[] = [];
  const origin = new URL(REAL_ADMIN).origin;
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };

  try {
    await signIn(page, account);
    const me = await page.request.get(origin + '/api/me');
    expect(me.status()).toBe(200);
    expect((await me.json()) as { contentModel: string }).toMatchObject({ contentModel: 'v4' });
    // Keep existing posts untouched; only this journey's new posts contribute to the expected increase.
    const beforeResponse = await page.request.get(origin + '/api/admin/content-summary');
    expect(beforeResponse.status()).toBe(200);
    const before = (await beforeResponse.json()) as ContentSummary;

    const pages = origin + '/api/admin/pages';
    const listingName = 'Dashboard journal ' + RUN;
    const listingResponse = await page.request.post(pages, {
      headers,
      data: {
        type: 'listing',
        listingType: 'blog',
        entry: { root: 'nav:main', parentId: null },
        translations: [
          {
            locale: 'en',
            title: listingName,
            slug: 'journal-' + crypto.randomUUID(),
            slugAutomatic: false,
          },
        ],
        contents: [],
      },
    });
    expect(listingResponse.status(), await listingResponse.text()).toBe(201);
    const listing = (await listingResponse.json()) as EditorPage;
    created.push(listing.id);
    const check = await page.request.get(pages + '/' + listing.id + '/publication-check?locale=en');
    const { checkRevisions } = (await check.json()) as { checkRevisions: { en: string } };
    const release = await page.request.post(pages + '/' + listing.id + '/languages/en/state', {
      headers,
      data: {
        to: 'published',
        revision: listing.languages.find(row => row.locale === 'en')?.version,
        checkRevision: checkRevisions.en,
      },
    });
    expect(release.status(), await release.text()).toBe(200);

    for (const state of ['draft', 'published', 'scheduled'] as const) {
      await page.goto(new URL('content/posts', REAL_ADMIN).href);
      await page.getByRole('button', { name: 'New post', exact: true }).first().click();
      await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible();
      const dialog = page.getByRole('dialog');
      await dialog.locator('select').filter({ hasText: listingName }).selectOption(listing.entryId);
      await dialog.getByRole('button', { name: 'Create and edit' }).click();
      await expect(page.getByRole('heading', { name: 'Posts', exact: true })).toBeVisible();
      await expect(
        page.locator('a[aria-current="page"][href="/admin/content/posts"]').first(),
      ).toBeAttached();
      const editor = page.locator('bx-admin-page-editor');
      const body = editor.locator('bx-page-content-section');
      await expect(body).toBeVisible();
      const title = `Dashboard ${state} ${RUN}`;
      await editor.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
      await editor
        .getByLabel('Short description', { exact: true })
        .fill('Dashboard count journey.');
      await body.getByRole('textbox', { name: 'Name', exact: true }).fill(title);
      await body.locator('textarea').fill('Website text for ' + title);
      const saved = page.waitForResponse(
        response =>
          response.url().split('?')[0] === pages && response.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const response = await saved;
      expect(response.status(), await response.text()).toBe(201);
      const post = (await response.json()) as EditorPage;
      created.push(post.id);
      contents.push(...post.contents.map(row => row.contentId));
      expect(post.type).toBe('post');
      expect(post.publishedAt).toBeNull();
      await expect(page).toHaveURL(url => url.pathname === '/admin/content/pages/' + post.id);

      if (state !== 'draft') {
        await editor.getByRole('button', { name: 'Publish – English', exact: true }).click();
        const published = page.waitForResponse(
          response =>
            new URL(response.url()).pathname === `/api/admin/pages/${post.id}/languages/en/state` &&
            response.request().method() === 'POST',
        );
        await page
          .locator('bx-publish-dialog dialog[open]')
          .getByRole('button', { name: 'Publish', exact: true })
          .click();
        const publication = await published;
        expect(publication.status(), await publication.text()).toBe(200);
        if (state === 'scheduled') {
          sql('UPDATE page SET published_at = ? WHERE id = ?', '2099-01-01 00:00:00', post.id);
        } else {
          const path = post.translations.find(row => row.locale === 'en')?.path;
          if (!path) throw new Error('Missing published post path');
          await page.goto(new URL(path, SITE_ORIGIN).href);
          await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
          await expect(page.locator('bx-blocks')).toContainText('Website text for ' + title);
        }
      }
    }

    // Give this journey its own expired record without changing any existing visibility windows.
    const pageId = crypto.randomUUID();
    sql(
      'INSERT INTO page (id, node_id, type, updated_at, visible_until) VALUES (?, ?, ?, ?, ?)',
      pageId,
      crypto.randomUUID(),
      'page',
      '2020-01-01 00:00:00',
      '2020-01-02 00:00:00',
    );
    expiredPage = pageId;
    sql(
      'INSERT INTO page_language_state (page_id, locale, state) VALUES (?, ?, ?)',
      expiredPage,
      'en',
      'published',
    );

    const summaryResponse = page.waitForResponse(
      response => new URL(response.url()).pathname === '/api/admin/content-summary',
    );
    await page.goto(REAL_ADMIN);
    const response = await summaryResponse;
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    const summary = (await response.json()) as ContentSummary;
    expect(summary.posts).toEqual({
      ...before.posts,
      published: before.posts.published + 1,
      draft: before.posts.draft + 1,
      scheduled: before.posts.scheduled + 1,
      notPlaced: before.posts.notPlaced,
    });
    expect(summary.pages.expired).toBe(before.pages.expired + 1);
    const expired = page.locator('#bx-kpi-pages-expired-value');
    await expect(expired).toHaveText(new Intl.NumberFormat('en').format(summary.pages.expired));
    await expect(expired).toHaveAttribute('href', '/admin/content/pages?state=expired');
    await expect(page.locator('bx-admin-kpis #bx-kpi-posts-scheduled-value')).toHaveText(
      new Intl.NumberFormat('en').format(summary.posts.scheduled),
    );
    await expect(page.locator('bx-admin-kpis #bx-kpi-posts-published-value')).toHaveText(
      new Intl.NumberFormat('en').format(before.posts.published + 1),
    );
    await expect(page.locator('bx-admin-kpis #bx-kpi-posts-draft-value')).toHaveText(
      new Intl.NumberFormat('en').format(before.posts.draft + 1),
    );

    for (const state of ['draft', 'published', 'scheduled'] as const) {
      await page.goto(REAL_ADMIN);
      const figure = page.locator(`#bx-kpi-posts-${state}-value`);
      await expect(figure).toHaveAttribute('href', `/admin/content/posts?state=${state}`);
      const listResponse = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/admin/pages' &&
          new URL(response.url()).searchParams.get('type') === 'post' &&
          new URL(response.url()).searchParams.get('state') === state,
      );
      await figure.click();
      const list = await listResponse;
      expect(list.status()).toBe(200);
      expect((await list.json()) as { total: number }).toMatchObject({
        total: summary.posts[state],
      });
      await expect(
        page.getByRole('link', { name: `Dashboard ${state} ${RUN}`, exact: true }),
      ).toBeVisible();
    }
  } finally {
    const cleanupErrors: unknown[] = [];
    try {
      for (const path of [
        ...created.reverse().map(id => '/api/admin/pages/' + id),
        ...contents.map(id => '/api/admin/contents/' + id),
      ]) {
        try {
          await removeRecord(page, origin + path, headers);
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
    } finally {
      if (expiredPage) {
        sql('DELETE FROM page_language_state WHERE page_id = ?', expiredPage);
        sql('DELETE FROM page WHERE id = ?', expiredPage);
      }
      sql('DELETE FROM app_user WHERE email = ?', account.email);
      expect(sql("SELECT * FROM blog_post WHERE kind = 'post' ORDER BY id")).toEqual(previous);
      expect(cleanupErrors).toEqual([]);
    }
  }
});

async function removeRecord(
  page: Page,
  path: string,
  headers: Record<string, string>,
): Promise<void> {
  const current = await page.request.get(path);
  expect(current.status()).toBe(200);
  const record = (await current.json()) as { version: number; publicationRevision?: string };
  const trashed = await page.request.post(path + '/trash', {
    headers,
    data: { version: record.version, publicationRevision: record.publicationRevision },
  });
  expect(trashed.status(), await trashed.text()).toBe(200);
  const currentTrash = (await (await page.request.get(path)).json()) as {
    version: number;
    publicationRevision?: string;
  };
  const removed = await page.request.delete(path, {
    headers,
    data: { version: currentTrash.version, publicationRevision: currentTrash.publicationRevision },
  });
  expect(removed.status(), await removed.text()).toBe(200);
}
