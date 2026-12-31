import { Injectable, inject } from '@angular/core';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  type ContentAction,
  type ContentListPage,
  type ContentListQuery,
  type ContentSave,
  type ContentTrashCheck,
} from '../admin/content-administration';
import { type EditorContent } from '../admin/editor-pages';
import { type PageActionItem, type PageActionResult } from '../admin/page-administration';

import { FakePageStore } from './fake-editor-pages';

function textValues(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textValues).join(' ');
  if (value && typeof value === 'object')
    return Object.entries(value)
      .filter(([key]) => !/id$/i.test(key))
      .map(([, item]) => textValues(item))
      .join(' ');
  return '';
}
@Injectable({ providedIn: 'root' })
export class FakeContentAdministrationApi {
  public readonly source = FAKE_API_MARKER;
  private readonly store = inject(FakePageStore);
  private readonly options = inject(FAKE_API_OPTIONS);
  public list(query: ContentListQuery, locale: Locale): Observable<ContentListPage> {
    const all = [...this.store.contents.values()].map(content =>
      this.store.readContent(content.id, locale),
    );
    const matching = all.filter(
      row =>
        !query.search ||
        (row.name + ' ' + row.blocks.map(block => textValues(block.translations)).join(' '))
          .toLowerCase()
          .includes(query.search.toLowerCase()),
    );
    const rows = matching.filter(
      row =>
        row.trashed === (query.status === 'trash') &&
        (!query.usage || (query.usage === 'used' ? row.usedOnCount > 0 : row.usedOnCount === 0)) &&
        ((!query.state && !query.language) ||
          row.languages.some(
            language =>
              (!query.language || query.language === language.locale) &&
              (!query.state
                ? !['absent', 'not_planned'].includes(language.state)
                : query.state === 'changes'
                  ? language.state === 'published' && language.unpublishedChanges
                  : language.state === query.state),
          )),
    );
    rows.sort(
      (a, b) =>
        (query.sort === 'usage'
          ? a.usedOnCount - b.usedOnCount
          : query.sort === 'changed'
            ? a.version - b.version
            : a.name.localeCompare(b.name)) * (query.direction === 'asc' ? 1 : -1) ||
        a.id.localeCompare(b.id),
    );
    return fakeResponse(
      {
        total: rows.length,
        activeTotal:
          query.status === 'trash' ? matching.filter(row => !row.trashed).length : rows.length,
        trashTotal: matching.filter(row => row.trashed).length,
        page: query.page,
        pages: Math.max(1, Math.ceil(rows.length / query.pageSize)),
        items: rows
          .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
          .map(row => ({
            ...row,
            usedOn: row.usedOn.slice(0, 3),
            usedOnMore: Math.max(0, row.usedOnCount - 3),
            updatedAt: '2026-11-01T12:00:00Z',
          })),
      },
      this.options,
    );
  }
  public save(id: string | null, body: ContentSave): Observable<PageActionItem> {
    return this.respond(() => {
      const old = id ? this.store.readContent(id) : null;
      if (old?.trashed) throw new ApiError(409, { code: 'state_conflict' });
      if (old && body.version !== old.version)
        throw new ApiError(409, { code: 'version_conflict' });
      if (!body.name.trim() || body.name.length > 120 || !body.blocks.length)
        throw new ApiError(422, {
          violations: [{ field: !body.name.trim() ? 'name' : 'blocks', code: 'required' }],
        });
      const content: EditorContent = {
        id: id ?? this.store.id(),
        version: (old?.version ?? 0) + 1,
        name: body.name,
        type: 'section',
        blocks: body.blocks.map(block => ({ ...block, id: block.id ?? this.store.id() })),
        blockTypes: body.blocks.map(block => block.type),
        trashed: false,
        usedOn: [],
        usedOnCount: 0,
        languages: SUPPORTED_LOCALES.map(locale => {
          const previous = old?.languages.find(row => row.locale === locale);
          return {
            locale,
            state:
              previous?.state === 'published'
                ? 'published'
                : body.blocks.some(block => block.translations[locale])
                  ? 'draft'
                  : 'absent',
            unpublishedChanges: previous?.state === 'published',
          };
        }),
      };
      this.store.contents.set(content.id, content);
      return { id: content.id, version: content.version };
    });
  }
  public copy(id: string, name: string): Observable<PageActionItem> {
    return this.respond(() => {
      const old = this.store.readContent(id);
      if (old.trashed) throw new ApiError(409, { code: 'state_conflict' });
      const content = {
        ...old,
        id: this.store.id(),
        version: 1,
        name,
        usedOn: [],
        usedOnCount: 0,
        languages: old.languages.map(row => ({
          ...row,
          state: row.state === 'absent' ? ('absent' as const) : ('draft' as const),
          unpublishedChanges: false,
        })),
        blocks: old.blocks.map(block => ({ ...block, id: this.store.id() })),
      };
      this.store.contents.set(content.id, content);
      return { id: content.id, version: 1 };
    });
  }
  public trashCheck(id: string, locale: Locale): Observable<ContentTrashCheck> {
    return this.respond(() => {
      const content = this.store.readContent(id, locale);
      return { usedOnCount: content.usedOnCount, usedOn: content.usedOn };
    });
  }
  public change(item: PageActionItem, action: ContentAction): Observable<PageActionResult> {
    return this.respond(() => this.apply(item, action));
  }
  public bulk(
    action: ContentAction,
    items: readonly PageActionItem[],
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    return this.respond(() => ({
      items: items.map(item => {
        try {
          return this.apply(item, action);
        } catch (error: unknown) {
          return {
            id: item.id,
            changed: false,
            reason: error instanceof ApiError ? (error.code ?? 'unknown') : 'unknown',
          };
        }
      }),
    }));
  }
  private apply(item: PageActionItem, action: ContentAction): PageActionResult {
    const row = this.store.readContent(item.id);
    if (row.version !== item.version) throw new ApiError(409, { code: 'version_conflict' });
    if (action === 'delete' && !row.trashed) throw new ApiError(409, { code: 'state_conflict' });
    if ((action === 'trash') === row.trashed)
      return {
        id: item.id,
        changed: false,
        reason: row.trashed ? 'already_trashed' : 'not_trashed',
      };
    if (action === 'delete') {
      this.store.contents.delete(item.id);
      for (const page of this.store.pages.values())
        this.store.pages.set(page.id, {
          ...page,
          contents: page.contents.filter(content => content.contentId !== item.id),
        });
    } else
      this.store.contents.set(item.id, {
        ...row,
        version: row.version + 1,
        trashed: action === 'trash',
        languages: row.languages.map(language =>
          action === 'restore' && !['absent', 'not_planned'].includes(language.state)
            ? { ...language, state: 'draft', unpublishedChanges: false }
            : language,
        ),
      });
    return { id: item.id, changed: true, reason: null };
  }
  private respond<T>(work: () => T): Observable<T> {
    if (this.options.failWith !== null)
      return fakeFailure(new ApiError(this.options.failWith), this.options);
    try {
      return fakeResponse(work(), this.options);
    } catch (error: unknown) {
      return fakeFailure(error instanceof ApiError ? error : new ApiError(500), this.options);
    }
  }
}
