import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { type MediaAsset, type MediaPage } from '../../libs/core/contexts/media/api/admin/media';
import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/browser';
import { expectAdminFrame, VIEWPORT_HEIGHT } from '../helpers/layout';
import { uniqueMediaImage } from '../helpers/media-image';
import { resetLimits, sql } from '../helpers/native';
import { createAdmin, REAL_ADMIN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE, SITE_DEFAULT_LOCALE } from '../helpers/site-languages';

const evidence = process.env['VIEWER_EVIDENCE_DIR'];
test.use({
  trace: evidence ? 'off' : 'retain-on-failure',
  video: evidence ? 'off' : 'retain-on-failure',
});

test('Media viewer follows real filtered pages and preserves selection, focus, dirty edits and authorized bytes', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  resetLimits();
  const account = createAdmin('media-viewer');
  const origin = new URL(REAL_ADMIN).origin;
  const ids: string[] = [];
  const steps: string[] = [];
  const frames: string[] = [];
  const measurements: Record<string, unknown>[] = [];
  if (evidence) mkdirSync(evidence, { recursive: true });
  const api = async <T>(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    data?: Record<string, unknown>,
    status = 200,
  ): Promise<T> => {
    const reply = await page.request[method](`${origin}/api/admin/${path}`, {
      headers: {
        Origin: origin,
        'Content-Type': method === 'patch' ? 'application/merge-patch+json' : 'application/json',
      },
      ...(data ? { data } : {}),
    });
    expect(reply.status(), await reply.text()).toBe(status);
    return status === 204 ? (undefined as T) : ((await reply.json()) as T);
  };
  try {
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await signIn(page, account);
    const prefix = `Viewer-${Date.now()}`;
    for (let number = 1; number <= 24; number++) {
      const large = number === 20;
      const reply = await page.request.post(`${origin}/api/admin/media`, {
        headers: { Origin: origin, 'X-Requested-With': 'XMLHttpRequest' },
        multipart: {
          file: {
            name: `${prefix}-${String(number).padStart(2, '0')}.png`,
            mimeType: 'image/png',
            buffer: large ? uniqueMediaImage(2400, 800) : uniqueMediaImage(),
          },
        },
      });
      expect(reply.status(), await reply.text()).toBe(202);
      ids.push(((await reply.json()) as MediaAsset).id);
    }
    await expect
      .poll(
        async () =>
          (
            await api<MediaPage>('get', `media?scope=all&folder=root&q=${prefix}&limit=96`)
          ).items.filter(item => item.status === 'ready').length,
        { timeout: 90_000 },
      )
      .toBe(24);
    // The viewer's first-language metadata fixtures must be authored even when uploads default to another project language.
    for (const [index, id] of ids.entries()) {
      const item = await api<MediaAsset>('get', `media/${id}`);
      const label = `${prefix.replaceAll('-', ' ')} ${String(index + 1).padStart(2, '0')}`;
      await api<MediaAsset>('patch', `media/${id}`, {
        version: item.version,
        title: { ...item.title, [FIRST_LOCALE]: label },
        alt: { ...item.alt, [FIRST_LOCALE]: label },
      });
    }
    await page.goto(new URL('media', REAL_ADMIN).href);
    const library = page.locator('bx-media-browser');
    const pagination = library.getByRole('navigation', {
      name: adminText('admin.nav.pages'),
      exact: true,
      includeHidden: true,
    });
    const filtered = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/admin/media' &&
        url.searchParams.get('q') === prefix &&
        url.searchParams.get('sort') === 'name' &&
        url.searchParams.get('order') === 'asc'
      );
    });
    await library.getByLabel(adminText('media.sortBy'), { exact: true }).selectOption('name');
    await library.getByLabel(adminText('media.direction'), { exact: true }).selectOption('asc');
    await library
      .getByRole('searchbox', { name: adminText('media.search'), exact: true })
      .fill(prefix);
    expect((await filtered).status()).toBe(200);
    await expect(library.locator('.asset')).toHaveCount(20);
    const selected = library.locator(`[data-media-id="${ids[0]}"]`).getByRole('checkbox');
    await selected.check();
    const hero = ids[19];
    if (!hero) throw new Error('Missing real page-boundary fixture');
    const row = library.locator(`[data-media-id="${hero}"]`);
    const opener = row.locator('.image-title');
    await opener.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => scrollY);
    await opener.click();
    const viewer = page.locator('bx-media-viewer');
    await expect(viewer.locator('section[role=dialog]')).toBeVisible();
    await expect(viewer.locator('footer [role=status]')).toContainText(
      adminText('media.viewer.position', { position: 20, total: 24 }),
    );
    const pageTwo = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/admin/media' &&
        url.searchParams.get('q') === prefix &&
        url.searchParams.get('page') === '2'
      );
    });
    await viewer
      .getByRole('button', { name: adminText('media.viewer.details'), exact: true })
      .click();
    let releasePage: () => void = () => undefined;
    let pageReady: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      releasePage = resolve;
    });
    const ready = new Promise<void>(resolve => {
      pageReady = resolve;
    });
    const pageRoute = '**/api/admin/media?**';
    await page.route(pageRoute, async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('page') !== '2' || url.searchParams.get('q') !== prefix) {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      pageReady();
      await held;
      await route.fulfill({ response });
    });
    await viewer.getByRole('button', { name: adminText('media.viewer.next'), exact: true }).click();
    await ready;
    const lateTitle = viewer
      .locator('bx-media-detail')
      .getByLabel(adminText('media.fieldTitle'), { exact: true });
    await lateTitle.fill('Typed while neighboring page loads');
    releasePage();
    expect((await pageTwo).status()).toBe(200);
    const lateGuard = viewer.getByRole('dialog', { name: adminText('media.unsaved'), exact: true });
    await expect(lateGuard).toBeVisible();
    await lateGuard.getByRole('button', { name: adminText('media.cancel'), exact: true }).click();
    await expect(lateTitle).toHaveValue('Typed while neighboring page loads');
    await expect(viewer.locator('footer [role=status]')).toContainText(
      adminText('media.viewer.position', { position: 20, total: 24 }),
    );
    await page.unroute(pageRoute);
    await viewer.getByRole('button', { name: adminText('media.viewer.next'), exact: true }).click();
    await lateGuard.getByRole('button', { name: adminText('media.discard'), exact: true }).click();
    await expect(lateGuard).not.toBeVisible();
    await viewer
      .locator('.header-actions')
      .getByRole('button', { name: adminText('media.viewer.hideDetails'), exact: true })
      .click();
    steps.push(
      'A real neighboring-page response is held while a new inspector draft is typed. Applying the response asks once; Cancel retains the draft/current image, and a later single confirmed discard advances.',
    );
    await expect(viewer.locator('footer [role=status]')).toContainText(
      adminText('media.viewer.position', { position: 21, total: 24 }),
    );
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 21`,
    );
    await page.keyboard.press('ArrowRight');
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 22`,
    );
    await page.keyboard.press('ArrowLeft');
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 21`,
    );
    await viewer
      .getByRole('button', { name: adminText('media.viewer.previous'), exact: true })
      .click();
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 20`,
    );
    await expect(selected).toBeChecked();
    await expect(
      pagination.getByRole('link', {
        name: adminText('pagination.page', { number: 1 }),
        exact: true,
        includeHidden: true,
      }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      pagination.getByText(adminText('pagination.pageStatus', { page: 1, pages: 2 }), {
        exact: true,
      }),
    ).toHaveText(adminText('pagination.pageStatus', { page: 1, pages: 2 }));
    await viewer
      .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
      .click();
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0);
    await expect(selected).toBeChecked();
    steps.push(
      'Real query/order follows page1 item20 → page2 item21 → item22 → item21 → page1 item20. Closing restores the exact title trigger, collection page, selection and scroll.',
    );
    await opener.click();
    await expect(viewer.locator('.viewer-image')).toBeVisible();
    await expect
      .poll(() =>
        viewer
          .locator('.viewer-image')
          .evaluate(
            image =>
              (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0,
          ),
      )
      .toBe(true);
    const bitmap = await viewer.locator('.viewer-image').evaluate(async image => {
      const element = image as HTMLImageElement;
      const response = await fetch(element.currentSrc);
      const decoded = await createImageBitmap(await response.blob());
      const box = image.getBoundingClientRect();
      return {
        currentSrc: element.currentSrc,
        decodedWidth: decoded.width,
        decodedHeight: decoded.height,
        renderedWidth: box.width,
        renderedHeight: box.height,
      };
    });
    expect(bitmap.decodedWidth).toBe(1600);
    expect(bitmap.renderedWidth).toBeLessThanOrEqual(bitmap.decodedWidth);
    expect(bitmap.renderedHeight).toBeLessThanOrEqual(bitmap.decodedHeight);
    measurements.push(bitmap);
    const capture = async (name: string): Promise<void> => {
      if (!evidence) return;
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const file = `${name}.png`;
      await page.screenshot({
        path: join(evidence, file),
        animations: 'disabled',
      });
      frames.push(file);
    };
    await viewer
      .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
      .click();
    await expect(viewer).toHaveCount(0);
    const generatedUrl = bitmap.currentSrc;
    let badPreview = true;
    await page.route(generatedUrl, route =>
      badPreview
        ? route.fulfill({
            status: 200,
            contentType: 'image/webp',
            body: Buffer.from('Deliberate decode failure'),
          })
        : route.continue(),
    );
    await opener.click();
    await expect(
      viewer.getByText(adminText('media.viewer.imageFailed'), { exact: true }),
    ).toBeVisible();
    await capture('viewer-image-error-1440-light');
    badPreview = false;
    await viewer.getByRole('button', { name: adminText('media.retry'), exact: true }).click();
    await expect(viewer.locator('.viewer-image')).toBeVisible();
    steps.push(
      'One deliberate malformed generated-preview response shows a readable error; Retry loads the real authorized derivative. No original fallback is used.',
    );
    for (const width of [1440, 390])
      for (const scheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        await page.emulateMedia({ colorScheme: scheme });
        await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
        await expect(viewer.locator('.viewer-image')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await capture(`viewer-${width}-${scheme}`);
      }
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.context().addCookies([{ name: 'bx_scheme', value: 'light', url: REAL_ADMIN }]);
    await viewer
      .getByRole('button', { name: adminText('media.viewer.details'), exact: true })
      .click();
    const inspector = viewer.locator('.inspector');
    await expect(inspector).toBeVisible();
    await expect(inspector.locator('img')).toHaveCount(0);
    await capture('viewer-inspector-1440-light');
    if (evidence)
      writeFileSync(
        join(evidence, 'early-result.json'),
        JSON.stringify({ steps, frames, measurements, synthetic: true }, null, 2),
      );
    const title = inspector.getByLabel(adminText('media.fieldTitle'), { exact: true });
    // Name sorting uses the project's default title; edit it as well as the first-language display title.
    if (SITE_DEFAULT_LOCALE !== FIRST_LOCALE) {
      await inspector
        .getByLabel(adminText('media.language'), { exact: true })
        .selectOption(SITE_DEFAULT_LOCALE);
      await title.fill('A revised studio image');
      await inspector
        .getByLabel(adminText('media.language'), { exact: true })
        .selectOption(FIRST_LOCALE);
    }
    await title.fill('A revised studio image');
    await title.press('ArrowLeft');
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 20`,
    );
    await page.setViewportSize({ width: 390, height: VIEWPORT_HEIGHT });
    await title.press('Escape');
    const unsaved = page.getByRole('dialog', { name: adminText('media.unsaved'), exact: true });
    await expect(unsaved).toBeVisible();
    await capture('viewer-dirty-390-light');
    await unsaved.getByRole('button', { name: adminText('media.cancel'), exact: true }).click();
    await expect(unsaved).toBeHidden();
    await expect(title).toHaveValue('A revised studio image');
    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await expect
      .poll(() =>
        viewer.locator('section.viewer').evaluate(element => element.getBoundingClientRect().left),
      )
      .toBeGreaterThan(0);
    await viewer.locator('.viewer-backdrop').click({ position: { x: 2, y: 2 } });
    await expect(unsaved).toBeVisible();
    await unsaved.getByRole('button', { name: adminText('media.cancel'), exact: true }).click();
    await expect(unsaved).toBeHidden();
    const before = await api<MediaAsset>('get', `media/${hero}`);
    await api<MediaAsset>('patch', `media/${hero}`, {
      version: before.version,
      caption: { [FIRST_LOCALE]: 'A concurrent caption survives.' },
    });
    await inspector.getByRole('button', { name: adminText('media.save'), exact: true }).click();
    await expect(inspector.getByRole('alert')).toContainText(adminText('media.error.conflict'));
    await expect(title).toHaveValue('A revised studio image');
    await inspector.getByRole('button', { name: adminText('media.reapply'), exact: true }).click();
    await expect(
      inspector.getByRole('button', { name: adminText('media.save'), exact: true }),
    ).toBeDisabled();
    await expect(viewer.locator('.viewer-header h2')).toHaveText('A revised studio image');
    await expect(viewer.locator('.viewer-image')).toBeVisible();
    const saved = await api<MediaAsset>('get', `media/${hero}`);
    expect(saved.caption?.[FIRST_LOCALE]).toBe('A concurrent caption survives.');
    expect(saved.title[FIRST_LOCALE]).toBe('A revised studio image');
    expect(saved.title[SITE_DEFAULT_LOCALE]).toBe('A revised studio image');
    // the viewer goes on after a save without asking for the list again (issue 2818)
    await expect(
      viewer.getByRole('button', { name: adminText('media.retry'), exact: true }),
    ).toBeHidden();
    await expect(viewer.locator('footer [role=status]')).toContainText(
      adminText('media.viewer.position', { position: 1, total: 24 }),
    );
    await expect(viewer.locator('.viewer-header h2')).toHaveText('A revised studio image');
    await page.setViewportSize({ width: 390, height: VIEWPORT_HEIGHT });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.context().addCookies([{ name: 'bx_scheme', value: 'dark', url: REAL_ADMIN }]);
    await capture('viewer-inspector-390-dark');
    await title.fill('Deliberately discarded');
    await viewer.getByRole('button', { name: adminText('media.viewer.next'), exact: true }).click();
    await expect(unsaved).toBeVisible();
    await unsaved.getByRole('button', { name: adminText('media.discard'), exact: true }).click();
    await expect(viewer.locator('.viewer-header h2')).toHaveText(
      `${prefix.replaceAll('-', ' ')} 01`,
    );
    await expect(inspector.getByLabel(adminText('media.fieldTitle'), { exact: true })).toHaveValue(
      `${prefix.replaceAll('-', ' ')} 01`,
    );
    await viewer
      .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
      .click();
    await expect(viewer).toHaveCount(0);
    await expect(selected).toBeChecked();
    await expect(
      pagination.getByRole('link', {
        name: adminText('pagination.page', { number: 1 }),
        exact: true,
        includeHidden: true,
      }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      pagination.getByText(adminText('pagination.pageStatus', { page: 1, pages: 2 }), {
        exact: true,
      }),
    ).toHaveText(adminText('pagination.pageStatus', { page: 1, pages: 2 }));
    for (const width of [390, 1024, 1440, 3840]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await expectAdminFrame(page, '/admin/media after viewer with real pagination');
    }
    steps.push(
      'Inspector reuses real dirty Escape/backdrop cancellation, stale-version reapply, caption preservation, explicit reordered-result reload and deliberate discard before changing image. Mobile inspector remains reachable.',
    );
    const guest = await browser.newContext();
    if (saved.originalUrl === null)
      throw new Error('Active asset must expose its authenticated original');
    const denied = await guest.request.get(new URL(saved.originalUrl, origin).href);
    expect(denied.status()).toBe(401);
    expect((await guest.request.get(String(bitmap.currentSrc))).status()).toBe(401);
    await guest.close();
    steps.push(
      'The protected original remains unauthorized for a guest; viewer used only generated preview bytes.',
    );
    if (evidence)
      writeFileSync(
        join(evidence, 'result.json'),
        JSON.stringify(
          {
            sourceHead: process.env['VIEWER_SOURCE_HEAD'] ?? null,
            steps,
            frames,
            measurements,
            synthetic: true,
          },
          null,
          2,
        ),
      );
  } finally {
    for (const id of ids) {
      const response = await page.request.get(`${origin}/api/admin/media/${id}`);
      if (!response.ok()) continue;
      let item = (await response.json()) as MediaAsset;
      const usage = await api<{ revision: string }>('get', `media/${id}/usages`);
      if (!item.trashed) {
        await api('post', `media/${id}/trash`, {
          version: item.version,
          confirm: true,
          usageRevision: usage.revision,
        });
        item = await api<MediaAsset>('get', `media/${id}`);
      }
      await api<void>(
        'delete',
        `media/${id}?version=${item.version}&confirm=true&usageRevision=${usage.revision}`,
        undefined,
        204,
      );
    }
    sql('DELETE FROM app_user WHERE email = ?', account.email);
  }
});
