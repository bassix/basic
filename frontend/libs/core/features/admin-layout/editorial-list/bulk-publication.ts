import {
  type PageActionResult,
  type PageListItem,
  type PagePublicationApi,
  type PagePublishItem,
  type PublicationReference,
} from '@basic/api';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { adminMutation } from '../admin-save-recovery/admin-save-failure';

export interface PublicationPlan {
  readonly retainedDates: Map<string, string>;
  readonly drafts: PagePublishItem[];
  readonly images: PublicationReference[];
  readonly skipped: PageActionResult[];
  readonly batches: PagePublishItem[][];
  readonly warnings: { id: string; title: string; names: string[]; languages: readonly Locale[] }[];
}

export function checkDrafts(
  api: Pick<PagePublicationApi, 'checkSelection'>,
  rows: readonly Pick<PageListItem, 'id' | 'version'>[],
  locale: Locale,
  mayRelease: boolean,
): Observable<PublicationPlan> {
  const ids = rows.map(row => row.id);
  return adminMutation(api.checkSelection(ids, locale), 'outcome').pipe(
    map(({ items }): PublicationPlan => {
      const retainedDates = new Map<string, string>();
      const drafts: PagePublishItem[] = [];
      const checked = new Map(items.map(item => [item.id, item]));
      const skipped: PageActionResult[] = [];
      const images = new Map<string, PublicationReference>();
      const contents = new Map<string, string[]>();
      const warnings = new Map<string, PublicationPlan['warnings'][number]>();
      for (const { id, version } of rows) {
        const row = checked.get(id);
        const check = row?.check;
        const language = row?.language;
        const skip = (reason: string): void => {
          skipped.push({ id, reason, changed: false });
        };
        if (!check) {
          skip(row?.reason ?? 'check_failed');
          continue;
        }
        if (language?.state !== 'draft' || !language.hasTranslation) {
          skip(
            language?.state === 'published' || language?.state === 'scheduled'
              ? 'unchanged'
              : 'no_translation',
          );
          continue;
        }
        const checkRevision = check.checkRevisions?.[locale];
        if (!checkRevision || check.pageVersion !== version) {
          skip('version_conflict');
          continue;
        }
        if (check.blocked?.[0]) {
          skip(check.blocked[0].code);
          continue;
        }
        if (check.references.length && !mayRelease) {
          skip('forbidden');
          continue;
        }
        const releaseMedia = check.references.flatMap(image =>
          image.state === 'releasable' &&
          image.asset &&
          !image.asset.trashed &&
          image.version !== null
            ? [{ id: image.id, version: image.version }]
            : [],
        );
        if (check.truncated || releaseMedia.length !== check.references.length) {
          skip('publication_blocked');
          continue;
        }
        drafts.push({
          id,
          version,
          locale,
          revision: language.version,
          checkRevision,
          releaseMedia,
        });
        contents.set(id, check.contentVersions?.map(item => item.contentId) ?? []);
      }
      // A connected group cannot be split. Exclude it before asking for image consent.
      const batches = publicationBatches(drafts, contents).filter(batch => {
        if (publicationSize(batch) <= 32000) return true;
        for (const { id } of batch)
          skipped.push({ id, changed: false, reason: 'publication_blocked' });
        return false;
      });
      const eligible = batches.flat();
      for (const { id } of eligible) {
        const row = checked.get(id);
        const check = row?.check;
        if (!check) continue;
        if (row.retainedDate) retainedDates.set(id, row.retainedDate);
        for (const image of check.references) {
          const prior = images.get(image.id);
          images.set(
            image.id,
            prior ? { ...image, usedIn: [...prior.usedIn, ...image.usedIn] } : image,
          );
        }
        for (const content of check.sharedContents ?? []) {
          for (const page of content.pages) {
            const warning = warnings.get(page.pageId) ?? {
              id: page.pageId,
              title: page.title,
              names: [] as string[],
              languages: page.publishedLanguages,
            };
            if (!warning.names.includes(content.name)) warning.names.push(content.name);
            warnings.set(page.pageId, warning);
          }
        }
      }
      return {
        retainedDates,
        drafts: eligible,
        skipped,
        images: [...images.values()],
        batches,
        warnings: [...warnings.values()],
      };
    }),
  );
}

// Merge connected groups before applying the existing request limits.
export function publicationBatches(
  items: readonly PagePublishItem[],
  contents = new Map<string, string[]>(),
): PagePublishItem[][] {
  const groups: { ids: Set<string>; items: PagePublishItem[] }[] = [];
  for (const item of items) {
    const ids = new Set(contents.get(item.id));
    const group = { ids, items: [item] };
    for (let index = groups.length - 1; index >= 0; index--) {
      const prior = groups[index];
      if (!prior || ![...prior.ids].some(id => ids.has(id))) continue;
      for (const id of prior.ids) ids.add(id);
      group.items.unshift(...prior.items);
      groups.splice(index, 1);
    }
    groups.push(group);
  }
  const batches: PagePublishItem[][] = [];
  for (const group of groups) {
    const batch = batches.at(-1);
    if (
      !batch ||
      batch.length + group.items.length > 100 ||
      publicationSize([...batch, ...group.items]) > 32000
    )
      batches.push(group.items);
    else batch.push(...group.items);
  }
  return batches;
}

export function publicationSize(items: readonly PagePublishItem[]): number {
  return JSON.stringify({ action: 'publish', items }).length;
}
