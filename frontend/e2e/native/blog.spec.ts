import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { readOpenGraphImageTags } from '../../libs/core/testing/open-graph-image-tags';
import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/blog-fixture';
import { gotoHydrated } from '../helpers/browser';
import {
  blogAddress,
  createContent,
  openLanguageTab,
  removePlacedPosts,
  removePost,
  showBlog,
  taggedBlogPosts,
} from '../helpers/managed-pages';
import { uniqueMediaImage } from '../helpers/media-image';
import { requireModules } from '../helpers/modules';
import { ROOT, resetLimits, sql } from '../helpers/native';
import {
  API,
  apiSession,
  createAdmin,
  joinApps,
  REAL_ADMIN,
  RUN,
  SITE_ORIGIN,
  signIn,
} from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

test.beforeEach(async ({ request }) => {
  await requireModules(request, test.info(), ['blog']);
});

// One critical flow (#690, #706): real demo content and a real editor, without a locale/state matrix.
test('home to the explicit Blog listing and article, then create, save and publish from the admin editor', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  test.setTimeout(90_000);
  execFileSync(join(ROOT, 'bin', 'fixtures.sh'), ['--native', 'demo', '--force']);
  resetLimits();
  const account = createAdmin('blog');
  const title = `A studio journey ${RUN}`;
  const slug = `studio-journey-${RUN}`;
  let id: string | undefined;
  let shareId: string | undefined;
  const previousShareImage = sql('SELECT default_share_image FROM settings')[0]?.[
    'default_share_image'
  ];
  const apiUrl = (path: string): string => new URL('../api/' + path, REAL_ADMIN).href;
  const mutation = { Origin: SITE_ORIGIN };

  try {
    await gotoHydrated(page, '/en');
    // the visitor's path from the start page is the site navigation (the presentation page promises no optional module)
    await page.getByRole('banner').getByRole('link', { name: 'Blog', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Blog');
    const articleTitle = 'The next chapter starts with useful stories';
    const article = page.getByRole('link', { name: articleTitle, exact: true });

    await article.click();
    await expect(page.locator('main h1')).toHaveText(articleTitle);
    await expect(page.locator('bx-rich-text')).toContainText('fictional');

    await joinApps(page);
    await signIn(page, account);
    const listing = await blogAddress(page, 'en');
    const upload = await page.request.post(apiUrl('admin/media'), {
      headers: { ...mutation, 'X-Requested-With': 'XMLHttpRequest' },
      multipart: {
        file: {
          name: 'share-2139-' + RUN + '.png',
          mimeType: 'image/png',
          buffer: uniqueMediaImage(1600, 900),
        },
      },
    });
    expect(upload.status()).toBe(202);
    shareId = ((await upload.json()) as { id: string }).id;
    const sharePath = apiUrl('admin/media/' + shareId);
    await expect
      .poll(
        async () =>
          ((await (await page.request.get(sharePath)).json()) as { status: string }).status,
      )
      .toBe('ready');
    let media = (await (await page.request.get(sharePath)).json()) as { version: number };
    const alt = Object.fromEntries(
      ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl'].map(locale => [
        locale,
        'Public studio share image',
      ]),
    );
    const changed = await page.request.patch(sharePath, {
      headers: { ...mutation, 'Content-Type': 'application/merge-patch+json' },
      data: { version: media.version, key: 'og-default', alt },
    });
    expect(changed.status()).toBe(200);
    media = (await changed.json()) as { version: number };
    const released = await page.request.post(sharePath + '/release', {
      headers: mutation,
      data: { version: media.version, released: true },
    });
    expect(released.status()).toBe(200);
    await page.goto(new URL('settings/website', REAL_ADMIN).href);
    const choose = page.getByRole('button', { name: 'Choose share image', exact: true });
    await choose.focus();
    await expect(choose).toBeFocused();
    await page.keyboard.press('Enter');
    const picker = page.locator('bx-media-picker dialog[open]');
    await expect(picker).toBeVisible();
    await picker
      .getByRole('searchbox', { name: 'Search images', exact: true })
      .fill('share-2139-' + RUN);
    await picker
      .locator('[data-media-id="' + shareId + '"]')
      .getByRole('button', { name: 'Use image', exact: true })
      .click();
    await expect(picker).not.toBeVisible();
    await expect(choose).toBeFocused();
    await expect(page.locator('.share-key')).toHaveText('og-default');
    await page
      .locator('[data-section="settings-site"]')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    await expect(page.getByText('The settings were saved.', { exact: true })).toBeVisible();
    const before = await page
      .locator('html')
      .evaluate(readOpenGraphImageTags, await (await request.get('/en')).text());
    expect(before['og:image']).toContain('/media/' + shareId + '/');
    const { version } = (await (await page.request.get(sharePath)).json()) as { version: number };
    for (const key of ['renamed-share', null]) {
      const conflict = await page.request.patch(sharePath, {
        headers: { ...mutation, 'Content-Type': 'application/merge-patch+json' },
        data: { version, key },
      });
      expect(conflict.status()).toBe(409);
      const html = await (await request.get('/en')).text();
      expect(await page.locator('html').evaluate(readOpenGraphImageTags, html)).toEqual(before);
    }
    await page.reload();
    await expect(page.locator('.share-key')).toHaveText('og-default');
    await page.goto(new URL('content', REAL_ADMIN).href);
    await createContent(page, 'post');
    await page.getByLabel('Title', { exact: true }).fill(title);
    await expect(page.getByLabel('Slug', { exact: true })).toHaveValue(`a-studio-journey-${RUN}`);
    await page.getByLabel('Slug', { exact: true }).fill(slug);

    await page
      .getByLabel('Teaser', { exact: true })
      .fill('A post created through the editorial journey.');
    await page
      .getByLabel('Body (Markdown)', { exact: true })
      .fill('## A useful story\n\nWritten, reviewed and published from the editor.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    id = new URL(page.url()).pathname.split('/').at(-1);
    if (!id) throw new Error('Saved content identity is missing.');
    await expect(
      page.getByRole('region', { name: 'Publication', exact: true }).locator('bx-badge'),
    ).toHaveText('Draft');
    expect((await request.get(`${listing}/${slug}`)).status()).toBe(404);

    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await page
      .locator('bx-publish-dialog dialog[open]')
      .getByRole('button', { name: 'Publish', exact: true })
      .click();
    await expect(
      page.locator('bx-admin-blog-editor .editor-toolbar').getByRole('status'),
    ).toHaveText(
      [adminText('admin.blog.publishedNotice'), adminText('admin.blog.liveWarning')].join(' '),
    );
    await expect(
      page.getByRole('link', { name: adminText('admin.pages.area.openPost') }),
    ).toHaveAttribute('href', `${listing}/${slug}`);
    await gotoHydrated(page, listing);
    await page.getByRole('link', { name: title, exact: true }).click();
    await expect(page.locator('main h1')).toHaveText(title);
    const edit = page.getByRole('link', { name: 'Edit this page', exact: true });
    await expect(edit).toHaveAttribute(
      'href',
      '/admin/content/' + id + '?lang=en&contentLocale=en',
    );
    await expect(edit).not.toHaveAttribute('target');
    await edit.click();
    // the admin takes over `lang` and removes it from the address at start (admin-language.ts, #430)
    await expect(page).toHaveURL(new RegExp('/admin/content/' + id + '\\?contentLocale=en$'));
    await expect(page.getByLabel('Teaser', { exact: true })).toHaveValue(
      'A post created through the editorial journey.',
    );
    const revisedTitle = `A revised studio journey ${RUN}`;
    await page.getByLabel('Title', { exact: true }).fill(revisedTitle);
    await expect(page.getByLabel('Slug', { exact: true })).toHaveValue(slug);
    await page.getByRole('button', { name: 'Save and publish', exact: true }).click();
    await expect(
      page.locator('bx-admin-blog-editor .editor-toolbar').getByRole('status'),
    ).toHaveText(
      'Content saved. This post is published. Saving changes updates the website immediately.',
    );
    await gotoHydrated(page, `${listing}/${slug}`);
    await expect(page.locator('main h1')).toHaveText(revisedTitle);
    await expect(page.locator('bx-rich-text h2')).toHaveText('A useful story');
    await expect(page.locator('bx-rich-text')).toContainText(
      'Written, reviewed and published from the editor.',
    );
    for (const path of ['/en', '/en/contact', `${listing}/${slug}`]) {
      const initial = await request.get(path);
      expect(initial.status()).toBe(200);
      const html = await initial.text();
      const rawTags = await page.locator('html').evaluate(readOpenGraphImageTags, html);
      expect(rawTags['og:image']).toContain('/media/' + shareId + '/');
      expect(Number(rawTags['og:image:width'])).toBeGreaterThanOrEqual(1200);
      expect(Number(rawTags['og:image:height'])).toBeGreaterThanOrEqual(630);
      expect(rawTags['og:image:alt']).toBe('Public studio share image');
      expect(html).not.toContain('share-2139-' + RUN + '.png');
      expect(html).not.toContain('/api/admin/media/' + shareId);
      await gotoHydrated(page, path);
      for (const [property, value] of Object.entries(rawTags)) {
        await expect(page.locator('meta[property="' + property + '"]')).toHaveAttribute(
          'content',
          value ?? '',
        );
      }
      await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
        'content',
        'summary_large_image',
      );
      const delivery = await request.get(rawTags['og:image'] ?? '');
      expect(delivery.status()).toBe(200);
      expect(delivery.headers()['content-type']).toContain('image/webp');
    }
  } finally {
    sql(
      'UPDATE settings SET default_share_image = ? WHERE id = 1',
      typeof previousShareImage === 'string' ? previousShareImage : null,
    );
    // The published post goes first: what fails below must not leave it on the site.
    if (id) await removeJourneyPost(page, id, slug);
    if (shareId) {
      const path = apiUrl('admin/media/' + shareId);
      const current = (await (await page.request.get(path)).json()) as {
        version: number;
        trashed: boolean;
      };
      const trashed = current.trashed
        ? current
        : ((await (
            await page.request.post(path + '/trash', {
              headers: mutation,
              data: { version: current.version },
            })
          ).json()) as { version: number });
      expect(
        (
          await page.request.delete(path + '?version=' + trashed.version, {
            headers: { ...mutation, 'Content-Type': 'application/json' },
          })
        ).status(),
      ).toBe(204);
    }
    sql('DELETE FROM app_user WHERE email = ?', account.email);
  }
});

