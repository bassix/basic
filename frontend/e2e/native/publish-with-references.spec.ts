import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { adminText, labelPattern } from '../helpers/admin-text';
import { mediaTest as test } from '../helpers/blog-fixture';
import { waitForHydration } from '../helpers/browser';
import { CreationJournal } from '../helpers/creation-journal';
import { blogAddress, createContent, openBlogListing } from '../helpers/managed-pages';
import { resetLimits } from '../helpers/native';
import { qaAccount, signInQa } from '../helpers/qa-account';
import {
  ADMIN_ORIGIN,
  createAdmin,
  navigateIn,
  REAL_ADMIN,
  RUN,
  signIn,
} from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

const source = readFileSync(join(__dirname, '../fixtures/lake.png'));
const apiUrl = (path: string): string => new URL(path, REAL_ADMIN).href;
const headers = { Origin: ADMIN_ORIGIN, 'Content-Type': 'application/json' };
const evidence = process.env['UX_EVIDENCE_DIR'];
test.use({
  journal: new CreationJournal(ADMIN_ORIGIN),
  trace: evidence ? 'off' : 'retain-on-failure',
  video: 'off',
});

async function capture(page: Page, name: string): Promise<void> {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({
    path: join(evidence, `1527-${name}.png`),
    fullPage: true,
    mask: [page.locator('input[type=email], input[type=password], bx-menu-button.user')],
  });
}

async function seedImage(
  page: Page,
  journal: CreationJournal | undefined,
  owned: string[],
  name: string,
  alt: string,
): Promise<MediaAsset> {
  if (!journal) throw new Error('Missing upload journal.');
  const upload = await journal.create(
    page.request.post(apiUrl('/api/admin/media'), {
      maxRedirects: 0,
      headers: { Origin: ADMIN_ORIGIN, 'X-Requested-With': 'XMLHttpRequest' },
      multipart: { file: { name: `${name}.png`, mimeType: 'image/png', buffer: source } },
    }),
  );
  expect(upload.status()).toBe(202);
  const queued = (await upload.json()) as MediaAsset;
  journal.requireOwned('image', queued.id);
  owned.push(queued.id);
  await expect
    .poll(
      async () => {
        const response = await page.request.get(apiUrl(`/api/admin/media/${queued.id}`));
        return ((await response.json()) as MediaAsset).status;
      },
      { timeout: 60_000 },
    )
    .toBe('ready');
  const response = await page.request.get(apiUrl(`/api/admin/media/${queued.id}`));
  const item = (await response.json()) as MediaAsset;
  // The upload writes no alt text (issue 2598): the words of a file name are no description.
  expect(item.alt[FIRST_LOCALE]).toBeUndefined();
  const updated = await journal.create(
    page.request.patch(apiUrl(`/api/admin/media/${item.id}`), {
      headers: { ...headers, 'Content-Type': 'application/merge-patch+json' },
      data: {
        version: item.version,
        title: { [FIRST_LOCALE]: name },
        alt: { [FIRST_LOCALE]: alt },
      },
    }),
    { version: item.version },
  );
  expect(updated.status()).toBe(200);
  const saved = (await updated.json()) as MediaAsset;
  expect(saved.releaseState).toBe('protected');
  return saved;
}

