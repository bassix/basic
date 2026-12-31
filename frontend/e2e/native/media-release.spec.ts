/// <reference types="node" />
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { expect, type Page, request } from '@playwright/test';

import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { adminText, labelPattern } from '../helpers/admin-text';
import { mediaTest as test } from '../helpers/blog-fixture';
import { CreationJournal } from '../helpers/creation-journal';
import { uniqueMediaImage } from '../helpers/media-image';
import { qaAccount, signInQa } from '../helpers/qa-account';
import { ADMIN_ORIGIN, createAdmin, REAL_ADMIN, RUN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

const evidence = process.env['UX_EVIDENCE_DIR'];
const scenarios = evidence
  ? [390, 1440].flatMap(width => (['light', 'dark'] as const).map(scheme => ({ width, scheme })))
  : [{ width: 1440, scheme: 'light' as const }];
const checksum = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const apiUrl = (path: string): string => new URL(path, REAL_ADMIN).href;

test.use({
  journal: new CreationJournal(ADMIN_ORIGIN),
  trace: evidence ? 'off' : 'retain-on-failure',
  video: 'off',
});
test.describe.configure({ mode: 'serial' });

async function capture(page: Page, name: string, action: string): Promise<void> {
  if (!evidence) return;
  const directory = resolve(evidence);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, `${name}.png`),
    animations: 'disabled',
    mask: [page.locator('input[type=email], input[type=password], bx-menu-button.user')],
  });
  appendFileSync(join(directory, 'release-steps.md'), `${name} | ${action}\n`);
}

