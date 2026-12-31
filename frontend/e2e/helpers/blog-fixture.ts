import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type APIResponse, expect, type Page } from '@playwright/test';

import { test as base } from './browser';
import { type CreationJournal } from './creation-journal';
import {
  checkPost,
  type OwnedContentPlacement,
  placeBlogContent,
  removeContentPlacements,
  removeMedia,
  removePost,
} from './managed-pages';
import { sql } from './native';
import { ADMIN_ORIGIN } from './real-admin';

interface Receipt extends OwnedContentPlacement {
  postVersion?: number;
}

interface BlogFixture {
  /** Puts a post into the listing for posts. After the test, passed or failed, its place and the post are removed. */
  place(id: string, slug: string, title: string): Promise<OwnedContentPlacement>;
  /** Pictures the journey uploaded, added as soon as the upload answered. They are removed for good after the post. */
  readonly media: string[];
  deleteAccount?: string;
}

/** Runs every step in order, also after one that failed. */
async function inOrder([step, ...rest]: (() => Promise<void> | void)[]): Promise<void> {
  if (!step) return;
  try {
    await step();
  } finally {
    await inOrder(rest);
  }
}

export const test = base.extend<{ journal: CreationJournal | undefined; blog: BlogFixture }>({
  journal: undefined,
  blog: [
    async ({ page, journal }, use, info) => {
      // A retry starts a new worker with a different outputPath but the same project and test id.
      const file = join(info.project.outputDir, `blog-${info.testId}.json`);
      const pending: Receipt[] =
        info.retry && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Receipt[]) : [];
      const confirmed = new Set<OwnedContentPlacement>();
      // Posts whose placement never came about, so that no receipt names them.
      const unplaced = new Set<string>();
      const restore = async (): Promise<void> => {
        for (const owned of [...pending].reverse()) {
          const id = owned.page.contentId;
          if (journal && id) {
            if (confirmed.has(owned)) {
              owned.postVersion = journal.postVersion(id);
              writeFileSync(file, JSON.stringify(pending), { mode: 0o600 });
            }
            if (!owned.postVersion) throw new Error('Missing post revision.');
            await checkPost(page, id, owned.postVersion, owned.page.id);
          }
          await removeContentPlacements(page, owned, undefined, undefined, !confirmed.has(owned));
          if (id) await removePost(page, id, undefined, owned.postVersion);
          pending.pop();
        }
        rmSync(file, { force: true });
      };
      let retryCleanup = pending.length > 0;
      const blog: BlogFixture = {
        media: [],
        async place(id, slug, title) {
          journal?.handoffPost(id);
          unplaced.add(id);
          if (retryCleanup) {
            await restore();
            retryCleanup = false;
          }
          const placement = placeBlogContent(page, id, slug, title, undefined, owned => {
            pending.push(Object.assign(owned, { postVersion: journal?.postVersion(id) }));
            unplaced.delete(id);
            mkdirSync(info.project.outputDir, { recursive: true });
            writeFileSync(file, JSON.stringify(pending), { mode: 0o600 });
          });
          const receipt = await (journal ? journal.track(placement) : placement);
          confirmed.add(receipt);
          return receipt;
        },
      };
      try {
        await use(blog);
      } finally {
        await journal?.settle();
        await inOrder([
          restore,
          ...[...unplaced].map(
            id => () => removePost(page, id, undefined, journal?.postVersion(id)),
          ),
          // A retained placement may still need either set of images.
          ...blog.media.map(id => () => {
            if (pending.length) return;
            // Evidence has one deletion path. Never let a caller's list bypass the journal.
            if (journal) return journal.requireOwned('image', id);
            return removeMedia(page, id);
          }),
          async () => {
            if (
              !pending.length &&
              journal &&
              (!journal.keepForNextPhase || info.status !== 'passed')
            ) {
              await journal.remove({
                post: id => removePost(page, id, undefined, journal?.postVersion(id)),
                image: id => removeMedia(page, id, journal.imageRevision(id)),
                folder: async id => {
                  const url = ADMIN_ORIGIN + '/api/admin/media-folders/' + id;
                  const read = await page.request.get(url);
                  if (read.status() === 404) return;
                  expect(read.status()).toBe(200);
                  const version = journal.folderVersion(id, await read.json());
                  const removed = await page.request.delete(url, {
                    headers: { Origin: ADMIN_ORIGIN, 'Content-Type': 'application/json' },
                    params: { version: String(version) },
                  });
                  expect(removed.status()).toBe(204);
                },
              });
            }
          },
          () => {
            if (blog.deleteAccount) sql('DELETE FROM app_user WHERE email = ?', blog.deleteAccount);
          },
        ]);
      }
    },
    { timeout: 60_000 },
  ],
});

export async function finishMediaPhase(
  page: Pick<Page, 'request'>,
  previousLanguage: { locale: string; localeChosen: boolean } | undefined,
  cleanupRequest: (send: () => Promise<APIResponse>) => Promise<APIResponse>,
  cleanup: () => Promise<void>,
): Promise<void> {
  const failures: unknown[] = [];
  try {
    await cleanup();
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      if (previousLanguage) {
        const restored = await cleanupRequest(() =>
          page.request.patch(ADMIN_ORIGIN + '/api/me', {
            headers: { Origin: ADMIN_ORIGIN, 'Content-Type': 'application/merge-patch+json' },
            data: previousLanguage,
          }),
        );
        expect(restored.status()).toBe(200);
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length)
    throw new AggregateError(failures, 'Media cleanup and language restoration failed.');
}

export function isDisposableMediaRun(): boolean {
  return process.env['E2E_NATIVE_MAIL'] === '1' && !process.env['UX_EVIDENCE_DIR'];
}

// Start before the first action, even in phases that never place a post.
// Teardown belongs to blog so its account remains signed in through the last DELETE.
export const mediaTest = test.extend<{ recordCreates: void }>({
  recordCreates: [
    async ({ page, journal, blog: _blog }, use) => {
      if (!journal) throw new Error('Missing media journal.');
      const matches = (url: URL): boolean => journal.matches(url);
      // The upload delay handler calls fallback while afterEach removes all page routes.
      // Keep the journal on the context until those requests have finished.
      const context = page.context();
      await context.route(matches, async route => {
        const request = route.request();
        if (!['POST', 'PATCH', 'DELETE'].includes(request.method())) return route.fallback();
        if (!isDisposableMediaRun()) {
          const url = new URL(request.url());
          if (
            (request.method() === 'POST' &&
              /^\/api\/admin\/media\/[^/]+\/trash$/.test(url.pathname)) ||
            (request.method() === 'DELETE' && /^\/api\/admin\/media\/[^/]+$/.test(url.pathname)) ||
            (request.method() === 'DELETE' &&
              url.pathname.startsWith('/api/admin/media-folders/') &&
              url.searchParams.getAll('recursive').includes('true'))
          )
            return route.abort();
        }
        const data = request.postDataBuffer();
        if (data?.includes(Buffer.from('name="replaceId"'))) {
          throw new Error('A replacement does not create an owned image.');
        }
        const body =
          data?.subarray(0, 1).toString() === '{'
            ? (request.postDataJSON() as Parameters<CreationJournal['create']>[1])
            : {};
        const response = await journal.create(route.fetch({ maxRedirects: 0 }), body);
        await route.fulfill({ response });
      });
      try {
        await use();
      } finally {
        await context.unroute(matches);
      }
    },
    { auto: true, timeout: 60_000 },
  ],
});
