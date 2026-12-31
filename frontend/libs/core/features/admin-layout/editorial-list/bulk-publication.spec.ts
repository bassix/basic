import type { AdminLanguageState, PagePublishItem, PublicationCheck } from '@basic/api';
import { firstValueFrom, of } from 'rxjs';

import { checkDrafts, publicationBatches } from './bulk-publication';

const draft: AdminLanguageState = {
  locale: 'de',
  state: 'draft',
  version: 7,
  hasTranslation: true,
  publishAt: null,
  publishedAt: null,
  unpublishedChanges: false,
  transitions: ['published'],
};
const check: PublicationCheck = {
  references: [],
  truncated: false,
  limit: 200,
  releasableBy: [],
  pageVersion: 3,
  checkRevisions: { de: 'digest', en: 'other' },
};
it('binds only the requested language and isolates missing, blocked, failed and stale rows', async () => {
  const api = {
    checkSelection: (ids: readonly string[]) =>
      of({
        items: ids.map(id => ({
          id,
          language: id === 'missing' ? null : draft,
          ...(id === 'failed'
            ? {}
            : {
                check: {
                  ...check,
                  blocked: id === 'blocked' ? [{ code: 'needs_content' as const }] : [],
                },
              }),
        })),
      }),
  };
  const rows = ['missing', 'live', 'stale', 'blocked', 'failed'].map(id => ({
    id,
    version: id === 'stale' ? 2 : 3,
  }));
  const plan = await firstValueFrom(checkDrafts(api, rows, 'de', false));
  expect(plan.drafts).toEqual([
    {
      id: 'live',
      version: 3,
      locale: 'de',
      revision: 7,
      checkRevision: 'digest',
      releaseMedia: [],
    },
  ]);
  expect(plan.skipped.map(item => item.reason)).toEqual([
    'no_translation',
    'version_conflict',
    'needs_content',
    'check_failed',
  ]);
});
it('distinguishes scheduled and live translations from missing drafts and failed checks', async () => {
  const items = (['published', 'scheduled'] as const).map(state => ({
    id: state,
    language: { ...draft, state },
    check,
  }));
  const plan = await firstValueFrom(
    checkDrafts(
      { checkSelection: () => of({ items }) },
      items.map(({ id }) => ({ id, version: 3 })),
      'de',
      false,
    ),
  );
  expect(plan.skipped.map(row => row.reason)).toEqual(['unchanged', 'unchanged']);
  expect(plan.drafts).toEqual([]);
});

it('never offers an unnamed or unauthorized release', async () => {
  const api = {
    checkSelection: () =>
      of({
        items: [
          {
            id: 'page',
            language: draft,
            check: {
              ...check,
              references: [
                { id: 'image', state: 'releasable' as const, version: 2, asset: null, usedIn: [] },
              ],
            },
          },
        ],
      }),
  };
  for (const grant of [false, true]) {
    const plan = await firstValueFrom(checkDrafts(api, [{ id: 'page', version: 3 }], 'de', grant));
    expect(plan.drafts).toEqual([]);
    expect(plan.images).toEqual([]);
    expect(plan.skipped[0]?.reason).toBe(grant ? 'publication_blocked' : 'forbidden');
  }
});
it('does not ask for consent to a connected group too large to send', async () => {
  const items = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    language: draft,
    check: {
      ...check,
      checkRevisions: { de: 'x'.repeat(320) },
      contentVersions: [{ contentId: 'shared', version: 1 }],
    },
  }));
  const plan = await firstValueFrom(
    checkDrafts(
      { checkSelection: () => of({ items }) },
      items.map(({ id }) => ({ id, version: 3 })),
      'de',
      false,
    ),
  );
  expect(plan.drafts).toEqual([]);
  expect(plan.batches).toEqual([]);
  expect(plan.skipped).toHaveLength(100);
});

it('splits large approvals without dropping or duplicating a page', () => {
  const items: PagePublishItem[] = Array.from({ length: 101 }, (_, index) => ({
    id: String(index),
    version: 3,
    locale: 'en',
    revision: 0,
    checkRevision: 'a'.repeat(64),
    releaseMedia: Array.from({ length: 10 }, (_, i) => ({
      id: String(i).padStart(36, '0'),
      version: 1,
    })),
  }));
  const batches = publicationBatches(items);
  expect(batches.flat()).toEqual(items);
  for (const batch of batches) {
    expect(batch.length).toBeLessThanOrEqual(100);
    expect(JSON.stringify({ action: 'publish', items: batch }).length).toBeLessThanOrEqual(32000);
  }
});

it('keeps transitive shared content together across a request boundary', () => {
  const items = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    version: 1,
    locale: 'en' as const,
    revision: 0,
    checkRevision: 'a'.repeat(64),
    releaseMedia: [{ id: 'a'.repeat(180), version: 1 }],
  }));
  const groups = publicationBatches(
    items,
    new Map([
      ['0', ['a']],
      ['98', ['b']],
      ['99', ['a', 'b']],
    ]),
  );
  expect(groups.length).toBeGreaterThan(1);
  expect(groups.find(batch => batch.some(item => item.id === '0'))).toEqual(
    expect.arrayContaining([items[98], items[99]]),
  );
  expect(groups.flat()).toHaveLength(100);
});
