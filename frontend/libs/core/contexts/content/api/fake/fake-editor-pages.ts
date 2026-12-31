import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, inject } from '@angular/core';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { type Observable, switchMap } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { fakeSignedIn } from '../../../accounts/api/fake/fake-auth';
import { type SitePublic } from '../../../website/api/site';
import { blogSlug } from '../../admin/publication/blog-slug';
import { type AdminLanguageState } from '../admin/content-languages';
import {
  type ContentPickerPage,
  type EditorContent,
  type EditorContentChange,
  type EditorPage,
  type EditorPageChange,
  type EditorPageChoices,
  type EditorPagesApi,
  type EditorPageTranslation,
} from '../admin/editor-pages';
import {
  type PageAction,
  type PageActionItem,
  type PageActionResult,
  type PageListPage,
  type PageListQuery,
  type PagePublishItem,
} from '../admin/page-administration';
import { type AdminNavigation } from '../navigation';
import { type StructureRootCatalog } from '../structure-roots';

import { FakeContentAdministrationApi } from './fake-content-administration';

function language(locale: Locale, published = false): AdminLanguageState {
  return {
    locale,
    state: published ? 'published' : 'draft',
    version: 1,
    hasTranslation: true,
    publishAt: null,
    publishedAt: published ? '2026-11-01T12:00:00Z' : null,
    unpublishedChanges: false,
    transitions: ['draft', 'published', 'not_planned'],
  };
}
function translation(locale: Locale, title: string, slug: string): EditorPageTranslation {
  return {
    locale,
    title,
    slug,
    slugAutomatic: false,
    excerpt: '',
    seoTitle: '',
    metaDescription: '',
    noindex: false,
    nofollow: false,
    path: `/${locale}/${slug}`,
    parentPath: `/${locale}/`,
    formerPaths: [],
  };
}
/** Shared in-memory records keep the list and editor consistent in the fake admin. */
@Injectable({ providedIn: 'root' })
export class FakePageStore {
  public readonly pages = new Map<string, EditorPage>();
  public readonly contents = new Map<string, EditorContent>();
  private sequence = 0;
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;
  public readContent(id: string, locale: Locale = 'en'): EditorContent {
    const content = this.contents.get(id);
    if (!content) throw new ApiError(404, { code: 'not_found' });
    const pages = [...this.pages.values()].filter(
      page => !page.trashed && page.contents.some(row => row.contentId === id),
    );
    const account = fakeSignedIn(this.storage);
    return {
      ...content,
      usedOnCount: pages.length,
      usedOn:
        account && !account.permissions.includes('page.read')
          ? []
          : pages.map(page => {
              const translation =
                page.translations.find(row => row.locale === locale) ?? page.translations[0];
              return {
                pageId: page.id,
                title: translation?.title ?? '',
                path: translation?.path ?? '',
                type: page.type,
                publishedLanguages: page.trashed
                  ? []
                  : page.languages.filter(row => row.state === 'published').map(row => row.locale),
              };
            }),
    };
  }
  public id(): string {
    return `00000000-0000-4000-8000-${String(++this.sequence).padStart(12, '0')}`;
  }
  constructor() {
    for (const type of ['page', 'post', 'listing', 'page'] as const) {
      const id = this.id();
      const title =
        type === 'listing'
          ? 'Journal'
          : type === 'post'
            ? 'A new beginning'
            : this.pages.size === 0
              ? 'Services'
              : 'Archived page';
      const slug = title.toLowerCase().replaceAll(' ', '-');
      this.pages.set(id, {
        id,
        version: 1,
        publicationRevision: id,
        type,
        listingType: type === 'listing' ? 'blog' : null,
        entryId: id,
        root: 'nav:main',
        home: false,
        trashed: this.pages.size === 3,
        translations: [
          translation('en', title, slug),
          translation('de', title, slug),
          translation('fr', title, slug),
        ],
        languages: [language('en', true), language('de', true), language('fr')],
        contents: [],
        teaserMediaId: null,
        visibleFrom: null,
        visibleUntil: null,
        publishedAt: type === 'post' ? '2026-11-01T12:00:00Z' : null,
        categoryIds: [],
        tagIds: [],
      });
    }
  }
}
@Injectable()
export class FakePageAdministrationApi {
  public readonly source = FAKE_API_MARKER;
  private readonly store = inject(FakePageStore);
  private readonly options = inject(FAKE_API_OPTIONS);
  public list(query: PageListQuery, locale: Locale): Observable<PageListPage> {
    const trash = query.status === 'trash';
    const pages = [...this.store.pages.values()];
    const matching = pages.filter(
      page =>
        (!query.type || page.type === query.type) &&
        (!query.category || page.categoryIds.includes(query.category)) &&
        (!query.tag || page.tagIds.includes(query.tag)) &&
        (!query.search ||
          page.translations.some(row =>
            `${row.title} ${row.excerpt}`.toLowerCase().includes(query.search.toLowerCase()),
          ) ||
          page.contents.some(row =>
            JSON.stringify(this.store.contents.get(row.contentId)?.blocks ?? [])
              .toLowerCase()
              .includes(query.search.toLowerCase()),
          )),
    );
    const selected = matching.filter(
      page =>
        page.trashed === trash &&
        ((!query.state && !query.language) ||
          page.languages.some(
            row =>
              (!query.language || row.locale === query.language) &&
              (!query.state ||
                (query.state === 'changes' ? row.unpublishedChanges : row.state === query.state)),
          )),
    );
    selected.sort((a, b) => {
      if (query.sort === 'publication') {
        const missing = Number(a.publishedAt === null) - Number(b.publishedAt === null);
        const instant =
          Date.parse(a.publishedAt ?? '1970-01-01T00:00:00Z') -
          Date.parse(b.publishedAt ?? '1970-01-01T00:00:00Z');
        return (
          missing || instant * (query.direction === 'asc' ? 1 : -1) || b.id.localeCompare(a.id)
        );
      }
      const value = (page: EditorPage): string =>
        query.sort === 'type'
          ? page.type
          : query.sort === 'state'
            ? (page.languages[0]?.state ?? '')
            : query.sort === 'changed'
              ? String(page.version)
              : (page.translations.find(row => row.locale === locale)?.title ?? '');
      return value(a).localeCompare(value(b)) * (query.direction === 'asc' ? 1 : -1);
    });
    return fakeResponse(
      {
        total: selected.length,
        activeTotal: trash ? matching.filter(page => !page.trashed).length : selected.length,
        trashTotal: matching.filter(page => page.trashed).length,
        page: query.page,
        pages: Math.max(1, Math.ceil(selected.length / query.pageSize)),
        items: selected
          .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
          .map(page => {
            const row =
              page.translations.find(row => row.locale === locale) ?? page.translations[0];
            return {
              id: page.id,
              version: page.version,
              publicationRevision: page.publicationRevision,
              type: page.type,
              listingType: page.listingType ?? null,
              publishedAt: page.publishedAt,
              home: page.home,
              hasDescendants: false,
              trashed: page.trashed,
              title: row?.title ?? '',
              path: row?.path ?? null,
              locale: row?.locale ?? locale,
              fallbackLocale: row?.locale !== locale ? (row?.locale ?? null) : null,
              languages: page.languages,
              entryId: page.entryId,
              root: page.root,
              publicUrl:
                !page.trashed && page.languages.some(row => row.state === 'published')
                  ? (row?.path ?? null)
                  : null,
              updatedAt: '2026-11-01T12:00:00Z',
            };
          }),
      },
      this.options,
    );
  }
  public change(
    item: PageActionItem,
    action: PageAction,
    _confirmPaths = false,
  ): Observable<PageActionResult> {
    if (this.options.failWith !== null)
      return fakeFailure(new ApiError(this.options.failWith), this.options);
    try {
      return fakeResponse(this.apply(item, action), this.options);
    } catch (error: unknown) {
      return fakeFailure(error instanceof ApiError ? error : new ApiError(500), this.options);
    }
  }
  public publish(
    items: readonly PagePublishItem[],
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    if (this.options.failWith !== null)
      return fakeFailure(new ApiError(this.options.failWith), this.options);
    const results = items.map((item): PageActionResult => {
      const page = this.store.pages.get(item.id);
      const language = page?.languages.find(row => row.locale === item.locale);
      if (!page || page.trashed || !language)
        return { id: item.id, changed: false, reason: 'not_found' };
      if (page.version !== item.version || language.version !== item.revision)
        return { id: item.id, changed: false, reason: 'version_conflict' };
      if (language.state !== 'draft')
        return { id: item.id, changed: false, reason: 'transition_not_allowed' };
      this.store.pages.set(item.id, {
        ...page,
        languages: page.languages.map(row =>
          row === language
            ? {
                ...row,
                state: 'published',
                publishedAt: new Date().toISOString(),
                version: row.version + 1,
                unpublishedChanges: false,
              }
            : row,
        ),
      });
      return { id: item.id, changed: true, reason: null };
    });
    return fakeResponse({ items: results }, this.options);
  }
  public bulk(
    action: PageAction,
    items: readonly PageActionItem[],
    _confirmPaths = false,
  ): Observable<{ readonly items: readonly PageActionResult[] }> {
    if (this.options.failWith !== null)
      return fakeFailure(new ApiError(this.options.failWith), this.options);
    return fakeResponse(
      {
        items: items.map(item => {
          try {
            return this.apply(item, action);
          } catch (error: unknown) {
            const failure = error instanceof ApiError ? error : new ApiError(500);
            return {
              id: item.id,
              changed: false,
              reason: failure.code ?? 'unknown',
              path: failure.editor?.collision?.path,
              pageTitle: failure.editor?.collision?.title,
            };
          }
        }),
      },
      this.options,
    );
  }
  private apply(item: PageActionItem, action: PageAction): PageActionResult {
    const page = this.store.pages.get(item.id);
    if (!page) throw new ApiError(404, { code: 'not_found' });
    if (page.version !== item.version) throw new ApiError(409, { code: 'version_conflict' });
    if (action === 'restore')
      for (const row of page.translations) {
        const owner = [...this.store.pages.values()].find(
          other =>
            !other.trashed &&
            other.id !== page.id &&
            other.translations.some(
              value => value.locale === row.locale && value.path === row.path,
            ),
        );
        if (owner)
          throw new ApiError(409, {
            code: 'route_collision',
            editor: {
              conflicts: [],
              collision: {
                locale: row.locale,
                path: row.path ?? '',
                pageId: owner.id,
                title: owner.translations[0]?.title ?? '',
              },
            },
          });
      }
    const reason =
      action === 'trash' && page.trashed
        ? 'already_trashed'
        : (action === 'restore' || action === 'delete') && !page.trashed
          ? 'not_trashed'
          : action === 'withdraw' && !page.languages.some(row => row.state === 'published')
            ? 'not_published'
            : null;
    if (reason) return { id: item.id, changed: false, reason };
    if (action === 'delete') this.store.pages.delete(item.id);
    else
      this.store.pages.set(item.id, {
        ...page,
        version: page.version + 1,
        trashed: action === 'trash',
        languages: page.languages.map(row =>
          action === 'trash' || row.state === 'absent' || row.state === 'not_planned'
            ? row
            : {
                ...row,
                state: 'draft',
                version: row.version + 1,
                publishedAt: null,
                unpublishedChanges: false,
              },
        ),
      });
    return { id: item.id, changed: true, reason: null };
  }
}
@Injectable()
export class FakeEditorPagesApi {
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;
  private readonly injector = inject(Injector);
  public readonly source = FAKE_API_MARKER;
  private readonly store = inject(FakePageStore);
  private readonly options = inject(FAKE_API_OPTIONS);
  private parentPath(parent: string | null | undefined, locale: Locale): string {
    const page = [...this.store.pages.values()].find(item => item.entryId === parent);
    return (page?.translations.find(row => row.locale === locale)?.path ?? '/' + locale) + '/';
  }
  private copyName(row: EditorPageTranslation, parent: string | null): EditorPageTranslation {
    const word = {
      en: 'copy',
      de: 'Kopie',
      pl: 'kopia',
      es: 'copia',
      it: 'copia',
      nl: 'kopie',
      fr: 'copie',
    }[row.locale];
    const title =
      Array.from(row.title)
        .slice(0, 197 - word.length)
        .join('')
        .trimEnd() +
      ' (' +
      word +
      ')';
    const stem = blogSlug(title);
    const parentPath = this.parentPath(parent, row.locale);
    const paths = new Set(
      [...this.store.pages.values()].flatMap(page =>
        page.translations.flatMap(item => [item.path, ...(item.formerPaths ?? [])]),
      ),
    );
    let slug = stem;
    for (let i = 2; paths.has(parentPath + slug); i++) {
      const suffix = '-' + i;
      slug = stem.slice(0, 160 - suffix.length).replace(/-$/, '') + suffix;
    }
    return {
      ...row,
      title,
      slug,
      slugAutomatic: false,
      path: parentPath + slug,
      parentPath,
      formerPaths: [],
    };
  }
  public get(id: string, _locale?: Locale, copyParent?: string): Observable<EditorPage> {
    const page = this.store.pages.get(id);
    return page
      ? fakeResponse(
          {
            ...page,
            translations: copyParent
              ? page.translations.map(row => ({
                  ...row,
                  copyPath: this.copyName(row, copyParent).path,
                }))
              : page.translations,
            contents: page.contents.map(row => ({
              ...this.store.readContent(row.contentId, _locale),
              contentId: row.contentId,
              position: row.position,
            })),
          },
          this.options,
        )
      : fakeFailure(new ApiError(404), this.options);
  }
  public choices(search: string, page: number): Observable<EditorPageChoices> {
    const items = [...this.store.pages.values()]
      .filter(
        row =>
          !row.trashed &&
          row.translations.some(row => row.title.toLowerCase().includes(search.toLowerCase())),
      )
      .map(row => ({
        id: row.id,
        labels: Object.fromEntries(row.translations.map(row => [row.locale, row.title])),
        paths: Object.fromEntries(row.translations.map(row => [row.locale, row.path ?? ''])),
      }));
    return fakeResponse(
      {
        pageTypes: ['page', 'post', 'listing'],
        items: items.slice((page - 1) * 25, page * 25),
        total: items.length,
        page,
        pages: Math.max(1, Math.ceil(items.length / 25)),
      },
      this.options,
    );
  }
  public selectedChoices(ids: readonly string[]): Observable<EditorPageChoices> {
    const items = [...this.store.pages.values()]
      .filter(page => ids.includes(page.id))
      .map(page => ({
        id: page.id,
        labels: Object.fromEntries(page.translations.map(row => [row.locale, row.title])),
        paths: Object.fromEntries(page.translations.map(row => [row.locale, row.path ?? ''])),
      }));
    return fakeResponse({ items, total: items.length, page: 1, pages: 1 }, this.options);
  }
  public roots(): Observable<StructureRootCatalog> {
    return fakeResponse(
      {
        revision: 1,
        items: [
          {
            key: 'nav:main',
            purpose: 'navigation',
            labels: { en: 'Main menu' },
            sortOrder: 0,
            reserved: true,
          },
        ],
      },
      this.options,
    );
  }
  public structure(_root: string): Observable<AdminNavigation> {
    const pages = [...this.store.pages.values()].filter(page => !page.trashed);
    return fakeResponse(
      {
        revision: 1,
        categories: [],
        preview: [],
        items: pages.map((page, index) => ({
          id: page.entryId,
          parentId: null,
          sortOrder: index,
          depth: 0,
          labels: Object.fromEntries(page.translations.map(row => [row.locale, row.title])),
          target: { type: 'page', value: page.id },
          visible: page.type !== 'post',
          newTab: false,
        })),
        pages: pages.map(page => ({
          id: page.id,
          ownerId: page.entryId,
          type: page.type,
          kind: page.type === 'listing' ? 'listing' : 'page',
          labels: Object.fromEntries(page.translations.map(row => [row.locale, row.title])),
          slugs: {},
          paths: Object.fromEntries(page.translations.map(row => [row.locale, row.path ?? ''])),
          contentId: null,
          members: [],
          listing: page.listingType ?? 'blog',
          published: true,
          version: page.version,
        })),
      },
      this.options,
    );
  }
  public copy(
    source: Parameters<EditorPagesApi['copy']>[0],
    entry: NonNullable<EditorPageChange['entry']>,
  ): Observable<EditorPage> {
    const account = fakeSignedIn(this.storage);
    if (
      account?.contentModel !== 'v4' ||
      ['page.read', 'page.write', 'content.read'].some(
        action => !account.permissions.includes(action),
      )
    )
      return fakeFailure(new ApiError(403), this.options);
    const page = this.store.pages.get(source.id);
    if (!page) return fakeFailure(new ApiError(404), this.options);
    if (page.trashed || page.type !== 'page')
      return fakeFailure(
        new ApiError(422, { violations: [{ field: 'id', code: 'unavailable' }] }),
        this.options,
      );

    if (page.contents.some(row => !this.store.contents.has(row.contentId)))
      return fakeFailure(new ApiError(404), this.options);
    const sections = page.contents.map(row => this.store.readContent(row.contentId));
    const confirmed = source.contents.filter(row => row.usedOnCount > 1);
    const shared = sections.filter(row => row.usedOnCount > 1);
    if (
      page.version !== source.version ||
      confirmed.length !== shared.length ||
      shared.some((row, index) => row.id !== confirmed[index]?.contentId)
    )
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (shared.length < sections.length && !account.permissions.includes('content.write'))
      return fakeFailure(new ApiError(403), this.options);

    return this.save(null, {
      entry,
      translations: page.translations.map(row => this.copyName(row, entry.parentId)),
      visibleFrom: null,
      visibleUntil: null,
      teaserMediaId: page.teaserMediaId,
      contents: sections.map(row =>
        row.usedOnCount > 1
          ? { contentId: row.id }
          : {
              new: {
                name: row.name,
                type: 'section',
                blocks: row.blocks.map(block => ({
                  ...(JSON.parse(JSON.stringify(block)) as typeof block),
                  id: this.store.id(),
                })),
              },
            },
      ),
    }).pipe(switchMap(draft => this.get(draft.id)));
  }
  public save(
    id: string | null,
    change: EditorPageChange,
    _locale?: Locale,
  ): Observable<EditorPage> {
    if (this.options.failWith !== null)
      return fakeFailure(new ApiError(this.options.failWith), this.options);
    const old = id ? this.store.pages.get(id) : undefined;
    if (old?.trashed)
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (old && old.version !== change.version)
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    if (
      old?.languages.some(
        row =>
          (row.state === 'published' || row.state === 'scheduled') &&
          !change.translations.some(value => value.locale === row.locale),
      )
    ) {
      const account = fakeSignedIn(this.storage);
      return fakeFailure(
        account && !account.permissions.includes('page.publish')
          ? new ApiError(403)
          : new ApiError(422, { violations: [{ field: 'translations', code: 'language_in_use' }] }),
        this.options,
      );
    }
    const paths = change.translations.flatMap(row => {
      const previous = old?.translations.find(value => value.locale === row.locale);
      return previous &&
        previous.slug !== row.slug &&
        old?.languages.some(value => value.locale === row.locale && value.state === 'published')
        ? [{ locale: row.locale, from: previous.path ?? '', to: `/${row.locale}/${row.slug}` }]
        : [];
    });
    if (paths.length && !change.confirmPaths)
      return fakeFailure(
        new ApiError(409, { code: 'paths_change', editor: { conflicts: [], paths } }),
        this.options,
      );
    const pageId = id ?? this.store.id();
    const page: EditorPage = {
      id: pageId,
      version: (old?.version ?? 0) + 1,
      publicationRevision: old?.publicationRevision ?? 'draft',
      type: old?.type ?? change.type ?? 'page',
      listingType: old?.listingType ?? change.listingType ?? null,
      members: change.members ?? old?.members ?? [],
      includeSubListings: change.includeSubListings ?? old?.includeSubListings ?? true,
      entryId: old?.entryId ?? pageId,
      root: old?.root ?? change.entry?.root ?? 'nav:main',
      home: old?.home ?? false,
      trashed: false,
      translations: change.translations.map(row => {
        const previous = old?.translations.find(value => value.locale === row.locale);
        const changed = previous && previous.slug !== row.slug;
        const parentPath =
          previous?.parentPath ?? this.parentPath(change.entry?.parentId, row.locale);
        return {
          ...row,
          path: parentPath + row.slug,
          parentPath,
          formerPaths: [
            ...(previous?.formerPaths ?? []),
            ...(changed ? [previous.path ?? ''] : []),
          ],
        };
      }),
      languages: old?.languages ?? change.translations.map(row => language(row.locale)),
      contents: change.contents.map((change, position) => {
        const content = this.writeContent(change);
        return { ...content, contentId: content.id, position };
      }),
      teaserMediaId: change.teaserMediaId,
      visibleFrom: change.visibleFrom,
      visibleUntil: change.visibleUntil,
      publishedAt:
        change.publishedAt === undefined ? (old?.publishedAt ?? null) : change.publishedAt,
      categoryIds: change.categoryIds ?? [],
      tagIds: change.tagIds ?? [],
    };
    this.store.pages.set(pageId, page);
    return fakeResponse(page, this.options);
  }
  private writeContent(change: EditorContentChange): EditorContent {
    const previous =
      'contentId' in change
        ? this.store.contents.get(change.contentId)
        : 'copyOf' in change
          ? this.store.contents.get(change.copyOf)
          : undefined;
    if (
      'contentId' in change &&
      previous &&
      change.name === undefined &&
      change.blocks === undefined
    )
      return previous;
    const blocks = 'new' in change ? change.new.blocks : (change.blocks ?? previous?.blocks ?? []);
    const content: EditorContent = {
      id: 'contentId' in change ? change.contentId : this.store.id(),
      version: (previous?.version ?? 0) + 1,
      name: 'new' in change ? change.new.name : (change.name ?? previous?.name ?? ''),
      type: 'section',
      blockTypes: blocks.map(block => block.type),
      trashed: false,
      languages:
        previous?.languages ??
        SUPPORTED_LOCALES.map(locale => ({ locale, state: 'draft', unpublishedChanges: false })),
      usedOn: [],
      usedOnCount: 0,
      blocks,
    };
    this.store.contents.set(content.id, content);
    return content;
  }
  public content(id: string, locale?: Locale): Observable<EditorContent> {
    try {
      return fakeResponse(this.store.readContent(id, locale), this.options);
    } catch {
      return fakeFailure(new ApiError(404), this.options);
    }
  }
  public contents(
    search: string,
    usage: string,
    page: number,
    locale: Locale = 'en',
  ): Observable<ContentPickerPage> {
    return this.injector.get(FakeContentAdministrationApi).list(
      {
        search,
        usage: usage === 'used' || usage === 'unused' ? usage : '',
        page,
        pageSize: 25,
        state: '',
        language: '',
        status: '',
        sort: 'changed',
        direction: 'desc',
      },
      locale,
    );
  }
  public preview(): Observable<{ readonly contents: readonly never[] }> {
    return fakeResponse({ contents: [] }, this.options);
  }
}
@Injectable()
export class FakeContentSiteApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly storage = inject(DOCUMENT).defaultView?.sessionStorage;
  public get(): Observable<SitePublic> {
    return fakeResponse(
      {
        ...(fakeSignedIn(this.storage)?.contentModel === 'v4'
          ? { contentModel: 'v4' as const }
          : {}),
        siteName: 'Basic',
        defaultLocale: 'en',
        locales: SUPPORTED_LOCALES,
        theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
        legal: { templateNotice: false },
      },
      this.options,
    );
  }
}