async function removeJourneyPost(page: Page, id: string, slug: string): Promise<void> {
  const detail = await page.request.get(new URL('../api/admin/blog/posts/' + id, REAL_ADMIN).href);
  expect(detail.status()).toBe(200);
  const post = (await detail.json()) as { translations: { slug: string }[] };
  expect(post.translations.map(row => row.slug)).toContain(slug);
  await removePost(page, id);
}

test('an editor publishes from Posts without access to Structure', async ({ page }) => {
  resetLimits();
  const account = createAdmin('blog-editor');
  const title = 'Editorial post ' + RUN;
  const slug = 'editorial-post-' + RUN;
  let id: string | undefined;
  // The structure names the address of the Blog; the editor of this journey must not read it.
  const administrator = createAdmin('blog-structure');
  const structure = await apiSession(administrator);
  let hideAgain: (() => Promise<void>) | undefined;
  try {
    hideAgain = await showBlog({ request: structure }, API);
    const listing = await blogAddress({ request: structure }, FIRST_LOCALE, API);
    sql('UPDATE app_user SET profiles = ? WHERE email = ?', '["ROLE_EDITORIAL"]', account.email);
    await joinApps(page);
    await signIn(page, account);
    expect((await page.request.get(new URL('../api/admin/pages', REAL_ADMIN).href)).status()).toBe(
      403,
    );
    await page.goto(new URL('content', REAL_ADMIN).href);
    await createContent(page, 'post');
    await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill(title);
    await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill(slug);
    await page
      .getByLabel(adminText('admin.blog.excerpt'), { exact: true })
      .fill('An editorial story.');
    await page
      .getByLabel(adminText('admin.blog.body'), { exact: true })
      .fill('Published by an editor.');
    await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    id = new URL(page.url()).pathname.split('/').at(-1);
    await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
    await page
      .locator('bx-publish-dialog dialog[open]')
      .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
      .click();
    await expect(
      page.getByRole('link', { name: adminText('admin.pages.area.openPost') }),
    ).toHaveAttribute('href', `${listing}/${slug}`);
    await gotoHydrated(page, listing);
    await page.getByRole('link', { name: title, exact: true }).click();
    await expect(page.locator('main h1')).toHaveText(title);
  } finally {
    try {
      if (id) await removeJourneyPost(page, id, slug);
      await hideAgain?.();
    } finally {
      await structure.dispose();
      sql('DELETE FROM app_user WHERE email IN (?, ?)', account.email, administrator.email);
    }
  }
});