test('home to editor: publish two unreleased images together, then see both on the website and released in the library', async ({
  page,
  blog,
  journal,
}) => {
  test.setTimeout(90_000);
  if (!evidence) resetLimits();
  const account = evidence ? qaAccount() : createAdmin('publish-references');
  const title = `Publication with images ${RUN}`;
  const slug = `publication-images-${RUN}`;
  try {
    if (evidence) await signInQa(page, account);
    else await signIn(page, account);
    const teaser = await seedImage(
      page,
      journal,
      blog.media,
      `Teaser ${RUN}`,
      'A lake beside the trees',
    );
    const body = await seedImage(page, journal, blog.media, `Story image ${RUN}`, 'A quiet lake');
    await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.posts'));
    await createContent(page, 'post');
    await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill(title);
    await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill(slug);
    await page
      .getByLabel(adminText('admin.blog.body'), { exact: true })
      .fill('A story with an image.\n\n```bx-image\n' + JSON.stringify({ id: body.id }) + '\n```');
    await page
      .getByRole('button', { name: adminText('admin.blog.chooseImage'), exact: true })
      .click();
    const tile = page.locator(`bx-media-picker li[data-media-id="${teaser.id}"]`);
    await expect(
      tile.getByText(adminText('admin.dashboard.kpi.media.notReleased'), { exact: true }),
    ).toBeVisible();
    await capture(page, 'picker-not-released');
    await tile.getByRole('button', { name: adminText('media.select'), exact: true }).click();
    await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    const id = new URL(page.url()).pathname.split('/').at(-1);
    if (!id) throw new Error('Missing saved post');
    await blog.place(id, slug, title);
    await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
    const dialog = page.getByRole('dialog', {
      name: adminText('admin.pages.area.publication.publishHeading', { title: title }),
      exact: true,
    });
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog).toContainText(`Teaser ${RUN}`);
    await expect(dialog).toContainText(`Story image ${RUN}`);
    // Each row says under which name this publication makes its image public (issue 2596).
    for (const item of [teaser, body]) {
      expect(item.publicName ?? null).toBeNull();
      expect(item.publicNameSuggestion).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      await expect(dialog).toContainText(
        adminText('admin.publishDialog.images.fileName', { name: item.publicNameSuggestion ?? '' }),
      );
    }
    await capture(page, 'dialog-ready');
    await dialog
      .getByRole('button', {
        name: adminText('admin.publishDialog.submit.publish.other', { count: 2 }),
        exact: true,
      })
      .click();
    await expect(page.locator('.editor-toolbar [role=status]')).toHaveText(
      [
        adminText('admin.blog.publishedNotice'),
        adminText('admin.publishDialog.released.other', { count: 2 }),
        adminText('admin.blog.liveWarning'),
      ].join(' '),
    );
    // Follow the public listing to the published post.
    const website = await page.context().newPage();
    await openBlogListing(website, await blogAddress(page));
    await website.getByRole('link', { name: title, exact: true }).click();
    for (const alt of ['A lake beside the trees', 'A quiet lake']) {
      const image = website.getByRole('img', { name: alt, exact: true });
      await expect(image).toBeVisible();
      await expect
        .poll(() =>
          image.evaluate(
            (element: HTMLImageElement) => element.complete && element.naturalWidth > 0,
          ),
        )
        .toBe(true);
    }
    const story = website.getByRole('img', { name: 'A quiet lake', exact: true });
    const address = async (): Promise<string> => {
      await story.scrollIntoViewIfNeeded();
      let src = '';
      await expect
        .poll(async () => {
          src = await story.evaluate((element: HTMLImageElement) => element.currentSrc);
          return src;
        })
        .not.toBe('');
      return new URL(src).pathname;
    };
    const before = await address();
    // The publication named the image as its row said.
    expect(before).toContain(`/${body.publicNameSuggestion ?? ''}-`);
    await page.getByRole('link', { name: adminText('admin.nav.media'), exact: true }).click();
    for (const item of [teaser, body]) {
      await expect(
        page
          .locator(`li[data-media-id="${item.id}"]`)
          .getByText(adminText('media.publicPreview'), { exact: true }),
      ).toBeVisible();
    }
    // An editor renames the released image: the next page view shows the new address and the old one leads to it.
    await page
      .locator(`li[data-media-id="${body.id}"]`)
      .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
      .click();
    const detail = page.locator('bx-media-detail');
    const name = detail.getByLabel(adminText('media.publicName.label'), { exact: true });
    const save = detail.getByRole('button', { name: adminText('media.save'), exact: true });
    await expect(name).toHaveValue(body.publicNameSuggestion ?? '');
    // Ordinary words are typed. The address line shows the name they become at once, so the form does not move
    // when the field is left, and the editor goes from typing straight to a mouse click on Save.
    await name.fill('Quiet Lake');
    await expect(detail.locator('.address-preview code')).toContainText('/quiet-lake-');
    await expect(detail.locator('.address-preview')).toContainText(
      adminText('media.publicName.redirectHelp'),
    );
    await expect(
      detail.getByText(adminText('media.publicName.invalid'), { exact: true }),
    ).toHaveCount(0);
    await capture(page, 'rename-preview');
    await save.click();
    // Leaving the field turned the words into the name, and the first click saved it.
    await expect(save).toBeDisabled();
    await expect(name).toHaveValue('quiet-lake');
    const after = before.replace(/[^/]+(-\d+\.webp)$/, 'quiet-lake$1');
    await expect
      .poll(
        async () => {
          await website.reload();
          // The start of the page writes the delivered text once more and replaces the picture in it (issue 3062).
          await waitForHydration(website);
          return address();
        },
        { timeout: 30_000 },
      )
      .toBe(after);
    await expect
      .poll(() =>
        story.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
      )
      .toBe(true);
    const old = await website.request.get(new URL(before, website.url()).href, {
      maxRedirects: 0,
    });
    expect(old.status()).toBe(301);
    expect(old.headers()['location']).toBe(after);
    expect(old.headers()['cache-control']).toContain('no-cache');
    await website.close();
  } finally {
    if (!evidence) blog.deleteAccount = account.email;
  }
});

