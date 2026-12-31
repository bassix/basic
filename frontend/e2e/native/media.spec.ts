/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  type APIResponse,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

import { type MediaAsset, type MediaFolder } from '../../libs/core/contexts/media/api/admin/media';
import { type AdminAccount } from '../helpers/admin';
import { adminText, labelPattern, messagePattern } from '../helpers/admin-text';
import { expectNoAxeViolations } from '../helpers/axe';
import { finishMediaPhase, isDisposableMediaRun, mediaTest as test } from '../helpers/blog-fixture';
import { gotoHydrated } from '../helpers/browser';
import { bulkAction, expectSelected } from '../helpers/bulk-bar';
import { CreationJournal } from '../helpers/creation-journal';
import { chooseFilter } from '../helpers/list-filters';
import {
  blogAddress,
  openBlogListing,
  openLanguageTab,
  removeMedia,
} from '../helpers/managed-pages';
import { uniqueMediaImage } from '../helpers/media-image';
import { resetLimits } from '../helpers/native';
import { qaAccount, signInQa } from '../helpers/qa-account';
import { createAdmin, REAL_ADMIN, RUN, signIn, SITE_ORIGIN } from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';

const evidence = process.env['UX_EVIDENCE_DIR'];
const scenarios = evidence
  ? [390, 1440].flatMap(width => (['light', 'dark'] as const).map(scheme => ({ width, scheme })))
  : [{ width: 1440, scheme: 'light' as const }];
// Worker-local and memory-only: every evidence phase shares the same session without writing auth artifacts.
let evidenceState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;

// Evidence contains only masked stills and generic action/result lines; credentials never enter a trace or video.
test.use({
  actionTimeout: 15_000,
  navigationTimeout: 15_000,
  trace: evidence ? 'off' : 'retain-on-failure',
  video: evidence ? 'off' : 'retain-on-failure',
  storageState: async ({ storageState }, use) => {
    await use(evidence ? evidenceState : storageState);
  },
});
if (evidence) test.describe.configure({ retries: 0, mode: 'serial' });

test.beforeAll(() => {
  if (!evidence) return;
  const dir = resolve(evidence);
  mkdirSync(dir, { recursive: true });
  const base = new URL(process.env['E2E_BASE_URL'] ?? 'http://localhost:10252');
  const admin = new URL(REAL_ADMIN);
  // Log only environment/provenance, never URL credentials, query strings or account identifiers.
  writeFileSync(
    join(dir, 'steps.md'),
    [
      `Environment (UX_EVIDENCE_ENV): ${process.env['UX_EVIDENCE_ENV'] ?? 'local'}`,
      `Admin base URL: ${admin.origin}${admin.pathname}`,
      `Website base URL: ${base.origin}${base.pathname}`,
      'QA account role: ROLE_ADMIN (configured QA account; verified against /api/me per scenario)',
      `Head SHA: ${process.env['UX_EVIDENCE_HEAD'] ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()}`,
      `Date: ${new Date().toISOString()}`,
      'Widths: 390, 1440 px; schemes: light, dark',
      'Scope: library, single picker, multiple picker with inline upload, and public teaser.',
      '',
      'step | action | visible result',
      '',
    ].join('\n'),
  );
});

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let index = 0; index < 80; index++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

async function openFolders(within: Page | Locator): Promise<void> {
  const toggle = within.getByRole('button', {
    name: adminText('media.explorer.browse'),
    exact: true,
  });
  await expect(within.locator('bx-media-navigator .navigator')).toBeVisible();
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
  await expect(within.locator('bx-media-navigator bx-media-folders')).toBeVisible();
}
async function expandFolder(within: Page | Locator, name: string): Promise<void> {
  const row = within.locator('bx-media-folder-tree').getByRole('treeitem', { name, exact: true });
  await expect(row).toBeVisible();
  if ((await row.getAttribute('aria-expanded')) !== 'true')
    await row
      .getByRole('button', { name: adminText('media.tree.expand', { name }), exact: true })
      .click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}