test('home to Blog, teaser topic, topic view and All; an empty topic in another listing is 404', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  test.setTimeout(90_000);
  execFileSync(join(ROOT, 'bin', 'fixtures.sh'), ['--native', 'demo', '--force']);
  resetLimits();
  const account = createAdmin('public-topics');
  let fixture: Awaited<ReturnType<typeof taggedBlogPosts>> | undefined;
  try {
    await signIn(page, account);
    fixture = await taggedBlogPosts(page, RUN);
    const listing = await blogAddress(page, 'en');
    const ids = fixture.placements
      .flatMap(owned => (owned.page.contentId ? [owned.page.contentId] : []))
      .sort()
      .reverse();
    expect(ids).toHaveLength(3);
    // Keep the new posts on the demo's first page and give all three the exact same instant.
    sql('UPDATE blog_post SET published_at = CURRENT_TIMESTAMP WHERE id IN (?, ?, ?)', ...ids);
    for (const [index, id] of ids.entries()) {
      sql('UPDATE blog_post SET updated_at = ? WHERE id = ?', `2026-02-0${index + 1} 00:00:00`, id);
    }
    await page.goto(
      new URL('content/posts?q=' + encodeURIComponent('Topic journey ' + RUN), REAL_ADMIN).href,
    );
    const titles = page.locator(
      'bx-admin-content tbody tr:visible a.title, bx-admin-content ul.cards > li:visible a.title',
    );
    const expectedTitles = ids.map(
      id => fixture?.placements.find(owned => owned.page.contentId === id)?.page.labels.en ?? '',
    );
    await expect(titles).toHaveText(expectedTitles);
    await page.reload();
    await expect(titles).toHaveText(expectedTitles);
    await page.getByRole('columnheader', { name: 'Changed' }).getByRole('button').click();
    await expect(page).toHaveURL(/sort=changed/);
    await page.reload();
    await expect(page).toHaveURL(/sort=changed/);

    await gotoHydrated(page, '/en');
    // the visitor's path from the start page is the site navigation (the presentation page promises no optional module)
    await page.getByRole('banner').getByRole('link', { name: 'Blog', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Blog');
    const teaser = page.locator('.post-card').filter({ hasText: `Topic journey ${RUN} 1` });
    const topic = teaser.getByRole('link', { name: fixture.name, exact: true });
    await topic.focus();
    await expect(topic).toBeFocused();
    await topic.press('Enter');
    await expect(page).toHaveURL(`${listing}/tag/${fixture.slug}`);
    await expect(page.locator('main h1')).toHaveText(fixture.name);
    await expect(page.locator('.post-card')).toHaveCount(3);
    const atom = await request.get(`${listing}/feed.xml`);
    expect(atom.status()).toBe(200);
    const xml = await atom.text();
    const positions = ids.map(id =>
      xml.indexOf(
        'urn:uuid:' + fixture?.placements.find(owned => owned.page.contentId === id)?.page.id,
      ),
    );
    expect(positions.every(position => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    const emptyFeed = await request.get(fixture.emptyListing + '/feed.xml');
    expect(emptyFeed.status()).toBe(200);
    expect(await emptyFeed.text()).not.toContain('Topic journey ' + RUN);

    await expect(page.locator('.listing-controls a[aria-current="page"]')).toHaveAccessibleName(
      `${fixture.name}, posts: 3`,
    );
    await page.addInitScript(() => {
      if (window.innerWidth >= 400) return;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [sheet];
    });
    for (const width of [320, 390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoHydrated(page, `${listing}/tag/${fixture.slug}`);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await expect(page.locator('.listing-controls a[aria-current="page"] .label')).toHaveAttribute(
        'title',
        fixture.name,
      );
    }
    await page
      .getByRole('navigation', { name: 'Filter posts by topic' })
      .getByRole('link', { name: 'All', exact: true })
      .click();
    await expect(page).toHaveURL(listing);
    await page.goBack();
    await expect(page).toHaveURL(`${listing}/tag/${fixture.slug}`);
    // The ordinary News listing exists, but contains none of these explicitly placed Blog posts.
    expect((await request.get(fixture.emptyListing)).status()).toBe(200);
    expect((await request.get(`${fixture.emptyListing}/tag/${fixture.slug}`)).status()).toBe(404);
  } finally {
    if (fixture) await removePlacedPosts(page, fixture.placements);
    sql('DELETE FROM app_user WHERE email = ?', account.email);
  }
});

// Gallery-specific regression: actual picker DOM, real upload/converter, persisted source and public renderer.
test('insert, reopen and reorder a gallery without losing the draft or image metadata', async ({
  page,
  browser,
  blog,
}) => {
  test.setTimeout(150_000);
  resetLimits();
  const account = createAdmin('blog-gallery');
  const title = `Gallery story ${RUN}`;
  const slug = `gallery-story-${RUN}`;
  const assets = blog.media;
  let postId: string | undefined;
  const origin = new URL(REAL_ADMIN).origin;
  const visitor = await browser.newContext();
  try {
    await signIn(page, account);
    await page.goto(new URL('content', REAL_ADMIN).href);
    await createContent(page, 'post');
    await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill(title);
    await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill(slug);

    const source = page.getByLabel(adminText('admin.blog.body'), { exact: true });
    await source.fill('Before the gallery.\n\nAfter the gallery.');
    await source.focus();
    await source.press('ControlOrMeta+A');
    expect(await source.evaluate(element => (element as HTMLTextAreaElement).selectionStart)).toBe(
      0,
    );
    await page
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.chooseGallery'), exact: true })
      .click();
    const picker = page.getByRole('dialog').filter({ has: page.locator('bx-media-browser') });
    await expect(
      picker.getByRole('button', { name: adminText('admin.blog.confirm'), exact: true }),
    ).toBeDisabled();
    await picker
      .getByRole('button', { name: adminText('admin.contact.cancel'), exact: true })
      .click();
    await expect(source).toHaveValue('Before the gallery.\n\nAfter the gallery.');
    await source.focus();
    await source.press('ControlOrMeta+A');
    expect(await source.evaluate(element => (element as HTMLTextAreaElement).selectionStart)).toBe(
      0,
    );
    expect(await source.evaluate(element => (element as HTMLTextAreaElement).selectionEnd)).toBe(
      (await source.inputValue()).length,
    );
    await page
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.chooseGallery'), exact: true })
      .click();
    for (const [index, name] of ['lake', 'forest'].entries()) {
      const uploaded = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/admin/media' &&
          response.request().method() === 'POST',
      );
      await picker.locator('input[type=file]').setInputFiles({
        name: `gallery-${RUN}-${name}.png`,
        mimeType: 'image/png',
        buffer: readFileSync(join(__dirname, '..', 'fixtures', `${name}.png`)),
      });
      const reply = await uploaded;
      expect(reply.status()).toBe(202);
      const asset = (await reply.json()) as { id: string };
      assets.push(asset.id);
      const choice = picker.locator(`[data-media-id="${asset.id}"]`).getByRole('checkbox');
      await expect(choice).toBeEnabled({ timeout: 45_000 });
      // Space operates the real native checkbox; selected state is never fabricated by the harness.
      await choice.focus();
      await choice.press('Space');
      await expect(choice).toBeChecked();
      await expect(picker.locator(`[data-media-id="${asset.id}"] .selection-order`)).toHaveText(
        String(index + 1),
      );
    }
    await picker
      .getByRole('button', { name: adminText('admin.blog.confirm'), exact: true })
      .click();
    const options = page.getByRole('dialog', {
      name: adminText('admin.blog.bodyEditor.galleryOptions'),
      exact: true,
    });
    await expect(options.locator('fieldset')).toHaveCount(2);
    await options
      .locator('fieldset')
      .nth(0)
      .getByLabel(adminText('admin.blog.bodyEditor.alt'), { exact: true })
      .fill('Gallery lake');
    await options
      .locator('fieldset')
      .nth(0)
      .getByLabel(adminText('admin.blog.bodyEditor.caption'), { exact: true })
      .fill('Lake caption');
    await options
      .locator('fieldset')
      .nth(1)
      .getByLabel(adminText('admin.blog.bodyEditor.caption'), { exact: true })
      .fill('Forest caption');
    await options
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.insert'), exact: true })
      .click();
    await expect(source).toBeFocused();
    await expect(source).toHaveValue(/Before the gallery\.\n\nAfter the gallery\.$/);
    await page
      .getByRole('button', {
        name: adminText('admin.blog.bodyEditor.editGallery', { number: 1, count: 2 }),
        exact: true,
      })
      .click();
    await expect(options.locator('fieldset')).toHaveCount(2);
    await expect(
      options
        .locator('fieldset')
        .nth(0)
        .getByLabel(adminText('admin.blog.bodyEditor.alt'), { exact: true }),
    ).toHaveValue('Gallery lake');
    await options
      .locator('fieldset')
      .nth(1)
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.galleryEarlier'), exact: true })
      .click();
    await expect(
      options
        .locator('fieldset')
        .nth(0)
        .getByLabel(adminText('admin.blog.bodyEditor.caption'), { exact: true }),
    ).toHaveValue('Forest caption');
    await options
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.gallerySave'), exact: true })
      .click();
    await expect(options).not.toBeVisible();
    await expect(source).toBeFocused();
    const markdown = await source.inputValue();
    const serialized = /```bx-gallery\n([^\n]+)\n```/.exec(markdown)?.[1];
    const gallery = JSON.parse(serialized ?? '') as {
      items: { id: string; caption: string; alt?: string }[];
    };
    expect(gallery.items.map(item => item.id)).toEqual([...assets].reverse());
    expect(gallery.items[1]?.alt).toBe('Gallery lake');
    await page
      .getByRole('button', { name: adminText('admin.pages.area.preview'), exact: true })
      .click();
    await expect(page.locator('.preview .bx-post-gallery figcaption')).toHaveText([
      'Forest caption',
      'Lake caption',
    ]);
    // the preview is a modal overlay: return to the editor before the next step
    await page
      .getByRole('button', { name: adminText('admin.blog.bodyEditor.backToEditing'), exact: true })
      .click();
    // Fixture compatibility across P7a landing: both known DTO contracts run the complete gallery assertions.
    // The separate media-release suite owns strict protected-default security acceptance without this dispatch.
    for (const id of assets) {
      const current = await page.request.get(`${origin}/api/admin/media/${id}`);
      expect(current.status()).toBe(200);
      const asset = (await current.json()) as {
        version: number;
        releaseState?: string;
        releaseRevision?: number;
        publicUrl?: string | null;
        variants: { url: string }[];
      };
      if ('releaseState' in asset || 'releaseRevision' in asset || 'publicUrl' in asset) {
        expect(asset.releaseState).toBe('protected');
        expect(asset.releaseRevision).toEqual(expect.any(Number));
        expect(asset.publicUrl).toBeNull();
        test.info().annotations.push({
          type: 'media-fixture-contract',
          description: 'protected; explicit authorized release',
        });
        // No release writes an alt text (issue 2598): the images were uploaded here, so the journey describes them.
        const described = await page.request.patch(`${origin}/api/admin/media/${id}`, {
          headers: { Origin: origin, 'Content-Type': 'application/merge-patch+json' },
          data: {
            version: asset.version,
            alt: { [FIRST_LOCALE]: 'Gallery image of the journey' },
            caption: { [FIRST_LOCALE]: 'Editorial note for the lake' },
          },
        });
        expect(described.status()).toBe(200);
        const released = await page.request.post(`${origin}/api/admin/media/${id}/release`, {
          headers: { Origin: origin },
          data: {
            version: ((await described.json()) as { version: number }).version,
            released: true,
          },
        });
        expect(released.status()).toBe(200);
        const publicAsset = (await released.json()) as { releaseState: string; publicUrl: string };
        expect(publicAsset.releaseState).toBe('public');
        expect(
          (await visitor.request.get(new URL(publicAsset.publicUrl, origin).href)).status(),
        ).toBe(200);
      } else {
        test.info().annotations.push({
          type: 'media-fixture-contract',
          description: 'legacy ready-only; public bytes verified',
        });
        expect(asset.variants.length).toBeGreaterThan(0);
        expect(
          (await visitor.request.get(new URL(asset.variants[0]?.url ?? '', origin).href)).status(),
        ).toBe(200);
      }
    }
    const teaser = page.locator('[aria-labelledby="blog-image"]');
    await teaser.getByRole('button', { name: adminText('admin.blog.chooseImage') }).click();
    await picker
      .getByRole('searchbox', { name: adminText('media.search'), exact: true })
      .fill(`gallery-${RUN}-lake`);
    await picker
      .locator(`[data-media-id="${assets[0]}"]`)
      .getByRole('button', { name: adminText('media.select'), exact: true })
      .click();
    const caption = teaser.getByLabel(adminText('admin.blog.bodyEditor.caption'), { exact: true });
    await expect(caption).toHaveValue('');
    await teaser
      .getByRole('button', { name: adminText('admin.blog.teaser.copyCaption') })
      .press('Enter');
    await expect(caption).toHaveValue('Editorial note for the lake');
    await caption.fill('Lake at dawn');
    await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    postId = new URL(page.url()).pathname.split('/').at(-1);
    if (!postId) throw new Error('Saved gallery content is missing.');
    await blog.place(postId, slug, title);
    const article = `${await blogAddress(page)}/${slug}`;
    await page.reload();
    await openLanguageTab(page);
    await expect(source).toHaveValue(markdown);
    await expect(caption).toHaveValue('Lake at dawn');
    await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
    await page
      .locator('bx-publish-dialog dialog[open]')
      .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
      .click();
    await expect(
      page
        .getByRole('region', { name: adminText('admin.blog.publication'), exact: true })
        .locator('bx-badge'),
    ).toHaveText(adminText('admin.blog.published'));
    const website = await visitor.newPage();
    const publicOrigin = process.env['E2E_BASE_URL'] ?? 'http://localhost:10252';
    expect((await gotoHydrated(website, publicOrigin + article))?.status()).toBe(200);
    await expect(website.locator('bx-page-head figcaption')).toHaveText('Lake at dawn');
    expect(await website.content()).not.toContain('Editorial note for the lake');
    await expect(website.locator('.bx-post-gallery figcaption')).toHaveText([
      'Forest caption',
      'Lake caption',
    ]);
    for (const image of await website.locator('.bx-post-gallery img').all()) {
      await expect(image).toHaveAttribute('loading', 'lazy');
      await expect(image).toHaveAttribute('srcset', /\d+w/);
      await expect(image).toHaveAttribute('sizes', /vw/);
      await expect(image).toHaveAttribute('width', /^[1-9]\d*$/);
      await expect(image).toHaveAttribute('height', /^[1-9]\d*$/);
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
    }
  } finally {
    await visitor.close();
    // The fixture removes the placed post, then its two pictures and the account last, also after a failure.
    blog.deleteAccount = account.email;
  }
});
