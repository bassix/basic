/// <reference types="node" />
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { expect, type Page } from '@playwright/test';

import {
  type MediaAsset,
  type MediaBulkItemsResult,
} from '../../libs/core/contexts/media/api/admin/media';
import { type AdminAccount } from '../helpers/admin';
import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/browser';
import { bulkAction, bulkBar, expectSelected } from '../helpers/bulk-bar';
import { uniqueMediaImage } from '../helpers/media-image';
import { resetLimits } from '../helpers/native';
import { ADMIN_ORIGIN, createAdmin, REAL_ADMIN, RUN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

// Screenshots of the selection, the result list and the upload dock (#970) only when this directory is set.
const shots = process.env['MEDIA_BULK_SHOTS'];
const scenarios = shots
  ? [390, 1024, 1440].flatMap(width =>
      (['light', 'dark'] as const).map(scheme => ({ width, scheme })),
    )
  : [{ width: 1440, scheme: 'light' as const }];
const api = (path: string): string => new URL(path, REAL_ADMIN).href;
// Every API call of this journey is bounded: a stalled server must fail the step, not consume the whole test budget.
const CALL = { timeout: 15_000 };
const mutation = {
  Origin: ADMIN_ORIGIN,
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
};

test.describe.configure({ mode: 'serial' });
// Without a limit one stuck click waits for the whole test budget and hides the cause.
test.use({ actionTimeout: 20_000, navigationTimeout: 30_000 });

for (const { width, scheme } of scenarios) {
  test(`bulk release and the upload dock at ${width}px in ${scheme}`, async ({ page, request }) => {
    test.setTimeout(200_000);
    const suffix = `${RUN}-${width}-${scheme}`;
    const names = Array.from({ length: 5 }, (_, index) => `bulk-${suffix}-${index + 1}.png`);
    // Failed sign-ins of earlier journeys must not throttle this one, as in the other media journeys.
    resetLimits();
    const account: AdminAccount = createAdmin(`bulk-${width}-${scheme}`);
    const ids = new Map<string, string>();
    // Pictures of this journey that fill the gallery beyond the viewport, so that the measurement below does not depend
    // on what the library holds: with a few pictures the pagination under the gallery is in view and moves with a new row.
    const rows: string[] = [];
    const shot = async (name: string, focus?: string): Promise<void> => {
      if (!shots) return;
      if (focus)
        await page
          .locator(focus)
          .first()
          .evaluate(node => node.scrollIntoView({ block: 'center' }));
      mkdirSync(resolve(shots), { recursive: true });
      await page.screenshot({
        path: join(resolve(shots), `${name}-${width}-${scheme}.png`),
        animations: 'disabled',
        mask: [page.locator('bx-menu-button.user')],
      });
    };
    // One list read answers for all five files (status, version, release state), instead of one request per file.
    const library = async (prefix = `bulk-${suffix}`): Promise<MediaAsset[]> =>
      (
        (await (
          await page.request.get(
            api(`/api/admin/media?scope=all&limit=96&q=${encodeURIComponent(prefix)}`),
            CALL,
          )
        ).json()) as { items: MediaAsset[] }
      ).items;
    const read = async (id: string): Promise<MediaAsset> => {
      const found = (await library()).find(item => item.id === id);
      if (!found) throw new Error('The uploaded image is missing from the library');
      return found;
    };
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
    await page.addInitScript(() => {
      const holder = window as unknown as { __cls: number; __shifts: string[] };
      holder.__cls = 0;
      holder.__shifts = [];
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          const shift = entry as unknown as {
            value: number;
            hadRecentInput: boolean;
            sources: { node?: Element; previousRect: DOMRect; currentRect: DOMRect }[];
          };
          if (shift.hadRecentInput) continue;
          holder.__cls += shift.value;
          holder.__shifts.push(
            `${shift.value.toFixed(4)} ${shift.sources
              .map(
                source =>
                  `${source.node?.tagName ?? '?'}.${source.node?.className ?? ''}[y ${Math.round(source.previousRect.y)}>${Math.round(source.currentRect.y)}, h ${Math.round(source.previousRect.height)}>${Math.round(source.currentRect.height)}]`,
              )
              .join(' + ')}`,
          );
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    try {
      await signIn(page, account);
      for (let index = 1; index <= 18; index++) {
        const uploaded = await page.request.post(api('/api/admin/media'), {
          ...CALL,
          headers: { Origin: ADMIN_ORIGIN, 'X-Requested-With': 'XMLHttpRequest' },
          multipart: {
            file: {
              name: `rows-${suffix}-${index}.png`,
              mimeType: 'image/png',
              buffer: uniqueMediaImage(),
            },
          },
        });
        expect(uploaded.ok(), await uploaded.text()).toBe(true);
        rows.push(((await uploaded.json()) as MediaAsset).id);
      }
      await expect
        .poll(
          async () =>
            (await library(`rows-${suffix}`)).filter(item => item.status === 'ready').length,
          { timeout: 90_000 },
        )
        .toBe(rows.length);
      page.on('response', async response => {
        if (
          new URL(response.url()).pathname === '/api/admin/media' &&
          response.request().method() === 'POST'
        ) {
          const asset = (await response.json()) as MediaAsset;
          const name = asset.filename;
          if (name && names.includes(name)) ids.set(name, asset.id);
        }
      });
      await page.goto(api('media'));
      await expect(
        page.locator('bx-media-browser .gallery, bx-media-browser bx-empty-state'),
      ).toBeVisible();
      await expect(page.locator('bx-media-browser bx-list-rows[aria-busy="true"]')).toHaveCount(0);
      const pagination = await page.locator('bx-media-browser bx-pagination').boundingBox();
      expect(pagination?.y ?? 0, 'the pagination is below the viewport').toBeGreaterThan(900);

      // Five files at once: the dock shows the progress, and the gallery grows once, by the rows of the new files.
      await page.evaluate(() => {
        const holder = window as unknown as {
          __cls: number;
          __shifts: string[];
          __heights: number[];
        };
        holder.__cls = 0;
        holder.__shifts = [];
        holder.__heights = [];
        const gallery = document.querySelector('bx-media-browser .gallery');
        if (!gallery) throw new Error('Missing gallery');
        new ResizeObserver(() => {
          const height = Math.round(gallery.getBoundingClientRect().height);
          if (holder.__heights.at(-1) !== height) holder.__heights.push(height);
        }).observe(gallery);
      });
      await page.locator('bx-media-upload input[type=file]').setInputFiles(
        names.map(name => ({
          name,
          mimeType: 'image/png',
          buffer: uniqueMediaImage(),
        })),
      );
      const dock = page.locator('bx-media-upload-dock .dock');
      await expect(dock).toBeVisible();
      await shot('upload-dock-open');
      await expect(dock.locator('.queue-summary')).toHaveText(
        adminText('media.dock.summary', { done: 5, total: 5 }),
        {
          timeout: 100_000,
        },
      );
      await shot('upload-dock-finished');
      await expect(page.locator('bx-media-browser .asset.placeholder')).toHaveCount(0);
      const { shift, sources, heights } = await page.evaluate(() => {
        const holder = window as unknown as {
          __cls: number;
          __shifts: string[];
          __heights: number[];
        };
        return { shift: holder.__cls, sources: holder.__shifts, heights: holder.__heights };
      });
      expect(heights, `heights of the gallery: ${heights.join(', ')}`).toHaveLength(2);
      expect(shift, `layout shifts during the upload: ${sources.join('; ')}`).toBeLessThan(0.01);
      // The dock floats above the gallery cards: its buttons are what the pointer reaches, and the click needs no force.
      const collapse = dock.getByRole('button', {
        name: adminText('media.dock.collapse'),
        exact: true,
      });
      await collapse.scrollIntoViewIfNeeded();
      expect(
        await collapse.evaluate(node => {
          const box = node.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return hit !== null && node.contains(hit);
        }),
        'the dock button is not covered by a gallery card',
      ).toBe(true);
      await collapse.click();
      await expect(dock.locator('.queue')).toBeHidden();
      await shot('upload-dock-collapsed');
      expect(ids.size).toBe(5);

      // Author alt text for four files; the fourth stays without one, so its release is refused.
      await expect
        .poll(async () => (await library()).filter(item => item.status === 'ready').length, {
          timeout: 90_000,
        })
        .toBe(5);

      // On a phone the bulk bar stands at the lower edge, where the upload window is: both stay in reach (issue 2614).
      await page.locator('bx-media-browser .asset input').first().check();
      for (const control of await bulkBar(page).getByRole('button').all())
        await control.click({ trial: true });
      await dock
        .getByRole('button', { name: adminText('media.dock.expand'), exact: true })
        .click({ trial: true });
      await bulkBar(page).locator('.clear button').click();
      for (const [index, name] of names.entries()) {
        if (index === 3) continue;
        const id = ids.get(name) ?? '';
        const patched = await page.request.patch(api(`/api/admin/media/${id}`), {
          ...CALL,
          headers: { ...mutation, 'Content-Type': 'application/merge-patch+json' },
          data: {
            version: (await read(id)).version,
            alt: { [FIRST_LOCALE]: `Bulk test image ${index + 1}` },
          },
        });
        expect(patched.status()).toBe(200);
      }
      await page.goto(api('media'));
      await page.getByRole('searchbox', { name: adminText('media.search') }).fill(`bulk-${suffix}`);
      const tile = (index: number) =>
        page.locator(`li[data-media-id="${ids.get(names[index] ?? '')}"]`);
      // Exactly our five files remain once the debounced search has been applied.
      await expect(page.locator('bx-media-browser .gallery > .asset')).toHaveCount(5);
      for (let index = 0; index < 5; index++) await expect(tile(index)).toBeVisible();

      // Select three and release them in one action.
      for (const index of [0, 1, 2]) await tile(index).locator('input[type=checkbox]').check();
      await expectSelected(page, 3);
      await shot('selection-action-bar', 'bx-list-toolbar');
      await bulkAction(page, adminText('media.bulk.release'));
      // one wording for every bulk confirmation (#1834): the action and the count in the title, the consequence in the text
      const confirm = (count: number) =>
        page.getByRole('dialog', {
          name: adminText('admin.selection.confirmation.other', {
            action: adminText('media.bulk.release'),
            count,
          }),
          exact: true,
        });
      await expect(confirm(3)).toContainText(adminText('media.bulk.releaseHelp'));
      await confirm(3)
        .getByRole('button', { name: adminText('media.bulk.release'), exact: true })
        .click();
      await expect(
        page.getByText(adminText('media.bulk.released', { count: 3 }), { exact: true }),
      ).toBeVisible();
      // A batch without a failure answers with that toast alone: no result dialog.
      await expect(
        page.getByRole('dialog', { name: adminText('media.bulk.resultTitle'), exact: true }),
      ).toBeHidden();
      for (const index of [0, 1, 2]) {
        const released = await read(ids.get(names[index] ?? '') ?? '');
        expect(released.releaseState).toBe('public');
        // Anyone, without a session, gets the public preview.
        const preview = await request.get(api(released.publicUrl ?? '/missing'));
        expect(preview.status()).toBe(200);
        expect(preview.headers()['content-type']).toContain('image/webp');
      }

      // Only a described file is released: a file name is no alt text (issue 2598).
      await expectSelected(page, 0);
      for (const index of [3, 4]) await tile(index).locator('input[type=checkbox]').check();
      await bulkAction(page, adminText('media.bulk.release'));
      const batch = page.waitForResponse(
        response =>
          response.url() === api('/api/admin/media/bulk-release') &&
          response.request().method() === 'POST',
      );
      await confirm(2)
        .getByRole('button', { name: adminText('media.bulk.release'), exact: true })
        .click();
      const answer = await batch;
      expect(answer.status()).toBe(200);
      expect(((await answer.json()) as MediaBulkItemsResult).summary).toEqual({
        ok: 1,
        unchanged: 0,
        failed: 1,
      });
      // A failed file opens the result dialog and stays selected.
      const outcome = page.getByRole('dialog', {
        name: adminText('media.bulk.resultTitle'),
        exact: true,
      });
      await expect(outcome).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(outcome).toBeHidden();
      await expectSelected(page, 1);
      await bulkBar(page).locator('.clear button').click();
      const undescribed = await read(ids.get(names[3] ?? '') ?? '');
      const authored = await read(ids.get(names[4] ?? '') ?? '');
      expect(undescribed.releaseState).toBe('protected');
      expect(undescribed.alt).toEqual({});
      expect(authored.releaseState).toBe('public');
      expect(authored.alt[FIRST_LOCALE]).toBe('Bulk test image 5');
      await expectSelected(page, 0);
      await shot('bulk-release-success');

      // Withdraw one release: the dashboard's "not released" view lists it beside the refused file and excludes
      // the released ones.
      const withdrawn = await page.request.post(api(`/api/admin/media/${authored.id}/release`), {
        ...CALL,
        headers: mutation,
        data: { version: authored.version, released: false },
      });
      expect(withdrawn.status()).toBe(200);
      await page.goto(api('media?released=false'));
      await page.getByRole('searchbox', { name: adminText('media.search') }).fill(`bulk-${suffix}`);
      await expect(tile(3)).toBeVisible();
      await expect(tile(4)).toBeVisible();
      for (const index of [0, 1, 2]) await expect(tile(index)).toHaveCount(0);
      // The chip of an active filter carries the same words in its "Remove" button.
      await expect(page.getByLabel(adminText('media.releaseFilter'), { exact: true })).toHaveValue(
        'unreleased',
      );
    } finally {
      // Own data only: remove what this run uploaded, whatever happened; cleanup itself never outlasts the test.
      try {
        const own = [...(await library()), ...(await library(`rows-${suffix}`))]
          .filter(item => [...ids.values(), ...rows].includes(item.id))
          .map(item => ({ id: item.id, version: item.version }));
        if (own.length > 0) {
          const trashed = await page.request.post(api('/api/admin/media/bulk-trash'), {
            ...CALL,
            headers: mutation,
            data: { items: own },
          });
          expect(trashed.status(), await trashed.text()).toBe(200);
          const retained = await Promise.all(
            own.map(async row => {
              const response = await page.request.get(api('/api/admin/media/' + row.id), CALL);
              expect(response.status(), await response.text()).toBe(200);
              const item = (await response.json()) as MediaAsset;
              expect(item.trashed).toBe(true);
              return { id: item.id, version: item.version };
            }),
          );
          const purged = await page.request.post(api('/api/admin/media/bulk-delete'), {
            ...CALL,
            headers: mutation,
            data: { items: retained },
          });
          expect(purged.status(), await purged.text()).toBe(200);
          expect(((await purged.json()) as MediaBulkItemsResult).summary.failed).toBe(0);
        }
      } catch {
        // the first error of the journey is the one worth reading
      }
    }
  });
}

export type { Page };