async function folderAction(page: Page, action: string, name: string): Promise<void> {
  const heading = page.locator('bx-media-browser .context-row');
  if ((await heading.locator('h2').textContent())?.trim() === name) {
    await heading.locator('bx-menu-button .trigger').click();
    await heading.getByRole('menuitem', { name: action, exact: true }).click();
    return;
  }
  await openFolders(page);
  await page
    .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
    .fill(name);
  const row = page
    .locator('bx-media-folders > .folders > li')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
  await row.locator('bx-menu-button .trigger').click();
  await row.getByRole('menuitem', { name: action, exact: true }).click();
}
async function adminPage(page: Page, path: string): Promise<void> {
  await page.goto(new URL(path, REAL_ADMIN).href);
  await expect(page.locator('main h1')).not.toBeEmpty();
  if (path === 'media') await openFolders(page);
}
async function createFolder(page: Page, name: string): Promise<string> {
  await openFolders(page);
  await page.getByRole('button', { name: adminText('media.createFolder'), exact: true }).click();
  const dialog = page.getByRole('dialog', { name: adminText('media.createFolder'), exact: true });
  await dialog.getByLabel(adminText('media.folderName'), { exact: true }).fill(name);
  const reply = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === '/api/admin/media-folders' &&
      response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: adminText('media.save'), exact: true }).click();
  const created = await reply;
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  await expect(dialog).not.toBeVisible();
  await page
    .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
    .fill(name);
  await expect(
    page
      .locator('bx-media-folders > .folders, bx-media-folder-tree')
      .getByRole('button', { name, exact: true }),
  ).toBeVisible();
  return id;
}
for (const { width, scheme } of scenarios) {
  test.describe
    .serial(`media journey at ${width}px in ${scheme}`, () => {
      const journal = new CreationJournal(new URL(REAL_ADMIN).origin, SITE_ORIGIN);
      journal.keepForNextPhase = true;
      test.use({ journal });
      let account: AdminAccount | undefined;
      let finished = false;
      let releaseUploads: (() => void) | undefined;

      const suffix = `${RUN}-${width}-${scheme}`;
      const source = `Journey ${suffix}`;
      const destination = `Moved ${suffix}`;
      const renamed = `Lake ${suffix}`;
      const title = `Media journey ${suffix}`;
      const slug = `media-journey-${suffix}`;
      const assetIds: string[] = [];
      const pagingFolders: string[] = [];
      let filenameAssetId: string | undefined;
      let postId: string | undefined;
      let previousLanguage: { locale: string; localeChosen: boolean } | undefined;
      let step = 0;
      const capture = async (
        page: Page,
        name: string,
        action: string,
        result: string,
        target?: Locator,
      ): Promise<void> => {
        if (!evidence) return;
        const dir = resolve(evidence);
        mkdirSync(dir, { recursive: true });
        const number = String(++step).padStart(2, '0');
        const options = {
          path: join(dir, `${number}-${name}-${width}-${scheme}.png`),
          animations: 'disabled' as const,
          mask: [
            page.locator(
              'input[type=email], input[type=password], input[name=username], bx-menu-button.user',
            ),
          ],
        };
        if (target) await target.screenshot(options);
        else await page.screenshot({ ...options, fullPage: true });
        appendFileSync(
          join(dir, 'steps.md'),
          `${number}-${name}-${width}-${scheme} | ${action} | ${result}\n`,
        );
      };
      test.beforeEach(async ({ page }) => {
        test.setTimeout(180_000);
        previousLanguage = undefined;
        if (!evidence) resetLimits();
        account ??= evidence ? qaAccount() : createAdmin('media');
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        // Persist the requested scheme for both apps, including SSR.
        await page.context().addCookies([
          { name: 'bx_scheme', value: scheme, url: REAL_ADMIN },
          {
            name: 'bx_scheme',
            value: scheme,
            url: process.env['E2E_BASE_URL'] ?? 'http://localhost:10252',
          },
        ]);
        if (evidence) {
          if (!evidenceState) {
            await signInQa(page, account);
            evidenceState = await page.context().storageState();
          }
        } else await signIn(page, account);
        const meReply = await page.request.get(new URL('../api/me', REAL_ADMIN).href);
        expect(meReply.status()).toBe(200);
        const me = (await meReply.json()) as {
          locale: string;
          localeChosen: boolean;
          profiles: string[];
        };
        expect(me.profiles).toContain('ROLE_ADMIN');
        previousLanguage = { locale: me.locale, localeChosen: me.localeChosen };
        // Restore the original language after each phase, including a failed phase.
        const language = await page.request.patch(new URL('../api/me', REAL_ADMIN).href, {
          headers: {
            Origin: new URL(REAL_ADMIN).origin,
            'Content-Type': 'application/merge-patch+json',
          },
          data: { locale: FIRST_LOCALE, localeChosen: true },
        });
        expect(language.status()).toBe(200);
      });
      test('a long filename without separators stays within its detail value', async ({ page }) => {
        await adminPage(page, 'media');
        const filename = `${'a'.repeat(120)}.png`;
        const uploaded = page.waitForResponse(
          response =>
            new URL(response.url()).pathname === '/api/admin/media' &&
            response.request().method() === 'POST',
        );
        await page.locator('bx-media-upload bx-file-drop input[type=file]').setInputFiles({
          name: filename,
          mimeType: 'image/png',
          buffer: uniqueMediaImage(),
        });
        const reply = await uploaded;
        expect(reply.status()).toBe(202);
        const { id } = (await reply.json()) as { id: string };
        journal.requireOwned('image', id);
        filenameAssetId = id;
        const queueRow = page
          .locator('bx-media-upload-dock .queue li')
          .filter({ hasText: filename });
        await expect(
          queueRow.getByText(adminText('media.status.ready'), { exact: true }),
        ).toBeVisible({ timeout: 90_000 });
        await page
          .locator(`bx-media-browser .asset[data-media-id="${id}"]`)
          .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
          .click();
        const filenameFact = page.locator('bx-media-detail dl dd').first();
        await expect(filenameFact).toHaveText(filename);
        for (const viewportWidth of [390, 1024, 1440]) {
          await page.setViewportSize({ width: viewportWidth, height: 900 });
          await expect(filenameFact).toBeVisible();
          await expect
            .poll(
              () => filenameFact.evaluate(element => element.scrollWidth - element.clientWidth),
              {
                message: `Filename fits its detail value at ${viewportWidth}px`,
              },
            )
            .toBeLessThanOrEqual(0);
        }
      });
      test('folders, upload queue, views and recoverable metadata editing', {
        tag: width === 1440 && scheme === 'light' ? ['@smoke'] : [],
      }, async ({ page }) => {
        await adminPage(page, 'media');
        await expect(page.locator('bx-media-browser')).toBeVisible();
        await capture(
          page,
          'admin-library',
          'Open the signed-in media library',
          'Upload area, folders and search are visible',
        );
        await expectNoAxeViolations(page, 'media library');
        const sourceId = await createFolder(page, source);
        await expect(
          page.getByText(adminText('media.folderCreated'), { exact: true }),
        ).toBeVisible();
        await page
          .locator('bx-media-folders > .folders, bx-media-folder-tree')
          .getByRole('button', { name: source, exact: true })
          .click();
        await expect(
          page.locator('bx-media-folder-tree').getByRole('treeitem', { name: source, exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('bx-media-browser bx-list-rows[aria-busy="true"]')).toHaveCount(
          0,
        );
        await expect(
          page.getByRole('heading', { name: adminText('media.empty'), exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: adminText('media.upload'), exact: true }),
        ).toBeEnabled();
        await capture(
          page,
          'admin-empty-folder',
          'Open the newly created folder',
          'No images yet; Upload files is the next action',
        );
        const sibling = `Existing ${suffix}`;
        await createFolder(page, sibling);
        const draft = `Draft ${suffix}`;
        await createFolder(page, draft);
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill('');
        const sourceRow = page
          .locator('bx-media-folder-tree')
          .getByRole('treeitem', { name: source, exact: true });
        if ((await sourceRow.getAttribute('aria-expanded')) !== 'true')
          await sourceRow
            .getByRole('button', {
              name: adminText('media.tree.expand', { name: source }),
              exact: true,
            })
            .click();
        const draftRow = page
          .locator('bx-media-folder-tree')
          .getByRole('treeitem', { name: draft, exact: true });
        await expect(draftRow).toBeVisible();
        const draftMenu = draftRow.getByRole('button', {
          name: adminText('media.folderActionsFor', { name: draft }),
          exact: true,
        });
        await draftRow.focus();
        await expect(draftMenu).toHaveAttribute('tabindex', '0');
        await page.keyboard.press('Tab');
        await expect(draftMenu).toBeFocused();
        await page.keyboard.press('ArrowDown');
        // Escape closes the menu only from an item (menu-button.ts menuKey): wait until the first item has focus
        await expect(draftRow.getByRole('menuitem').first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(draftMenu).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await draftRow
          .getByRole('menuitem', { name: adminText('media.folderMove.action'), exact: true })
          .press('Enter');
        const folderMove = page.getByRole('dialog', {
          name: adminText('media.folderMove.action'),
          exact: true,
        });
        await expect(folderMove).toContainText(draft);
        await folderMove
          .getByRole('button', { name: adminText('media.cancel'), exact: true })
          .click();
        await expect(draftMenu).toBeFocused();
        await expect(page.locator('bx-media-browser .context-heading')).toHaveText(source);
        await folderAction(page, adminText('media.folderMove.action'), source);
        await expect(folderMove).toContainText(source);
        await folderMove
          .getByRole('button', { name: adminText('media.cancel'), exact: true })
          .click();
        await expect(
          page.locator('bx-media-browser .context-row bx-menu-button .trigger'),
        ).toBeFocused();
        await folderAction(page, adminText('media.renameFolder'), draft);
        const rename = page.getByRole('dialog', {
          name: adminText('media.renameFolder'),
          exact: true,
        });
        await rename.getByLabel(adminText('media.folderName'), { exact: true }).fill(sibling);
        await rename.getByRole('button', { name: adminText('media.save'), exact: true }).click();
        await expect(rename.getByRole('alert')).toContainText(adminText('media.folderConflict'));
        await capture(
          page,
          'admin-folder-name-conflict',
          'Rename a folder to an existing sibling name',
          'The dialog keeps the entered name and asks to choose another name',
          rename,
        );
        await rename.getByLabel(adminText('media.folderName'), { exact: true }).fill(destination);
        await rename.getByRole('button', { name: adminText('media.save'), exact: true }).click();
        await expect(rename).not.toBeVisible();
        await expect(
          page.getByText(adminText('media.folderRenamed'), { exact: true }),
        ).toBeVisible();
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(destination);
        const folderList = page.locator('bx-media-folders > .folders, bx-media-folder-tree');
        await expect(
          folderList.getByRole('button', { name: destination, exact: true }),
        ).toBeVisible();
        await capture(
          page,
          'admin-folder-renamed',
          'Rename the nested folder',
          'The new folder name and Folder renamed confirmation are visible',
        );
        await folderList.getByRole('button', { name: destination, exact: true }).click();
        const crumbs = page.locator('bx-media-folder-tree');
        await expect(crumbs).toContainText(source);
        await expect(crumbs).toContainText(destination);
        await expect(
          crumbs.getByRole('treeitem', { name: destination, exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await capture(
          page,
          'admin-folder',
          'Open the nested folder',
          'Breadcrumbs show parent and selected child',
        );
        const empty = `Empty ${suffix}`;
        await createFolder(page, empty);
        await folderList.getByRole('button', { name: empty, exact: true }).click();
        await expect(crumbs).toContainText(empty);
        await crumbs.getByRole('button', { name: destination, exact: true }).click();
        await expect(
          crumbs.getByRole('treeitem', { name: destination, exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill('');
        const expandDestination = page.getByRole('button', {
          name: adminText('media.tree.expand', { name: destination }),
          exact: true,
        });
        if (await expandDestination.isVisible()) await expandDestination.click();
        await expect(folderList.getByRole('button', { name: empty, exact: true })).toBeVisible();
        await capture(
          page,
          'admin-nested-breadcrumb',
          'Open the nested folder using its ancestor breadcrumb',
          'The nested destination is selected; its empty child is listed',
        );
        await folderAction(page, adminText('media.deleteFolder'), empty);
        const emptyDeletion = page.getByRole('dialog', {
          name: adminText('media.deleteFolder'),
          exact: true,
        });
        await expect(emptyDeletion).toContainText(adminText('media.folderDeleteHelp'));
        await capture(
          page,
          'admin-empty-folder-confirmation',
          'Request deletion of the empty child folder',
          'The confirmation dialog offers Cancel and Delete folder',
          emptyDeletion,
        );
        await emptyDeletion
          .getByRole('button', { name: adminText('media.cancel'), exact: true })
          .click();
        await expect(emptyDeletion).not.toBeVisible();
        await expect(folderList.getByRole('button', { name: empty, exact: true })).toBeVisible();
        await capture(
          page,
          'admin-empty-folder-cancelled',
          'Cancel deletion of the empty folder',
          'The dialog closes and the empty folder remains available',
        );
        // Even the empty dialog confirms a recursive request. Shared runs leave it to teardown.
        if (isDisposableMediaRun()) {
          await folderAction(page, adminText('media.deleteFolder'), empty);
          await emptyDeletion
            .getByRole('button', { name: adminText('media.deleteFolder'), exact: true })
            .click();
          await expect(emptyDeletion).not.toBeVisible();
          await expect(
            page.getByText(adminText('media.folderDeleted'), { exact: true }),
          ).toBeVisible();
          await expect(page.getByRole('button', { name: empty, exact: true })).toHaveCount(0);
          await capture(
            page,
            'admin-empty-folder-deleted',
            'Delete the empty child folder',
            'Folder deleted confirmation; the empty folder is gone',
          );
        }
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill('');
        await crumbs.getByRole('button', { name: source, exact: true }).click();
        await expect(crumbs.getByRole('treeitem', { name: source, exact: true })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await capture(
          page,
          'admin-parent-breadcrumb',
          'Return to the parent using its breadcrumb',
          'The parent is selected and its nested folder is available',
        );
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill('');
        // Only these empty siblings belong to the paging probe; dispose them after the complete serial journey.
        for (let index = 0; index < 21; index++) {
          const reply = await journal.create(
            page.request.post(new URL('../api/admin/media-folders', REAL_ADMIN).href, {
              headers: { Origin: new URL(REAL_ADMIN).origin, 'Content-Type': 'application/json' },
              data: { name: `Paging ${suffix} ${index}`, parentId: sourceId },
            }),
          );
          expect(reply.status()).toBe(201);
          const folder = (await reply.json()) as MediaFolder;
          journal.requireOwned('folder', folder.id);
          pagingFolders.push(folder.id);
        }
        await page.reload();
        await openFolders(page);
        await expandFolder(page, source);
        const folderSize = page.locator(`bx-media-navigator [data-branch="${sourceId}"] select`);
        await expect(folderSize).toHaveValue('20');
        await folderSize.focus();
        await folderSize.selectOption('96');
        await expect(folderSize).toBeFocused();
        await expect(page.locator(`[data-branch="${sourceId}"] .range`)).toHaveText(
          adminText('pagination.range', { from: 1, to: 23, total: 23 }),
        );
        await page.reload();
        await openFolders(page);
        await expandFolder(page, source);
        await expect(folderSize).toHaveValue('96');
        const fixtureNames = ['lake.png', 'forest.png', 'sunset.png'];
        const payload = [...fixtureNames, 'cancelled.png'].map((name, index) => ({
          name,
          mime: 'image/png',
          bytes: [...uniqueMediaImage(320 + index * 16)],
        }));
        // Hold requests before they reach the server; inject one limit failure before the real retry.
        const held = new Promise<void>(resolve => {
          releaseUploads = resolve;
        });
        let limited = false;
        await page.route(
          url => url.pathname === '/api/admin/media',
          async route => {
            if (route.request().method() !== 'POST') return route.continue();
            await held;
            if (
              !limited &&
              route.request().postDataBuffer()?.includes(Buffer.from('filename="lake.png"'))
            ) {
              limited = true;
              await route.fulfill({
                status: 429,
                headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '2' },
                body: JSON.stringify({ code: 'rate_limited' }),
              });
              return;
            }
            await route.fallback();
          },
        );
        const transfer = await page.evaluateHandle(items => {
          const data = new DataTransfer();
          for (const item of items)
            data.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: item.mime }));
          return data;
        }, payload);
        await page
          .locator('bx-media-upload bx-file-drop .drop-zone')
          .dispatchEvent('drop', { dataTransfer: transfer });
        await transfer.dispose();
        const upload = page.locator('bx-media-upload-dock');
        await expect(upload.locator('.queue-summary')).toHaveText(
          adminText('media.dock.summary', { done: 0, total: 4 }),
        );
        for (const filename of fixtureNames) {
          await expect(
            upload.getByRole('progressbar', { name: filename, exact: true }),
          ).toBeVisible();
        }
        const progress = await upload.getByRole('progressbar').evaluateAll(nodes =>
          nodes.map(node => {
            const label = document.getElementById(
              node.getAttribute('aria-labelledby') ?? '',
            )?.textContent;
            return `${label}: ${node.getAttribute('aria-valuetext')}`;
          }),
        );
        await capture(
          page,
          'admin-upload-progress',
          'Drop four images with their upload requests held',
          `Queue is in progress: 0 of 4 finished; per-file progress: ${progress.join(', ')}`,
          upload,
        );
        // A locally rejected file counts as failed, never as finished. Add it after the all-active state.
        await upload
          .locator('.queue li')
          .filter({ hasText: 'cancelled.png' })
          .getByRole('button', { name: adminText('media.cancel'), exact: true })
          .click();
        await page.locator('bx-media-upload input[type=file]').setInputFiles({
          name: 'unsupported.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('no'),
        });
        await expect(upload.locator('.queue-summary')).toHaveText(
          adminText('media.dock.summaryFailed', { done: 0, total: 4, failed: 1 }),
        );
        const failed = upload.locator('.queue li').filter({ hasText: 'unsupported.txt' });
        await expect(failed.getByRole('alert')).toHaveText(adminText('media.error.type'));
        await expect(
          failed.getByRole('button', { name: adminText('media.cancel'), exact: true }),
        ).toBeEnabled();
        await capture(
          page,
          'admin-upload-rejected',
          'Inspect the rejected file',
          'unsupported.txt has a plain-word format error and a Cancel action',
          failed,
        );
        await failed.getByRole('button', { name: adminText('media.cancel'), exact: true }).click();
        await expect(failed).toHaveCount(0);
        await expect(upload.locator('.queue-summary')).toHaveText(
          adminText('media.dock.summary', { done: 0, total: 3 }),
        );
        await capture(
          page,
          'admin-upload-recovered',
          'Remove the rejected file from the queue',
          'The failed row is gone; three valid uploads remain',
          upload,
        );
        releaseUploads?.();
        const retryRow = upload.locator('.queue li').filter({ hasText: 'lake.png' });
        await expect(retryRow.getByRole('alert')).toHaveText(adminText('media.error.limited'));
        const retry = retryRow.getByRole('button', { name: adminText('media.retry'), exact: true });
        await expect(retry).toBeVisible();
        await capture(
          page,
          'admin-upload-limited',
          'Inspect the browser-injected 429 upload failure with Retry-After',
          'lake.png shows Too many requests. Try again later. and offers Retry',
          retryRow,
        );
        await expect(retry).toBeEnabled();
        await retry.click();
        await expect(page.locator('bx-media-upload-dock .queue-summary')).toHaveText(
          adminText('media.dock.summary', { done: 3, total: 3 }),
          {
            timeout: 90_000,
          },
        );
        const retriedCard = page
          .locator('bx-media-browser .asset')
          .filter({ has: page.getByRole('heading', { name: 'lake', exact: true }) });
        await expect(retriedCard).toBeVisible();
        await expect(retriedCard.locator('.facts bx-badge[data-tone="info"]')).toHaveCount(0);
        // The finished file stays in the upload dock, now without its limit message.
        await expect(
          retryRow.getByText(adminText('media.status.ready'), { exact: true }),
        ).toBeVisible();
        await expect
          .poll(() => upload.getByRole('alert').allTextContents(), {
            message: 'Every upload is ready without a duplicate notice, limit or processing error',
          })
          .toEqual([]);
        await retryRow.getByRole('button', { name: 'lake.png', exact: true }).click();
        await expect(page.locator('bx-media-viewer .inspector')).toBeVisible();
        await expect(page.locator('bx-media-viewer h2').first()).toHaveText('lake');
        await page
          .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
          .click();
        await capture(
          page,
          'admin-upload-retried',
          'Retry the failed upload against the real server',
          'lake.png is Ready; the limit message is gone and all three images are uploaded',
          upload,
        );
        const library = page.locator('bx-media-browser');
        const pageSize = library
          .locator('.collection bx-pagination')
          .getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true });
        await pageSize.selectOption('24');
        await expect(page).toHaveURL(/[?&]limit=24(?:&|#|$)/);
        const smallerPage = page.url();
        const resized = page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.pathname === '/api/admin/media' && url.searchParams.get('limit') === '48';
        });
        await pageSize.selectOption('48');
        expect((await resized).status()).toBe(200);
        await expect(page).toHaveURL(/[?&]page=1(?:&|#|$)/);
        const largerPage = page.url();
        expect(new URL(largerPage).searchParams.get('folder')).toBe(
          new URL(smallerPage).searchParams.get('folder'),
        );
        await page.goBack();
        await expect(pageSize).toHaveValue('24');
        await page.goForward();
        await expect(pageSize).toHaveValue('48');
        await page.reload();
        await expect(pageSize).toHaveValue('48');
        await library.getByRole('button', { name: adminText('media.list'), exact: true }).click();
        await expect(pageSize).toHaveValue('48');
        await library.getByRole('button', { name: adminText('media.grid'), exact: true }).click();
        await capture(
          page,
          'admin-page-size',
          'Choose 48 items per page, traverse history and reload in the current folder',
          'The page size and folder survive history, reload and switching between grid and list',
        );
        for (const name of fixtureNames) {
          const card = library.locator('.asset').filter({
            has: page.getByRole('heading', { name: name.replace('.png', ''), exact: true }),
          });
          await expect(card).toHaveCount(1);
          const id = await card.getAttribute('data-media-id');
          if (!id) throw new Error('Missing uploaded media ID');
          journal.requireOwned('image', id);
          assetIds.push(id);
        }
        for (const id of assetIds) {
          const image = library.locator(`li[data-media-id="${id}"] img`);
          // Lazy images below the fold must enter the viewport before checking decoded pixels.
          await image.scrollIntoViewIfNeeded();
          await expect
            .poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth))
            .toBeGreaterThan(0);
        }
        await capture(
          page,
          'admin-uploaded',
          'Drop three real images into the folder',
          'All three uploads are ready with filename titles',
        );
        const search = library.getByRole('searchbox', {
          name: adminText('media.search'),
          exact: true,
        });
        await search.fill(`no-matching-file-${suffix}`);
        await expect(
          library.getByRole('heading', { name: adminText('media.noResults'), exact: true }),
        ).toBeVisible();
        const noResults = library.locator('bx-empty-state');
        const clearSearch = noResults.getByRole('button', {
          name: adminText('media.clearSearch'),
          exact: true,
        });
        await expect(clearSearch).toBeEnabled();
        await expect(
          library
            .locator('.search bx-search-field')
            .getByRole('button', { name: adminText('search.clear'), exact: true }),
        ).toBeEnabled();
        await expect(
          noResults.getByRole('button', { name: adminText('media.scope.all'), exact: true }),
        ).toBeEnabled();
        await capture(
          page,
          'admin-no-results',
          'Search for a filename that does not exist',
          'No matching images offers Clear search and All folders',
        );
        await clearSearch.click();
        await expect(search).toHaveValue('');
        await expect(library.locator('.asset')).toHaveCount(3);
        for (const id of assetIds) {
          await expect(library.locator(`li[data-media-id="${id}"]`)).toContainText(
            `${adminText('media.folder')}: ${source}`,
          );
        }
        await capture(
          page,
          'admin-search-cleared',
          'Clear the unsuccessful search',
          'All three images return without leaving the folder',
        );
        await library.getByRole('button', { name: adminText('media.list'), exact: true }).click();
        await expect(library.locator('.gallery')).toHaveClass(/\blist\b/);
        await capture(page, 'admin-list-view', 'Switch to List', 'All three images use list view');
        await page.reload();
        await expect(
          library.getByRole('button', { name: adminText('media.list'), exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
        await openFolders(page);
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(source);
        await folderList.getByRole('button', { name: source, exact: true }).click();
        await expect(library.locator('.gallery')).toHaveClass(/\blist\b/);
        await expect(library.locator('.asset')).toHaveCount(3);
        for (const id of assetIds) {
          await expect(library.locator(`li[data-media-id="${id}"]`)).toContainText(
            `${adminText('media.folder')}: ${source}`,
          );
        }
        await capture(
          page,
          'admin-list-remembered',
          'Reload and reopen the folder',
          'List remains selected and all three images still use list view',
        );
        for (const sort of ['name', 'size'] as const) {
          for (const order of ['asc', 'desc'] as const) {
            const reply = page.waitForResponse(response => {
              const url = new URL(response.url());
              return (
                url.pathname === '/api/admin/media' &&
                url.searchParams.get('sort') === sort &&
                url.searchParams.get('order') === order
              );
            });
            await chooseFilter(page, adminText('media.sortBy'), sort);
            await chooseFilter(page, adminText('media.direction'), order);
            expect((await reply).status()).toBe(200);
            const rows = fixtureNames
              .map(name => ({
                name: name.replace('.png', ''),
                size: payload.find(item => item.name === name)?.bytes.length ?? 0,
              }))
              .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : a.size - b.size));
            if (order === 'desc') rows.reverse();
            await expect(library.locator('.asset h2')).toHaveText(rows.map(row => row.name));
            for (const id of assetIds) {
              await expect(library.locator(`li[data-media-id="${id}"]`)).toContainText(
                `${adminText('media.folder')}: ${source}`,
              );
            }
            await capture(
              page,
              `admin-sort-${sort}-${order}`,
              `Sort by ${sort}, ${order}`,
              `Visible row order: ${rows.map(row => `${row.name} (${row.size} bytes)`).join(', ')}`,
            );
          }
        }
        await library.getByRole('button', { name: adminText('media.grid'), exact: true }).click();
        await tabTo(page, library.locator('.gallery'));
        await page.keyboard.press('Home');
        await expect(library.locator('.asset').first().getByRole('checkbox')).toBeFocused();
        await page.keyboard.press('Tab');
        const keyboardOpener = library
          .locator('.asset')
          .first()
          .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') });
        await expect(keyboardOpener).toBeFocused();
        await page.keyboard.press('Enter');
        const keyboardBack = page.getByRole('button', {
          name: adminText('media.viewer.close'),
          exact: true,
        });
        await expect
          .poll(() =>
            page
              .locator('bx-media-viewer')
              .evaluate(element => element.contains(document.activeElement)),
          )
          .toBe(true);
        await tabTo(page, keyboardBack);
        await expect(keyboardBack).toBeFocused();
        expect(await keyboardBack.evaluate(element => element.matches(':focus-visible'))).toBe(
          true,
        );
        await capture(
          page,
          'admin-keyboard-panel',
          'Tab to grid, Home, Tab, Enter',
          'Grid Home focuses the first checkbox; Enter opens details and focuses Back',
        );
        await page.keyboard.press('Escape');
        await expect(page.locator('bx-media-detail')).toHaveCount(0);
        await expect(keyboardOpener).toBeFocused();
        const create = page.getByRole('button', {
          name: adminText('media.createFolder'),
          exact: true,
        });
        await tabTo(page, create);
        await page.keyboard.press('Enter');
        const keyboardDialog = page.getByRole('dialog', {
          name: adminText('media.createFolder'),
          exact: true,
        });
        await expect(keyboardDialog).toBeVisible();
        await tabTo(
          page,
          keyboardDialog.getByLabel(adminText('media.folderName'), { exact: true }),
        );
        await expect(
          keyboardDialog.getByLabel(adminText('media.folderName'), { exact: true }),
        ).toBeFocused();
        expect(
          await keyboardDialog
            .getByLabel(adminText('media.folderName'), { exact: true })
            .evaluate(element => element.matches(':focus-visible')),
        ).toBe(true);
        await capture(
          page,
          'admin-keyboard-dialog',
          'Escape closes details; Tab and Enter open Create folder',
          'Focus returned to the image trigger; dialog focus is inside the Folder name field',
        );
        await page.keyboard.press('Escape');
        await expect(keyboardDialog).not.toBeVisible();
        await expect(create).toBeFocused();
        expect(await create.evaluate(element => element.matches(':focus-visible'))).toBe(true);
        await capture(
          page,
          'admin-keyboard-return',
          'Close the dialog with Escape',
          'Focus returns to Create folder; panel and dialog were operated using keyboard only',
        );
        const id = assetIds[0];
        if (!id) throw new Error('Missing selected media');
        const card = (): ReturnType<Page['locator']> =>
          library.locator(`li[data-media-id="${id}"]`);
        await card()
          .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
          .click();
        const panel = page.locator('bx-media-detail');
        const back = page.getByRole('button', {
          name: adminText('media.viewer.close'),
          exact: true,
        });
        await expect(back).toBeVisible();
        await expect
          .poll(() =>
            page
              .locator('bx-media-viewer')
              .evaluate(element => element.contains(document.activeElement)),
          )
          .toBe(true);
        if (width === 390) {
          const layer = page.locator('bx-media-viewer .viewer');
          await expect(layer).toHaveAttribute('aria-modal', 'true');
          const bounds = await layer.boundingBox();
          expect(bounds).toMatchObject({ x: 0, y: 0, width, height: 900 });
          const scrollY = await page.evaluate(() => window.scrollY);
          await layer.evaluate(element => {
            element.scrollTop = element.scrollHeight;
          });
          await expect(back).toBeInViewport();
          expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
        }
        await panel.getByLabel(adminText('media.fieldTitle'), { exact: true }).fill(renamed);
        await panel
          .getByLabel(adminText('media.alt'), { exact: true })
          .fill('A lake with a blue horizon');
        await panel
          .getByLabel(adminText('media.caption'), { exact: true })
          .fill('A quiet lake at the horizon');
        const beforeConflict = await page.request.get(
          new URL(`../api/admin/media/${id}`, REAL_ADMIN).href,
        );
        expect(beforeConflict.status()).toBe(200);
        const { version } = (await beforeConflict.json()) as { version: number };
        // Preserve another language where possible. With one language the draft must win on reapply.
        const other = ENABLED_LOCALES[1];
        const bump = await journal.create(
          page.request.patch(new URL(`../api/admin/media/${id}`, REAL_ADMIN).href, {
            headers: {
              Origin: new URL(REAL_ADMIN).origin,
              'Content-Type': 'application/merge-patch+json',
            },
            data: { version, caption: { [other ?? FIRST_LOCALE]: 'Background editor caption' } },
          }),
          { version },
        );
        expect(bump.status()).toBe(200);
        expect(((await bump.json()) as { version: number }).version).toBeGreaterThan(version);
        const conflictReply = page.waitForResponse(
          response =>
            new URL(response.url()).pathname === `/api/admin/media/${id}` &&
            response.request().method() === 'PATCH',
        );
        await panel.getByRole('button', { name: adminText('media.save'), exact: true }).click();
        expect((await conflictReply).status()).toBe(409);
        await expect(panel.getByRole('alert')).toContainText(adminText('media.error.conflict'));
        await expect(panel.getByLabel(adminText('media.fieldTitle'), { exact: true })).toHaveValue(
          renamed,
        );
        await expect(panel.getByLabel(adminText('media.alt'), { exact: true })).toHaveValue(
          'A lake with a blue horizon',
        );
        await expect(panel.getByLabel(adminText('media.caption'), { exact: true })).toHaveValue(
          'A quiet lake at the horizon',
        );
        await capture(
          page,
          'admin-save-conflict',
          'Save after a background API version bump',
          '409: edits are kept; title, alt and caption retain the operator values; Reload and Reapply are offered',
          panel.locator('form'),
        );
        await panel.getByRole('button', { name: adminText('media.reapply'), exact: true }).click();
        await expect(
          panel.getByRole('button', { name: adminText('media.save'), exact: true }),
        ).toBeDisabled();
        await expect(page.locator('bx-media-viewer .viewer-header h2')).toHaveText(renamed);
        await expect(page.getByText(adminText('media.saved'), { exact: true })).toBeVisible();
        const savedReply = await page.request.get(
          new URL(`../api/admin/media/${id}`, REAL_ADMIN).href,
        );
        expect(await savedReply.json()).toMatchObject({
          title: { [FIRST_LOCALE]: renamed },
          alt: { [FIRST_LOCALE]: 'A lake with a blue horizon' },
          caption: {
            [FIRST_LOCALE]: 'A quiet lake at the horizon',
            ...(other ? { [other]: 'Background editor caption' } : {}),
          },
        });
        await capture(
          page,
          'admin-detail',
          'Reapply the title, alt text and caption over the latest version',
          'Image details saved; API confirms both operator edits and the background caption',
        );
        await capture(
          page,
          'admin-conflict-recovered',
          'Inspect the saved first-language values after reapplying',
          'Title, alt and caption contain the operator values; Save is disabled because they are saved',
          panel.locator('form'),
        );
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
          origin: new URL(REAL_ADMIN).origin,
        });
        await panel
          .getByRole('button', { name: adminText('media.releasePreview'), exact: true })
          .click();
        await expect(
          panel.getByText(adminText('media.publicPreview'), { exact: true }),
        ).toBeVisible();
        const released = await page.request.get(
          new URL(`../api/admin/media/${id}`, REAL_ADMIN).href,
        );
        const publicUrl = ((await released.json()) as { publicUrl: string | null }).publicUrl;
        expect(publicUrl).not.toBeNull();
        await panel
          .getByRole('button', { name: adminText('media.copyPublicUrl'), exact: true })
          .click();
        await expect(page.getByText(adminText('media.copied'), { exact: true })).toBeVisible();
        const clipboard = await page.evaluate(() => navigator.clipboard.readText());
        expect(clipboard).toBe(new URL(publicUrl ?? '', REAL_ADMIN).href);
        await capture(
          page,
          'admin-url-copied',
          'Copy the public image URL',
          'Image URL copied feedback is visible; clipboard matches the displayed public variant',
        );
        await page
          .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
          .click();
        await expect(panel).toHaveCount(0);
        await expect(
          card().getByRole('button', {
            name: labelPattern(adminText('media.viewer.details'), ': '),
          }),
        ).toBeFocused();
        await library
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill('lake.png');
        await expect(library.locator('.asset')).toHaveCount(1);
        await expect(card()).toContainText(renamed);
        await expect(card()).toContainText('lake.png');
        await capture(
          page,
          'admin-filename-search',
          'Search for lake.png after renaming its title',
          'The image is found by its original filename; its title is different',
        );
      });
      test('multiple picker preserves order, limits selection and leaves confirmed results on cancel', async ({
        page,
      }) => {
        await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components`);
        const demo = page.locator('bx-media-picker-demo');
        const opener = demo.getByRole('button', {
          name: adminText('media.chooseMany'),
          exact: true,
        });
        await expect(opener).toBeEnabled();
        await opener.click();
        const picker = demo.getByRole('dialog', {
          name: adminText('media.chooseMany'),
          exact: true,
        });
        await expect(picker).toBeVisible();
        await openFolders(picker);
        const summary = picker.locator('footer [role=status]');
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 0 }));
        await expect(
          picker.getByRole('button', { name: adminText('media.confirm'), exact: true }),
        ).toBeDisabled();
        const filename = `picker-extra-${suffix}.png`;
        // Read the body in a route handler: CDP discards it of a response read after the page moved on.
        const upload = new Promise<{ id: string; status: number }>((resolve, reject) => {
          void page.route(
            url => url.pathname === '/api/admin/media',
            async route => {
              if (route.request().method() !== 'POST') return route.continue();
              try {
                const response = await journal.create(route.fetch({ maxRedirects: 0 }));
                const body = (await response.json()) as { id: string };
                await route.fulfill({ response, json: body });
                resolve({ id: body.id, status: response.status() });
              } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
              }
            },
          );
        });
        await picker.locator('bx-file-drop input[type=file]').setInputFiles({
          name: filename,
          mimeType: 'image/png',
          buffer: uniqueMediaImage(),
        });
        const { id: extraId, status: uploadStatus } = await upload;
        expect(uploadStatus).toBe(202);
        journal.requireOwned('image', extraId);
        const extra = picker.locator(`[data-media-id="${extraId}"]`).getByRole('checkbox');
        await expect(extra).toBeEnabled({ timeout: 90_000 });
        await extra.check();
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 1 }));
        await capture(
          page,
          'picker-inline-ready',
          'Upload an image inline and select it once ready',
          'The uploaded image has an enabled checkbox; count is 1 selected',
          picker,
        );
        await extra.uncheck();
        await picker
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(source);
        await picker
          .locator('bx-media-folders > .folders, bx-media-folder-tree')
          .getByRole('button', { name: source, exact: true })
          .click();
        const pickerFolderSize = picker.locator('bx-media-folders > bx-pagination select');
        await pickerFolderSize.selectOption('96');
        await expect(pickerFolderSize).toHaveValue('96');
        const order = [assetIds[2], assetIds[0], assetIds[1]];
        const names = ['sunset', renamed, 'forest'];
        const search = picker.getByRole('searchbox', {
          name: adminText('media.search'),
          exact: true,
        });
        await search.click();
        await expect(search).toBeFocused();
        for (const [index, id] of order.entries()) {
          if (!id) throw new Error('Missing multi-select image');
          const row = picker.locator(`[data-media-id="${id}"]`);
          const checkbox = row.getByRole('checkbox', { name: names[index], exact: true });
          await tabTo(page, checkbox);
          await page.keyboard.press('Space');
          await expect(checkbox).toBeFocused();
          await expect(checkbox).toBeChecked();
          expect(await checkbox.evaluate(element => element.matches(':focus-visible'))).toBe(true);
          await expect(
            row.getByLabel(adminText('media.selectionOrder', { order: index + 1 }), {
              exact: true,
            }),
          ).toHaveText(String(index + 1));
        }
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 3 }));
        await capture(
          page,
          'picker-three-selected',
          'Select sunset, lake and forest using Space in that order',
          'Count is 3 selected; image badges show selection positions 1, 2 and 3',
          picker,
        );
        await picker.getByRole('button', { name: adminText('media.root'), exact: true }).click();
        // Clicking at max must leave the checkbox unchecked, so do not use Playwright check().
        await extra.click();
        await expect(extra).not.toBeChecked();
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 3 }));
        await expect(picker.locator('footer [role=alert]')).toHaveText(
          adminText('media.selectionLimit', { max: 3 }),
        );
        await capture(
          page,
          'picker-limit',
          'Try a fourth image after changing folders',
          'The fourth stays unchecked, count stays 3, and the limit message explains how to continue',
          picker,
        );
        await expectNoAxeViolations(page, 'multiple media picker');
        await picker.getByRole('button', { name: adminText('media.confirm'), exact: true }).click();
        await expect(picker).not.toBeVisible();
        const confirmed = demo.getByRole('list', {
          name: adminText('media.selectedMany'),
          exact: true,
        });
        await expect(confirmed.getByRole('listitem')).toHaveText(names);
        await capture(
          page,
          'picker-confirmed-order',
          'Confirm the three images',
          'The demo lists sunset, lake and forest in exactly the chosen order',
          demo,
        );
        await opener.click();
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 0 }));
        await extra.check();
        await picker.getByRole('button', { name: adminText('media.cancel'), exact: true }).click();
        await expect(picker).not.toBeVisible();
        await expect(confirmed.getByRole('listitem')).toHaveText(names);
        await capture(
          page,
          'picker-cancelled',
          'Choose a different image then Cancel',
          'The dialog closes and the three previously confirmed images retain their order',
          demo,
        );
        await opener.click();
        await expect(summary).toHaveText(adminText('media.selectedCount', { count: 0 }));
        await extra.check();
        await page.keyboard.press('Escape');
        await expect(picker).not.toBeVisible();
        await expect(confirmed.getByRole('listitem')).toHaveText(names);
        await capture(
          page,
          'picker-escaped',
          'Choose a different image then press Escape',
          'Escape leaves the previously confirmed selection unchanged',
          demo,
        );
      });
      test('bulk moves, picker parity, public image and confirmed deletions', async ({
        page,
        blog,
      }) => {
        await adminPage(page, 'media');
        // Each Playwright test has its own storage, including in this serial journey.
        const library = page.locator('bx-media-browser');
        await library
          .locator('.collection bx-pagination')
          .getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true })
          .selectOption('48');
        await expect(page).toHaveURL(/[?&]limit=48(?:&|#|$)/);
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(source);
        const folderList = page.locator('bx-media-folders > .folders, bx-media-folder-tree');
        await folderList.getByRole('button', { name: source, exact: true }).click();
        const id = assetIds[0];
        if (!id) throw new Error('Missing selected media');
        const card = (): Locator => library.locator(`li[data-media-id="${id}"]`);
        const panel = page.locator('bx-media-detail');
        await expect(card()).toHaveCount(1);
        const beforeMoveReply = await page.request.get(
          new URL(`../api/admin/media/${id}`, REAL_ADMIN).href,
        );
        const beforeMove = (await beforeMoveReply.json()) as {
          id: string;
          variants: { url: string }[];
          publicUrl: string | null;
        };
        await openFolders(page);
        await expandFolder(library, source);
        const branchSize = library.locator('bx-media-navigator [data-branch] select').last();
        await branchSize.selectOption('96');
        await library
          .getByRole('button', { name: adminText('media.explorer.all'), exact: true })
          .click();
        await library
          .getByRole('button', { name: adminText('media.explorer.changeDestination'), exact: true })
          .click();
        const uploadDestination = page.getByRole('dialog', {
          name: adminText('media.explorer.uploadTo'),
          exact: true,
        });
        await uploadDestination
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(source);
        await uploadDestination.getByRole('button', { name: source, exact: true }).click();
        await expect(uploadDestination.locator('bx-pagination select')).toHaveValue('96');
        await uploadDestination
          .getByRole('button', { name: adminText('media.explorer.useDestination'), exact: true })
          .click();
        await library
          .locator('bx-media-navigator')
          .getByRole('button', { name: source, exact: true })
          .click();
        const singleId = assetIds[2];
        if (!singleId) throw new Error('Missing single image to move');
        const single = library.locator(`li[data-media-id="${singleId}"]`);
        await single
          .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
          .click();
        await panel.getByRole('button', { name: adminText('media.move'), exact: true }).click();
        const singleMove = page.getByRole('dialog', { name: adminText('media.move'), exact: true });
        await expect(singleMove.locator('bx-pagination select')).toHaveValue('96');
        await singleMove
          .locator('bx-media-folders > .folders, bx-media-folder-tree')
          .getByRole('button', { name: destination, exact: true })
          .click();
        await singleMove
          .getByRole('button', { name: adminText('media.moveHere'), exact: true })
          .click();
        await expect(singleMove).not.toBeVisible();
        await expect(panel).toHaveCount(0);
        await expect(single).toHaveCount(0);
        await expect(page.getByText(adminText('media.moved'), { exact: true })).toBeVisible();
        await capture(
          page,
          'admin-detail-moved',
          'Move sunset to the nested folder from its detail panel',
          'Images moved feedback is visible; the detail panel closes and sunset leaves the parent',
        );
        await library.getByRole('button', { name: adminText('media.undo'), exact: true }).click();
        await expect(single).toContainText(`${adminText('media.folder')}: ${source}`);
        const movingIds = assetIds.slice(0, 2);
        expect(movingIds).toHaveLength(2);
        for (const assetId of movingIds) {
          await library.locator(`li[data-media-id="${assetId}"]`).getByRole('checkbox').check();
        }
        await expectSelected(library, 2);
        await bulkAction(library, adminText('media.move'));
        const moveDialog = page.getByRole('dialog', { name: adminText('media.move'), exact: true });
        await expect(moveDialog.locator('bx-pagination select')).toHaveValue('96');
        const moveDestination = moveDialog
          .locator('bx-media-folders > .folders, bx-media-folder-tree')
          .getByRole('button', { name: destination, exact: true });
        await moveDestination.click();
        await moveDialog
          .getByRole('button', { name: adminText('media.moveHere'), exact: true })
          .click();
        await expect(card()).toHaveCount(0);
        for (const assetId of movingIds) {
          await expect(library.locator(`li[data-media-id="${assetId}"]`)).toHaveCount(0);
        }
        await capture(
          page,
          'admin-moved',
          'Select lake and forest and move both into the nested folder',
          'Both images leave their original folder; Undo move is available',
        );
        await library.getByRole('button', { name: adminText('media.undo'), exact: true }).click();
        await expect(card()).toHaveCount(1);
        for (const assetId of movingIds) {
          await expect(library.locator(`li[data-media-id="${assetId}"]`)).toHaveCount(1);
        }
        await capture(
          page,
          'admin-move-undone',
          'Undo the two-image move once',
          'Both images return to the original folder',
        );
        for (const assetId of movingIds) {
          await library.locator(`li[data-media-id="${assetId}"]`).getByRole('checkbox').check();
        }
        await library.getByRole('button', { name: adminText('media.move'), exact: true }).click();
        await moveDestination.click();
        await moveDialog
          .getByRole('button', { name: adminText('media.moveHere'), exact: true })
          .click();
        await expect(card()).toHaveCount(0);
        await library
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill(renamed);
        await chooseFilter(page, adminText('media.searchScope'), 'all');
        await expect(card()).toHaveCount(1);
        await expect(card()).toContainText(destination);
        await capture(
          page,
          'admin-all-folders-search',
          'Search the renamed image across all folders',
          'The image is found with its destination folder',
        );
        const assetReply = await page.request.get(
          new URL(`../api/admin/media/${id}`, REAL_ADMIN).href,
        );
        const asset = (await assetReply.json()) as {
          id: string;
          variants: { url: string }[];
          publicUrl: string | null;
        };
        expect(asset.id).toBe(beforeMove.id);
        expect(asset.variants).toEqual(beforeMove.variants);
        expect(asset.publicUrl).not.toBeNull();
        expect(asset.publicUrl).toBe(beforeMove.publicUrl);
        await adminPage(page, 'blog/new');
        await openLanguageTab(page);
        await page.getByLabel(adminText('admin.blog.title'), { exact: true }).fill(title);
        // A post's address is an explicit input (only pages get a generated one), so the journey names it.
        await page.getByLabel(adminText('admin.blog.slug'), { exact: true }).fill(slug);

        await page
          .getByLabel(adminText('admin.blog.excerpt'), { exact: true })
          .fill('A real image from the media library.');
        await page
          .getByLabel(adminText('admin.blog.body'), { exact: true })
          .fill('## Media journey\n\nA published image from the library.');
        await page
          .getByRole('button', { name: adminText('admin.blog.chooseImage'), exact: true })
          .click();
        const picker = page
          .locator('bx-media-picker')
          .getByRole('dialog', { name: adminText('media.choose'), exact: true });
        await expect(
          picker
            .locator('.collection bx-pagination')
            .getByRole('combobox', { name: adminText('pagination.pageSize'), exact: true }),
        ).toHaveValue('48');
        const filteredPicker = page.waitForResponse(response => {
          const url = new URL(response.url());
          return (
            url.pathname === '/api/admin/media' &&
            url.searchParams.get('q') === renamed &&
            url.searchParams.get('scope') === 'all'
          );
        });
        await picker
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill(renamed);
        await chooseFilter(page, adminText('media.searchScope'), 'all', picker);
        expect((await filteredPicker).status()).toBe(200);
        const choice = picker.locator(`li[data-media-id="${id}"]`);
        await picker.getByRole('button', { name: adminText('media.list'), exact: true }).click();
        await expect(choice).toContainText('lake.png');
        await expect(choice.getByRole('heading', { name: renamed, exact: true })).toBeVisible();
        await expect(choice).toContainText(
          `${adminText('media.folder')}: ${source} / ${destination}`,
        );
        const choose = choice.getByRole('button', { name: adminText('media.select'), exact: true });
        await choice.scrollIntoViewIfNeeded();
        await expect(choose).toBeEnabled();
        await expect(choose).toBeInViewport();
        await expect(choice.getByRole('heading', { name: renamed, exact: true })).toBeInViewport();
        await expect(choice.getByText('lake.png', { exact: true })).toBeInViewport();
        await expect(
          choice.getByText(`${adminText('media.folder')}: ${source} / ${destination}`, {
            exact: true,
          }),
        ).toBeInViewport();
        await capture(
          page,
          'admin-picker',
          'Find the same renamed image in the editor picker',
          'Complete result: title, lake.png, destination folder and enabled Use image control match the library',
          choice,
        );
        await choice.getByRole('button', { name: adminText('media.select'), exact: true }).click();
        await page.getByRole('button', { name: adminText('media.save'), exact: true }).click();
        await expect(page).toHaveURL(/\/admin\/content\/[0-9a-f-]+$/);
        postId = new URL(page.url()).pathname.split('/').at(-1);
        if (!postId) throw new Error('Saved media content is missing.');
        await blog.place(postId, slug, title);
        const listing = await blogAddress(page);
        await page
          .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
          .click();
        await page
          .getByRole('dialog', {
            name: adminText('admin.pages.area.publication.publishHeading', { title: title }),
            exact: true,
          })
          .getByRole('button', { name: adminText('admin.blog.publish'), exact: true })
          .click();
        await expect(
          page.locator('bx-admin-blog-editor .editor-toolbar').getByRole('status'),
        ).toHaveText(
          [adminText('admin.blog.publishedNotice'), adminText('admin.blog.liveWarning')].join(' '),
        );
        await capture(
          page,
          'admin-published',
          'Save and publish the post with its selected teaser',
          'The editor confirms publication',
        );
        await openBlogListing(page, listing);
        const postCard = page
          .locator('.post-card')
          .filter({ has: page.getByRole('link', { name: title, exact: true }) });
        const image = postCard.locator('bx-blog-teaser img');
        await image.scrollIntoViewIfNeeded();
        await expect(image).toBeVisible();
        await expect(image).toHaveAttribute('alt', 'A lake with a blue horizon');
        await expect(image).toHaveAttribute('src', asset.publicUrl ?? '');
        await expect
          .poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
        await capture(
          page,
          'site-blog-card',
          'Open the public blog',
          'The exact generated image loads; public teaser alt text is A lake with a blue horizon',
        );
        await postCard.getByRole('link', { name: title, exact: true }).click();
        await expect(page.locator('main h1')).toHaveText(title);
        await expect(page.locator('bx-blog-teaser img')).toHaveAttribute(
          'alt',
          'A lake with a blue horizon',
        );
        await page.locator('bx-blog-teaser img').scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            page
              .locator('bx-blog-teaser img')
              .evaluate(node => (node as HTMLImageElement).naturalWidth),
          )
          .toBeGreaterThan(0);
        await expect(page.locator('bx-blog-teaser img')).toHaveAttribute(
          'src',
          asset.publicUrl ?? '',
        );
        await capture(
          page,
          'site-article',
          'Open the published article',
          'The same image loads; public article teaser alt text is A lake with a blue horizon',
        );
        await adminPage(page, 'media');
        await page
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill(renamed);
        await chooseFilter(page, adminText('media.searchScope'), 'all');
        await card()
          .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
          .click();
        await panel
          .getByRole('button', { name: adminText('media.trash.move'), exact: true })
          .click();
        const deletion = page.getByRole('dialog', {
          name: messagePattern('media.trash.confirmMoveTitle', 'title', true),
        });
        await expect(deletion).toContainText(title);
        if (FIRST_LOCALE === 'en') {
          await expect(deletion).toContainText('This can be undone.');
          await expect(deletion).toContainText('Its usages stay intact.');
          await expect(deletion).toContainText('restored and released again');
        } else {
          await expect(deletion).toContainText(
            messagePattern('media.trash.confirmSingle', 'title'),
          );
        }
        await capture(
          page,
          'admin-used-delete-preview',
          'Request deletion of the used image',
          'Confirmation lists the published post using it',
        );
        const disposable = isDisposableMediaRun();
        if (disposable) {
          await deletion
            .getByRole('button', { name: adminText('media.confirm'), exact: true })
            .click();
          await expect(panel).toHaveCount(0);
          await gotoHydrated(page, `${listing}/${slug}`);
          await expect(page.locator('bx-blog-teaser img')).toHaveCount(0);
          await expect(page.locator('bx-blog-teaser')).toHaveCount(0);
          await expect(page.locator('bx-rich-text')).toContainText(
            'A published image from the library.',
          );
          await capture(
            page,
            'site-article-without-teaser',
            'Reopen the article after confirmed deletion',
            'The article body remains readable without an empty hero',
          );
          await openBlogListing(page, listing);
          await expect(postCard.locator('bx-blog-teaser .image-placeholder')).toBeVisible();
          await capture(
            page,
            'site-blog-fallback',
            'Return to the public blog',
            'The card also falls back safely',
          );
          await adminPage(page, `blog/${postId}`);
          if (FIRST_LOCALE === 'en') {
            await expect(page.locator('.teaser')).toContainText('This file is in the trash.');
            await expect(page.locator('.teaser')).toContainText('The content cannot be saved');
          } else {
            await expect(page.locator('.teaser')).toContainText(adminText('media.trash.reference'));
          }
          await expect(page.locator('.teaser bx-badge')).toHaveCount(0);
          await adminPage(page, 'media');
          await chooseFilter(page, adminText('media.trash.view'), 'trash');
          await page
            .getByRole('searchbox', { name: adminText('media.search'), exact: true })
            .fill(renamed);
          const retained = library.locator('li[data-media-id="' + id + '"]');
          await expect(retained.locator('.preview img')).toBeVisible();
          await retained
            .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ':') })
            .click();
          const trashViewer = page.locator('bx-media-viewer');
          await expect(trashViewer.locator('.viewer-image')).toBeVisible();
          const trashDetail = trashViewer.locator('bx-media-detail');
          await expect(
            trashDetail.getByRole('button', { name: adminText('media.save'), exact: true }),
          ).toHaveCount(0);
          await expect(
            trashDetail.getByRole('button', {
              name: adminText('media.releasePreview'),
              exact: true,
            }),
          ).toHaveCount(0);
          await expect(
            trashDetail.getByLabel(adminText('media.fieldTitle'), { exact: true }),
          ).toBeDisabled();
          await trashDetail
            .getByRole('button', { name: adminText('media.trash.restore'), exact: true })
            .click();
          const restoreOne = page.getByRole('dialog', {
            name: messagePattern('media.trash.confirmRestoreTitle', 'title', true),
          });
          await expect(restoreOne).toContainText(
            messagePattern('media.trash.confirmRestoreSingle', 'title'),
          );
          await expect(restoreOne).not.toContainText(
            adminText('media.trash.confirmRestore', { count: 1 }),
          );
          if (FIRST_LOCALE === 'en') await expect(restoreOne).not.toContainText('1 files');
          await restoreOne
            .getByRole('button', { name: adminText('media.cancel'), exact: true })
            .click();
          await trashDetail
            .getByRole('button', { name: adminText('media.trash.purge'), exact: true })
            .click();
          const purge = page.getByRole('dialog', {
            name: messagePattern('media.trash.confirmPurgeTitle', 'title', true),
          });
          await expect(purge).toContainText(title);
          await expect(purge).toContainText(messagePattern('media.confirmDelete', 'title'));
          await purge
            .getByRole('button', { name: adminText('media.confirm'), exact: true })
            .click();
          await expect(retained).toHaveCount(0);
          await chooseFilter(page, adminText('media.trash.view'), 'normal');
        } else {
          // A current preview can include another editor's post. Leave the teaser to guarded teardown.
          await deletion
            .getByRole('button', { name: adminText('media.cancel'), exact: true })
            .click();
          await expect(deletion).not.toBeVisible();
          await page
            .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
            .click();
          await expect(panel).toHaveCount(0);
          await expect(card()).toHaveCount(1);
        }
        await page
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill('');
        await page
          .getByRole('searchbox', { name: adminText('media.findFolder'), exact: true })
          .fill(source);
        await folderList.getByRole('button', { name: source, exact: true }).click();
        await folderAction(page, adminText('media.deleteFolder'), destination);
        const folderDeletion = page.getByRole('dialog', {
          name: adminText('media.folderRemoval.title', { name: destination }),
          exact: true,
        });
        await expect(folderDeletion).toContainText(
          disposable
            ? adminText('media.folderRemoval.filesOne', { count: 1 })
            : adminText('media.folderRemoval.filesMany', { count: 2 }),
        );
        await expect(
          folderDeletion.getByRole('button', {
            name: adminText('media.deleteFolder'),
            exact: true,
          }),
        ).toBeEnabled();
        await expect(
          folderDeletion.getByRole('button', { name: adminText('media.cancel'), exact: true }),
        ).toBeFocused();
        await capture(
          page,
          'admin-folder-trash-preview',
          'Request deletion of the nonempty nested folder',
          'The preview shows the server counts before confirmation',
          folderDeletion,
        );
        const remainingIds = assetIds.slice(1);
        expect(remainingIds).toHaveLength(2);
        const forestId = remainingIds[0];
        if (!forestId) throw new Error('Missing nested image');
        if (disposable) {
          await folderDeletion
            .getByRole('button', { name: adminText('media.deleteFolder'), exact: true })
            .click();
          await expect(folderDeletion).not.toBeVisible();
          await expect(page.getByRole('button', { name: destination, exact: true })).toHaveCount(0);
          await chooseFilter(page, adminText('media.trash.view'), 'trash');
          const trashedForest = library.locator('li[data-media-id="' + forestId + '"]');
          await expect(trashedForest).toContainText(
            adminText('media.folderRemoval.wasIn', { folder: destination }),
          );
          await expect(trashedForest.locator('.folder-path')).toHaveCount(0);
          await trashedForest
            .getByRole('button', { name: labelPattern(adminText('media.viewer.details'), ': ') })
            .click();
          await page
            .locator('bx-media-detail')
            .getByRole('button', { name: adminText('media.trash.restore'), exact: true })
            .click();
          const restoreFolderFile = page.getByRole('dialog', {
            name: messagePattern('media.trash.confirmRestoreTitle', 'title', true),
          });
          await expect(restoreFolderFile).toContainText(
            messagePattern('media.trash.confirmRestoreRoot', 'title', false, {
              folder: destination,
            }),
          );
          await restoreFolderFile
            .getByRole('button', { name: adminText('media.confirm'), exact: true })
            .click();
          await expect(trashedForest).toHaveCount(0);
          const restoredResponse = await page.request.get(
            new URL('/api/admin/media/' + forestId, REAL_ADMIN).href,
          );
          const restoredForest = (await restoredResponse.json()) as MediaAsset;
          expect(restoredForest.folderId).toBeNull();
          expect(restoredForest.releaseState).toBe('protected');
        } else {
          await folderDeletion
            .getByRole('button', { name: adminText('media.cancel'), exact: true })
            .click();
          await expect(folderDeletion).not.toBeVisible();
          await expect(
            folderList.getByRole('button', { name: destination, exact: true }),
          ).toBeVisible();
          await chooseFilter(page, adminText('media.trash.view'), 'trash');
        }
        // Move only the owned file back for the bulk checks, using its last confirmed revision.
        const { version } = journal.imageRevision(forestId);
        const siblingResponse = await page.request.get(
          new URL('/api/admin/media/' + remainingIds[1], REAL_ADMIN).href,
        );
        const survivingParent = ((await siblingResponse.json()) as MediaAsset).folderId;
        expect(survivingParent).not.toBeNull();
        if (!survivingParent) throw new Error('Missing parent folder');
        journal.requireOwned('folder', survivingParent);
        const moveBack = await journal.create(
          page.request.patch(new URL('/api/admin/media/' + forestId, REAL_ADMIN).href, {
            headers: {
              Origin: new URL(REAL_ADMIN).origin,
              'Content-Type': 'application/merge-patch+json',
            },
            data: { version, folderId: survivingParent },
          }),
          { version },
        );
        expect(moveBack.status()).toBe(200);
        await chooseFilter(page, adminText('media.trash.view'), 'normal');
        if (disposable) {
          await capture(
            page,
            'admin-folder-trashed-and-restored',
            'Restore the removed folder’s file from trash',
            'The former folder name is retained; restoration uses root and stays protected',
          );
        }
        await expect(library.locator('.asset')).toHaveCount(2);
        for (const assetId of remainingIds) {
          await library.locator(`li[data-media-id="${assetId}"]`).getByRole('checkbox').check();
        }
        await expectSelected(library, 2);
        await bulkAction(library, adminText('media.trash.move'));
        const bulkDeletion = page.getByRole('dialog', {
          name: adminText('media.trash.move'),
          exact: true,
        });
        await expect(bulkDeletion).toContainText(
          adminText('media.trash.confirmTrash', { count: 2 }),
        );
        await expect(
          bulkDeletion.getByRole('button', { name: adminText('media.confirm'), exact: true }),
        ).toBeEnabled();
        await capture(
          page,
          'admin-bulk-delete-preview',
          'Delete the two remaining selected images',
          'The confirmation names the number of images; files that are still in use would be skipped',
          bulkDeletion,
        );
        const bulkReply = page.waitForResponse(
          response =>
            new URL(response.url()).pathname === '/api/admin/media/bulk-trash' &&
            response.request().method() === 'POST',
        );
        await bulkDeletion
          .getByRole('button', { name: adminText('media.confirm'), exact: true })
          .click();
        const deleted = await bulkReply;
        expect(deleted.status()).toBe(200);
        expect(((await deleted.json()) as { summary: { ok: number } }).summary.ok).toBe(2);
        await expect(bulkDeletion).not.toBeVisible();
        await expect(
          page.getByText(
            adminText('admin.selection.result', {
              counts: adminText('admin.selection.counts.done.other', { count: 2 }),
            }),
            { exact: true },
          ),
        ).toBeVisible();
        await expect(library.locator('.asset')).toHaveCount(0);
        await expect(
          library.getByRole('heading', { name: adminText('media.empty'), exact: true }),
        ).toBeVisible();
        await capture(
          page,
          'admin-bulk-deleted',
          'Confirm deletion of both images',
          'Images deleted confirmation; the parent folder is empty and offers Upload files',
        );
        await chooseFilter(page, adminText('media.trash.view'), 'trash');
        await page
          .getByRole('searchbox', { name: adminText('media.search'), exact: true })
          .fill('');
        for (const assetId of remainingIds)
          await library
            .locator('li[data-media-id="' + assetId + '"]')
            .getByRole('checkbox')
            .check();
        await bulkAction(library, adminText('media.trash.purge'));
        const purgeRemaining = page.getByRole('dialog', {
          name: adminText('media.trash.purge'),
          exact: true,
        });
        await expect(purgeRemaining).toContainText(
          messagePattern('media.trash.confirmPurge', 'count'),
        );
        await purgeRemaining
          .getByRole('button', { name: adminText('media.confirm'), exact: true })
          .click();
        for (const assetId of remainingIds)
          await expect(library.locator('li[data-media-id="' + assetId + '"]')).toHaveCount(0);
        await chooseFilter(page, adminText('media.trash.view'), 'normal');
        finished = true;
        journal.keepForNextPhase = false;
      });
      test.afterEach(async ({ page, blog }, info) => {
        const origin = new URL(REAL_ADMIN).origin;
        let renewed = false;
        const cleanupRequest = async (send: () => Promise<APIResponse>): Promise<APIResponse> => {
          const reply = await send();
          if (evidence && account && reply.status() === 401 && !renewed) {
            renewed = true;
            await signInQa(page, account);
            // Stop polling again after reauthentication before retrying this exact request once.
            await page.goto('about:blank');
            return send();
          }
          return reply;
        };
        if (!evidence && account && (finished || info.status !== info.expectedStatus)) {
          blog.deleteAccount = account.email;
        }
        await finishMediaPhase(page, previousLanguage, cleanupRequest, async () => {
          releaseUploads?.();
          await page.unrouteAll({ behavior: 'wait' });
          if (finished || info.status !== info.expectedStatus) {
            // Stop UI polling before disposing the shared records, including an interrupted upload phase.
            await page.goto('about:blank');
            for (const id of pagingFolders.splice(0).reverse()) {
              const url = new URL('../api/admin/media-folders/' + id, REAL_ADMIN).href;
              const read = await cleanupRequest(() => page.request.get(url));
              expect(read.status()).toBe(200);
              const version = journal.folderVersion(id, await read.json());
              const removed = await cleanupRequest(() =>
                page.request.delete(url, {
                  headers: { Origin: origin, 'Content-Type': 'application/json' },
                  params: { version: String(version) },
                }),
              );
              expect(removed.status()).toBe(204);
            }
          }
          // The long-filename phase owns this unreferenced asset; do not leave it in the next phase's library.
          if (filenameAssetId) {
            await page.goto('about:blank');
            await removeMedia(
              page,
              filenameAssetId,
              journal.imageRevision(filenameAssetId),
              cleanupRequest,
            );
            filenameAssetId = undefined;
          }
        });
        if (evidence && evidenceState) evidenceState = await page.context().storageState();
      });
    });
}
