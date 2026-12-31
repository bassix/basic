import { randomUUID } from 'node:crypto';

import { expect, request } from '@playwright/test';

import type { MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { gotoHydrated } from '../helpers/browser';
import { uniqueMediaImage } from '../helpers/media-image';
import { runConsole, sql } from '../helpers/native';
import {
  enterFromWebsite,
  navigate,
  navigateIn,
  REAL_ADMIN,
  SITE_ORIGIN,
} from '../helpers/real-admin';

import {
  GATE_REQUEST_TIMEOUT_MS,
  gateBrowserAudit,
  MEDIA_PROCESSING_TIMEOUT_MS,
  requireGateMedia,
  withGateAccount,
  withGateFinalizer,
  withGateMediaPublication,
} from './fixtures';
import { gateCase, test } from './test';

gateCase('G7', () => {
  test('G7/G8 One browser upload becomes ready, is selected and published, and decodes as public media', async ({
    gateCleanup,
    page,
    browser,
  }) => {
    const audit = gateBrowserAudit({ '/api/me': 401 }, page.context());
    page.on('console', message => {
      if (message.type() === 'error') audit.console(message.text(), message.location().url);
    });
    page.on('response', response => audit.response(response.url(), response.status()));
    await withGateFinalizer(
      async () => {
        await withGateAccount(
          'ROLE_ADMIN',
          {
            create: email => {
              try {
                return runConsole('app:admin:create', email);
              } catch {
                throw new Error('Gate account console creation failed');
              }
            },
            assign: (email, role) => {
              sql(
                'UPDATE app_user SET profiles = ? WHERE email = ?',
                JSON.stringify([role]),
                email,
              );
            },
            read: email =>
              sql('SELECT status, profiles FROM app_user WHERE email = ?', email).map(row => ({
                status: row['status'],
                profiles: row['profiles'],
              })),
            remove: email => {
              sql('DELETE FROM app_user WHERE email = ?', email);
            },
          },
          async account => {
            await enterFromWebsite(page);
            const login = page.locator('bx-admin-login');
            try {
              await login.locator('input[type="email"]').fill(account.email);
              await login.locator('input[type="password"]').fill(account.password);
              await login.locator('button[type="submit"]').click();
            } catch {
              throw new Error('Gate sign-in form interaction failed');
            }
            await expect(page.locator('main h1')).toHaveText('Dashboard');
            // Memory-only session copy: cleanup requests remain usable after the test page times out.
            const cleanup = await request.newContext({
              timeout: GATE_REQUEST_TIMEOUT_MS,
              storageState: await page.context().storageState(),
            });
            const suffix = randomUUID().replaceAll('-', '');
            const label = 'Gate image ' + suffix;
            const alt = 'A stone bridge over a river ' + suffix;
            const filename = alt + '.png';
            const api = (path: string): string => new URL('/api/admin/' + path, REAL_ADMIN).href;
            await withGateFinalizer(
              async () => {
                await withGateMediaPublication(
                  cleanup,
                  new URL(REAL_ADMIN).origin,
                  SITE_ORIGIN,
                  label,
                  async owned => {
                    owned.filename = filename;
                    await navigate(page, 'Media');
                    const uploaded = page.waitForResponse(
                      response =>
                        new URL(response.url()).pathname === '/api/admin/media' &&
                        response.request().method() === 'POST',
                    );
                    const upload = uniqueMediaImage();
                    await page
                      .locator('bx-media-upload bx-file-drop input[type=file]')
                      .setInputFiles({
                        name: filename,
                        mimeType: 'image/png',
                        buffer: upload,
                      });
                    const accepted = await uploaded;
                    const queued = (await accepted.json()) as MediaAsset;
                    owned.assetId = queued.id;
                    expect(accepted.status()).toBe(202);
                    expect(queued.id).toMatch(/^[0-9a-f-]{36}$/);
                    const queue = page
                      .locator('bx-media-upload-dock .queue li')
                      .filter({ hasText: filename });
                    await expect(queue.getByText('Ready', { exact: true })).toBeVisible({
                      timeout: MEDIA_PROCESSING_TIMEOUT_MS,
                    });
                    const libraryTile = page.locator(
                      `bx-media-browser .asset[data-media-id="${queued.id}"]`,
                    );
                    await expect(libraryTile).toBeVisible();
                    await expect
                      .poll(() =>
                        libraryTile
                          .locator('img')
                          .evaluate(
                            (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
                          ),
                      )
                      .toBe(true);
                    const readAsset = async (): Promise<MediaAsset> => {
                      const response = await cleanup.get(api('media/' + queued.id));
                      expect(response.status()).toBe(200);
                      return response.json() as Promise<MediaAsset>;
                    };
                    const ready = await readAsset();
                    requireGateMedia(ready, queued.id, 'protected');
                    // No alt text comes from the file name (issue 2598): an editor describes the picture before
                    // it can be released.
                    expect(ready.alt).toEqual({});
                    const described = await cleanup.patch(api('media/' + queued.id), {
                      headers: {
                        Origin: new URL(REAL_ADMIN).origin,
                        'Content-Type': 'application/merge-patch+json',
                      },
                      data: { version: ready.version, alt: { en: alt } },
                    });
                    expect(described.status()).toBe(200);
                    expect(ready.publicUrl).toBeNull();
                    expect(ready.width).toBe(320);
                    expect(ready.height).toBe(180);
                    expect(ready.originalBytes).toBe(upload.length);
                    const preview = ready.variants[0]?.url;
                    if (!preview) throw new Error('Gate upload has no processed variant');
                    const publicVariant = new URL(
                      preview.replace('/api/admin/media/', '/media/').replace('/preview/', '/'),
                      SITE_ORIGIN,
                    ).href;
                    const anonymous = await request.newContext({
                      timeout: GATE_REQUEST_TIMEOUT_MS,
                    });
                    await withGateFinalizer(
                      async () => {
                        expect((await anonymous.get(publicVariant)).status()).toBe(404);

                        await navigateIn(page, 'Content', 'Structure');
                        const structure = page.locator('bx-admin-navigation');
                        await page
                          .locator('.page-header')
                          .getByRole('button', {
                            name: 'Add entry',
                            exact: true,
                          })
                          .click();
                        const form = structure.locator('.entry-form');
                        await form.getByLabel('Label', { exact: true }).fill(label);
                        await expect(form.getByLabel('Slug', { exact: true })).toHaveValue(
                          'gate-image-' + suffix,
                        );
                        await structure.getByRole('button', { name: 'Save', exact: true }).click();
                        await expect(structure.getByRole('status').first()).toHaveText(
                          'Pages saved.',
                        );
                        await structure
                          .getByRole('link', {
                            name: 'Edit content',
                            exact: true,
                          })
                          .click();
                        await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
                        const contentId = new URL(page.url()).pathname.split('/').at(-1);
                        if (!contentId || !/^[0-9a-f-]{36}$/.test(contentId))
                          throw new Error('Missing Gate image content');
                        owned.contentId = contentId;
                        const editor = page.locator('bx-admin-blog-editor');
                        await editor.getByLabel('Title', { exact: true }).fill('A river crossing');
                        await editor
                          .locator('bx-blog-body-editor textarea')
                          .fill('A page using the image uploaded in this journey.');
                        await editor
                          .getByRole('button', {
                            name: 'Choose image',
                            exact: true,
                          })
                          .click();
                        const tile = page.locator(
                          `bx-media-picker li[data-media-id="${queued.id}"]`,
                        );
                        await expect(tile.getByText('Not released', { exact: true })).toBeVisible();
                        await tile
                          .getByRole('button', {
                            name: 'Use image',
                            exact: true,
                          })
                          .click();
                        await expect(editor.locator('.teaser-preview')).toHaveAttribute(
                          'src',
                          new RegExp('/api/admin/media/' + queued.id + '/preview/'),
                        );
                        await editor.getByRole('button', { name: 'Save', exact: true }).click();
                        await expect(
                          editor.locator('.editor-toolbar').getByRole('status'),
                        ).toHaveText('Content saved.');
                        const saved = await cleanup.get(api('blog/posts/' + contentId));
                        expect(saved.status()).toBe(200);
                        expect(
                          ((await saved.json()) as { teaserMediaId: string }).teaserMediaId,
                        ).toBe(queued.id);
                        await editor
                          .locator('bx-language-strip li[lang="en"]')
                          .getByRole('button', { name: /^Publish/ })
                          .click();
                        const dialog = editor.locator('bx-publish-dialog dialog[open]');
                        await expect(dialog.getByRole('listitem')).toHaveCount(1);
                        await expect(dialog).toContainText(alt);
                        requireGateMedia(await readAsset(), queued.id, 'protected');
                        await dialog
                          .getByRole('button', {
                            name: 'Publish with 1 image',
                            exact: true,
                          })
                          .click();
                        await expect(dialog).toBeHidden();
                        await expect(
                          editor
                            .getByRole('region', {
                              name: 'Publication',
                              exact: true,
                            })
                            .locator('bx-badge'),
                        ).toHaveText('Published');
                        const released = await readAsset();
                        requireGateMedia(released, queued.id, 'public');
                        expect(released.releaseCurrent).toBe(true);
                        expect(released.publicUrl).toMatch(
                          new RegExp('^/media/' + queued.id + '/'),
                        );
                        // The address without a name moves to the named one; the named one serves the bytes.
                        const name = /\/([a-z0-9][a-z0-9-]{0,79})-\d+\.webp$/.exec(
                          released.publicUrl ?? '',
                        )?.[1];
                        if (!name) throw new Error('The released address carries no name');
                        const named = new URL(publicVariant).pathname.replace(
                          /\/(\d+\.webp)$/,
                          `/${name}-$1`,
                        );
                        const moved = await anonymous.get(publicVariant, { maxRedirects: 0 });
                        expect(moved.status()).toBe(301);
                        expect(moved.headers()['location']).toBe(named);
                        const variant = await anonymous.get(new URL(named, SITE_ORIGIN).href, {
                          maxRedirects: 0,
                        });
                        expect(variant.status()).toBe(200);
                        expect(variant.headers()['content-type']).toMatch(/^image\/webp(?:;|$)/);
                        const bytes = await variant.body();
                        expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
                        expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

                        // A fresh anonymous visitor must decode this exact uploaded asset through public delivery.
                        const visitor = await browser.newContext({
                          storageState: { cookies: [], origins: [] },
                          locale: 'en',
                          colorScheme: 'light',
                          viewport: { width: 1440, height: 900 },
                        });
                        await withGateFinalizer(
                          async () => {
                            const website = await visitor.newPage();
                            const response = await gotoHydrated(
                              website,
                              SITE_ORIGIN + '/en/gate-image-' + suffix,
                            );
                            expect(response?.status()).toBe(200);
                            await expect(
                              website.getByRole('heading', {
                                level: 1,
                                name: 'A river crossing',
                                exact: true,
                              }),
                            ).toBeVisible();
                            const image = website.getByRole('img', {
                              name: alt,
                              exact: true,
                            });
                            await expect(image).toBeVisible();
                            await expect
                              .poll(() =>
                                image.evaluate(
                                  (element: HTMLImageElement) =>
                                    element.complete && element.naturalWidth > 0,
                                ),
                              )
                              .toBe(true);
                            const delivered = new URL(
                              await image.evaluate(
                                (element: HTMLImageElement) => element.currentSrc,
                              ),
                            );
                            expect(delivered.origin).toBe(SITE_ORIGIN);
                            expect(delivered.pathname).toMatch(
                              new RegExp('^/media/' + queued.id + '/'),
                            );
                            const releasedPath = new URL(released.publicUrl ?? '', SITE_ORIGIN)
                              .pathname;
                            expect(
                              delivered.pathname.slice(0, delivered.pathname.lastIndexOf('/')),
                            ).toBe(releasedPath.slice(0, releasedPath.lastIndexOf('/')));
                          },
                          () => visitor.close(),
                          gateCleanup,
                        );
                      },
                      () => anonymous.dispose(),
                      gateCleanup,
                    );
                  },
                  undefined,
                  gateCleanup,
                );
              },
              () => cleanup.dispose(),
              gateCleanup,
            );
          },
          gateCleanup,
        );
      },
      () => audit.verify(),
      gateCleanup,
    );
  });
});