test('an image without an alt text is named by the publish dialog and released only once it has one', async ({
  page,
  blog,
  journal,
}) => {
  test.setTimeout(90_000);
  if (!evidence) resetLimits();
  if (!journal) throw new Error('Missing upload journal.');
  const account = evidence ? qaAccount() : createAdmin('publish-alt');
  try {
    if (evidence) await signInQa(page, account);
    else await signIn(page, account);
    const name = `Missing alt ${RUN}`;
    const item = await seedImage(page, journal, blog.media, name, '');
    expect(item.alt[FIRST_LOCALE]).toBe('');
    await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.posts'));
    await createContent(page, 'post');
    await page
      .getByLabel(adminText('admin.blog.title'), { exact: true })
      .fill('Publication with an undescribed image');
    await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill(`missing-alt-${RUN}`);
    await page
      .getByLabel(adminText('admin.blog.body'), { exact: true })
      .fill('```bx-image\n' + JSON.stringify({ id: item.id }) + '\n```');
    await page.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
    const id = new URL(page.url()).pathname.split('/').at(-1);
    if (!id) throw new Error('Missing saved post');
    await blog.place(id, `missing-alt-${RUN}`, 'Publication with an undescribed image');
    await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
    const dialog = page.locator('bx-admin-blog-editor > bx-publish-dialog dialog[open]');
    const primary = dialog.getByRole('button', {
      name: adminText('admin.publishDialog.submit.publish.one', { count: 1 }),
      exact: true,
    });
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await expect(dialog).toContainText(name);
    // No release writes an alt text (issue 2598): the dialog names the image, and nothing is written for it.
    await expect(dialog).toContainText(adminText('admin.publishDialog.images.state.alt_missing'));
    await capture(page, 'dialog-alt-missing');
    const response = await page.request.get(apiUrl(`/api/admin/media/${item.id}`));
    const protectedImage = (await response.json()) as MediaAsset;
    expect(protectedImage.releaseState).toBe('protected');
    expect(protectedImage.alt[FIRST_LOCALE]).toBe('');
    // An editor describes the image; the same publication then releases it with that text.
    const described = await journal.create(
      page.request.patch(apiUrl(`/api/admin/media/${item.id}`), {
        headers: { ...headers, 'Content-Type': 'application/merge-patch+json' },
        data: { version: protectedImage.version, alt: { [FIRST_LOCALE]: 'A lake in the morning' } },
      }),
      { version: protectedImage.version },
    );
    expect(described.status()).toBe(200);
    await page.reload();
    await page.getByRole('button', { name: adminText('admin.blog.publish'), exact: true }).click();
    await expect(primary).toBeEnabled();
    await expect(dialog).not.toContainText(
      adminText('admin.publishDialog.images.state.alt_missing'),
    );
    await primary.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.editor-toolbar [role=status]')).toHaveText(
      [
        adminText('admin.blog.publishedNotice'),
        adminText('admin.publishDialog.released.one', { count: 1 }),
        adminText('admin.blog.liveWarning'),
      ].join(' '),
    );
    const released = await page.request.get(apiUrl(`/api/admin/media/${item.id}`));
    const publishedImage = (await released.json()) as MediaAsset;
    expect(publishedImage.releaseState).toBe('public');
    expect(publishedImage.alt[FIRST_LOCALE]).toBe('A lake in the morning');
  } finally {
    // The fixture removes the picture after the post, and the account last.
    if (!evidence) blog.deleteAccount = account.email;
  }
});