for (const { width, scheme } of scenarios) {
  test(`protected image release and revocation at ${width}px in ${scheme}`, async ({
    page,
    journal,
  }) => {
    if (!journal) throw new Error('Missing upload journal.');
    test.setTimeout(180_000);
    const suffix = `${RUN}-${width}-${scheme}`;
    const title = `Release preview ${suffix}`;
    const source = uniqueMediaImage();
    const account = evidence ? qaAccount() : createAdmin(`release-${width}-${scheme}`);
    const anonymous = await request.newContext();
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
    try {
      if (evidence) await signInQa(page, account);
      else await signIn(page, account);
      const me = await page.request.get(apiUrl('/api/me'));
      expect(me.status()).toBe(200);
      expect((await me.json()) as object).toMatchObject({
        permissions: expect.arrayContaining(['media.read', 'media.upload', 'media.publish']),
      });
      await page.goto(new URL('media', REAL_ADMIN).href);
      const uploaded = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/admin/media' &&
          response.request().method() === 'POST',
      );
      await page.locator('bx-media-upload input[type=file]').setInputFiles({
        name: `${title}.png`,
        mimeType: 'image/png',
        buffer: source,
      });
      const upload = await uploaded;
      expect(upload.status()).toBe(202);
      const queued = (await upload.json()) as MediaAsset;
      journal.requireOwned('image', queued.id);
      expect(queued).toMatchObject({
        releaseState: 'protected',
        releaseRevision: 0,
        publicUrl: null,
      });
      await expect
        .poll(
          async () => {
            const answer = await page.request.get(apiUrl(`/api/admin/media/${queued.id}`));
            return ((await answer.json()) as MediaAsset).status;
          },
          { timeout: 60_000 },
        )
        .toBe('ready');
      const fresh = await page.request.get(apiUrl(`/api/admin/media/${queued.id}`));
      const asset = (await fresh.json()) as MediaAsset;
      expect(asset.publicUrl).toBeNull();
      const preview = asset.variants[0]?.url;
      expect(preview).toMatch(/^\/api\/admin\/media\/[^/]+\/preview\/v2-[a-f0-9]{64}\/\d+\.webp$/);
      if (!preview) throw new Error('Ready image has no private preview');
      const legacy = preview.replace('/api/admin/media/', '/media/').replace('/preview/', '/');
      const before = await anonymous.get(apiUrl(legacy), { headers: { Range: 'bytes=0-3' } });
      expect(before.status()).toBe(404);
      expect(before.headers()['cache-control']).toContain('no-store');
      expect(before.headers()['content-range']).toBeUndefined();
      const privatePreview = await page.request.get(apiUrl(preview));
      expect(privatePreview.status()).toBe(200);
      expect(privatePreview.headers()['cache-control']).toContain('no-store');
      await expect(page.locator('bx-media-upload-dock .queue-summary')).toHaveText(
        adminText('media.dock.summary', { done: 1, total: 1 }),
        {
          timeout: 60_000,
        },
      );
      await expect(page.locator(`li[data-media-id="${queued.id}"] img`)).toBeVisible();
      await page
        .locator(`li[data-media-id="${queued.id}"]`)
        .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
        .click();
      const detail = page.locator('bx-media-detail');
      await expect(
        detail.getByText(adminText('media.protectedPreview'), { exact: true }),
      ).toBeVisible();
      const viewerImage = page.locator('bx-media-viewer .viewer-image');
      await expect(viewerImage).toBeVisible();
      await expect(viewerImage).toHaveAttribute('src', /^\/api\/admin\/media\/[^/]+\/preview\/v2-/);
      await expect
        .poll(() =>
          viewerImage.evaluate(node => node instanceof HTMLImageElement && node.naturalWidth > 0),
        )
        .toBe(true);
      await expect(
        detail.getByRole('button', { name: adminText('media.copyPublicUrl'), exact: true }),
      ).toHaveCount(0);
      await capture(
        page,
        `protected-${suffix}`,
        'Upload converted; private thumbnail visible and no public copy action.',
      );

      // The authenticated editor uses a distinct preview port and the same media-block parser.
      await page
        .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
        .click();
      await page.goto(new URL('blog/new', REAL_ADMIN).href);
      const body = page.locator('bx-blog-body-editor');
      await body
        .locator('textarea')
        .fill(`\`\`\`bx-image\n${JSON.stringify({ id: queued.id, align: 'full' })}\n\`\`\``);
      await body
        .getByRole('button', { name: adminText('admin.blog.bodyEditor.preview'), exact: true })
        .click();
      await expect(body.locator('.preview img')).toBeVisible();
      await expect(body.locator('.preview img')).toHaveAttribute('src', /\/api\/admin\/media\//);
      await body.locator('.preview img').scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          body.locator('.preview img').evaluate(node => (node as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await capture(
        page,
        `draft-preview-${suffix}`,
        'Protected image renders in the authorized unsaved Blog preview.',
      );
      await page
        .getByRole('button', {
          name: adminText('admin.blog.bodyEditor.backToEditing'),
          exact: true,
        })
        .click();
      // This synthetic unsaved preview is intentionally discarded; no post is published or stored.
      page.once('dialog', dialog => dialog.accept());
      await page.goto(new URL('media', REAL_ADMIN).href);
      await page
        .locator(`li[data-media-id="${queued.id}"]`)
        .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
        .click();
      await detail
        .getByLabel(adminText('media.fieldTitle'), { exact: true })
        .fill(`${title} saved`);
      await detail
        .getByLabel(adminText('media.alt'), { exact: true })
        .fill('Lake with trees along the shore');
      await expect(
        detail.getByRole('button', { name: adminText('media.releasePreview'), exact: true }),
      ).toBeDisabled();
      await detail.getByRole('button', { name: adminText('media.save'), exact: true }).click();
      await expect(
        detail.getByRole('button', { name: adminText('media.save'), exact: true }),
      ).toBeDisabled();
      await expect(
        detail.getByRole('button', { name: adminText('media.releasePreview'), exact: true }),
      ).toBeEnabled();
      const afterSave = (await (
        await page.request.get(apiUrl(`/api/admin/media/${queued.id}`))
      ).json()) as MediaAsset;
      expect(afterSave.publicUrl).toBeNull();
      expect(afterSave.alt[FIRST_LOCALE]).toBe('Lake with trees along the shore');
      // A real independent metadata mutation makes the open detail version stale.
      const concurrent = await journal.create(
        page.request.patch(apiUrl(`/api/admin/media/${queued.id}`), {
          headers: { Origin: ADMIN_ORIGIN, 'Content-Type': 'application/merge-patch+json' },
          data: {
            version: afterSave.version,
            caption: { [FIRST_LOCALE]: 'Synthetic concurrent edit' },
          },
        }),
        { version: afterSave.version },
      );
      expect(concurrent.status()).toBe(200);
      const conflicting = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/admin/media/bulk-release' &&
          response.request().method() === 'POST',
      );
      await detail
        .getByRole('button', { name: adminText('media.releasePreview'), exact: true })
        .click();
      const refusal = await conflicting;
      expect(refusal.status()).toBe(200);
      expect(await refusal.json()).toMatchObject({
        results: [{ id: queued.id, status: 'failed', code: 'version_conflict' }],
      });
      await expect(
        detail.getByText(adminText('media.releaseConflictHelp'), { exact: false }),
      ).toBeVisible();
      await capture(
        page,
        `release-conflict-${suffix}`,
        'Stale release is rejected; explicit reload and retry are offered.',
      );
      await detail
        .getByRole('button', { name: adminText('media.reloadAccess'), exact: true })
        .click();
      await expect(
        detail.getByRole('button', { name: adminText('media.releasePreview'), exact: true }),
      ).toBeEnabled();
      await detail
        .getByRole('button', { name: adminText('media.releasePreview'), exact: true })
        .click();
      await expect(
        detail.getByText(adminText('media.publicPreview'), { exact: true }),
      ).toBeVisible();
      const released = (await (
        await page.request.get(apiUrl(`/api/admin/media/${queued.id}`))
      ).json()) as MediaAsset;
      // The released address carries the public name in front of the width; the address without one moves there once.
      const named = released.publicUrl ?? '';
      const folder = legacy.slice(0, legacy.lastIndexOf('/') + 1);
      expect(named.startsWith(folder)).toBe(true);
      expect(named.slice(folder.length)).toMatch(/^[a-z0-9][a-z0-9-]{0,79}-\d+\.webp$/);
      expect(named.endsWith('-' + legacy.slice(folder.length))).toBe(true);
      const moved = await anonymous.get(apiUrl(legacy), {
        maxRedirects: 0,
        headers: { Range: 'bytes=0-3' },
      });
      expect(moved.status()).toBe(301);
      expect(moved.headers()['location']).toBe(named);
      expect(moved.headers()['cache-control']).toContain('no-cache');
      expect(moved.headers()['content-range']).toBeUndefined();
      const publicResponse = await anonymous.get(apiUrl(named));
      expect(publicResponse.status()).toBe(200);
      expect(publicResponse.headers()['cache-control']).toContain('must-revalidate');
      expect(checksum(await publicResponse.body())).toBe(checksum(await privatePreview.body()));
      const etag = publicResponse.headers()['etag'];
      expect(etag).toBeDefined();
      await page
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ADMIN_ORIGIN });
      await detail
        .getByRole('button', { name: adminText('media.copyPublicUrl'), exact: true })
        .click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(apiUrl(named));
      await capture(
        page,
        `released-${suffix}`,
        'Explicit release succeeds; the named URL serves the verified preview anonymously and the legacy URL redirects to it.',
      );
      const originalUrl = asset.originalUrl;
      if (originalUrl === null)
        throw new Error('Active asset must expose its authenticated original');
      const original = await page.request.get(apiUrl(originalUrl));
      expect(original.status()).toBe(200);
      expect(original.headers()['content-disposition']).toContain('attachment;');
      expect(checksum(await original.body())).toBe(checksum(source));
      expect((await anonymous.get(apiUrl(originalUrl))).status()).toBe(401);
      const downloading = page.waitForEvent('download');
      await detail
        .getByRole('link', { name: adminText('media.downloadOriginal'), exact: true })
        .click();
      const download = await downloading;
      const downloaded = await download.path();
      if (!downloaded) throw new Error('Original download was not available');
      expect(checksum(readFileSync(downloaded))).toBe(checksum(source));

      await detail
        .getByRole('button', { name: adminText('media.revokePreview'), exact: true })
        .click();
      const confirmation = page.getByRole('dialog', {
        name: adminText('media.revokePreview'),
        exact: true,
      });
      await expect(confirmation).toContainText(adminText('media.revokePreviewHelp'));
      await capture(
        page,
        `revoke-warning-${suffix}`,
        'Revocation warns about linked public content and cached or already transferred bytes.',
      );
      await confirmation
        .getByRole('button', { name: adminText('media.confirmRevoke'), exact: true })
        .click();
      await expect(
        detail.getByText(adminText('media.protectedPreview'), { exact: true }),
      ).toBeVisible();
      await expect(
        detail.getByRole('button', { name: adminText('media.releasePreview'), exact: true }),
      ).toBeFocused();
      for (const address of [named, legacy]) {
        const revoked = await anonymous.get(apiUrl(address), {
          maxRedirects: 0,
          headers: { 'If-None-Match': etag ?? '' },
        });
        expect(revoked.status()).toBe(404);
        expect(revoked.headers()['cache-control']).toContain('no-store');
        expect(revoked.headers()['location']).toBeUndefined();
      }
      expect((await page.request.get(apiUrl(preview))).status()).toBe(200);
      expect(checksum(await (await page.request.get(apiUrl(originalUrl))).body())).toBe(
        checksum(source),
      );
      await expect(
        detail.getByRole('button', { name: adminText('media.copyPublicUrl'), exact: true }),
      ).toHaveCount(0);
      await capture(
        page,
        `revoked-${suffix}`,
        'Anonymous cached revalidation denies; private preview and unchanged original remain available.',
      );
    } finally {
      page.once('dialog', dialog => dialog.accept());
      await page.goto('about:blank');
      // The fixture owns the guarded trash and purge, including on timeout.
      await anonymous.dispose();
    }
  });
}
