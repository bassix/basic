import {
  type ContentItem,
  type ContentPlacement,
  type ContentQuery,
  type ContentSort,
  type ContentStatus,
} from '@basic/api';
import { type BadgeTone } from '@basic/components';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';

import {
  CONTENT_LIST_PROFILE,
  resolveAdminListState,
} from '../../../../features/admin-layout/admin-list-state';

export { CONTENT_LIST_PROFILE } from '../../../../features/admin-layout/admin-list-state';
export const CONTENT_PAGING = { page: 'page', size: 'size' } as const;
export const CONTENT_MAX_PAGE = 100000;

export const CONTENT_STATE_TONES: Record<ContentStatus, BadgeTone> = {
  trash: 'neutral',
  published: 'success',
  scheduled: 'info',
  draft: 'warning',
  expired: 'neutral',
};

export const CONTENT_SORTS: readonly ContentSort[] = [
  'title',
  'languages',
  'status',
  'appearsIn',
  'changed',
  'publication',
];
const STATES: readonly ContentStatus[] = ['draft', 'scheduled', 'published', 'expired', 'trash'];

/** The list state lives in the address, so a filtered, sorted view survives a reload and can be shared. */
export interface ContentView {
  readonly tag: string;
  readonly kind: 'page' | 'post' | '';
  readonly search: string;
  readonly status: ContentStatus | '';
  readonly language: Locale | '';
  readonly notPlaced: boolean;
  readonly sort: ContentSort;
  readonly direction: 'asc' | 'desc';
  readonly page: number;
  readonly pageSize: number;
}
export const DEFAULT_VIEW: ContentView = {
  tag: '',
  kind: '',
  search: '',
  status: '',
  language: '',
  notPlaced: false,
  sort: 'changed',
  direction: 'desc',
  page: 1,
  pageSize: 25,
};

export function contentView(read: (key: string) => string | null): ContentView {
  const kind = read('kind');
  const notPlaced = read('notPlaced') === '1';
  const status = read('status');
  const language = read('language');
  const sort = read('sort');
  const paging = resolveAdminListState(CONTENT_LIST_PROFILE, {
    page: read('page'),
    size: read('size'),
  });
  return {
    tag: read('tag') ?? '',
    kind: notPlaced && kind !== 'post' ? 'page' : kind === 'page' || kind === 'post' ? kind : '',
    search: (read('q') ?? '').slice(0, 100),
    status: STATES.find(value => value === status) ?? '',
    language: isLocale(language) ? language : '',
    notPlaced,
    sort:
      CONTENT_SORTS.find(value => value === sort) ??
      (kind === 'post' ? 'publication' : DEFAULT_VIEW.sort),
    direction: read('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.min(CONTENT_MAX_PAGE, paging.page),
    pageSize: paging.size,
  };
}
/** Allowlisted parameters; size stays explicit so editor returns cannot fall back to a different preference. */
export function contentParams(change: Partial<ContentView>): Record<string, string | null> {
  const param = (value: string | boolean, fallback: string | boolean): string | null =>
    value === fallback || value === '' || value === false ? null : value === true ? '1' : value;
  const result: Record<string, string | null> = {};
  if ('tag' in change) result['tag'] = param(change.tag ?? '', '');
  if ('kind' in change) result['kind'] = param(change.kind ?? '', '');
  if ('search' in change) result['q'] = param(change.search?.trim() ?? '', '');
  if ('status' in change) result['status'] = param(change.status ?? '', '');
  if ('language' in change) result['language'] = param(change.language ?? '', '');
  if ('notPlaced' in change) result['notPlaced'] = param(change.notPlaced ?? false, false);
  if ('sort' in change) result['sort'] = change.sort ?? null;
  if ('direction' in change) result['dir'] = param(change.direction ?? 'desc', 'desc');
  if ('page' in change) result['page'] = param(String(change.page ?? 1), '1');
  if ('pageSize' in change) {
    result['size'] = String(
      resolveAdminListState(CONTENT_LIST_PROFILE, { size: change.pageSize }).size,
    );
  }
  return result;
}
export function contentQuery(view: ContentView): ContentQuery {
  return {
    tag: view.tag,
    kind: view.kind,
    search: view.search,
    status: view.status,
    language: view.language,
    notPlaced: view.notPlaced,
    sort: view.sort,
    direction: view.direction,
    page: view.page,
    pageSize: view.pageSize,
  };
}
/** A click on a sorted column reverses it; a new column starts ascending, the date newest first. */
export function nextSort(
  view: Pick<ContentView, 'sort' | 'direction'>,
  key: ContentSort,
): Pick<ContentView, 'sort' | 'direction'> {
  if (view.sort === key) return { sort: key, direction: view.direction === 'asc' ? 'desc' : 'asc' };
  return { sort: key, direction: key === 'changed' || key === 'publication' ? 'desc' : 'asc' };
}
/** Pages and Posts list one kind: the page is about it, so it is no filter there (issue 2743), only on `/content`. */
export type ContentScope = ContentView['kind'];
export function contentScope(fixedKind: unknown): ContentScope {
  return fixedKind === 'page' || fixedKind === 'post' ? fixedKind : '';
}
export type FilterKey = 'kind' | 'search' | 'status' | 'language' | 'notPlaced' | 'tag';
/** The active filters in display order, each removable on its own. */
export function activeFilters(
  view: ContentView,
  scope: ContentScope,
): readonly { readonly key: FilterKey; readonly value: string }[] {
  return [
    ...(view.tag === '' ? [] : [{ key: 'tag' as const, value: view.tag }]),
    ...(view.kind === scope ? [] : [{ key: 'kind' as const, value: view.kind }]),
    ...(view.search === '' ? [] : [{ key: 'search' as const, value: view.search }]),
    ...(view.status === '' ? [] : [{ key: 'status' as const, value: view.status }]),
    ...(view.language === '' ? [] : [{ key: 'language' as const, value: view.language }]),
    ...(view.notPlaced ? [{ key: 'notPlaced' as const, value: '1' }] : []),
  ];
}
export function resetFilters(scope: ContentScope): Partial<ContentView> {
  return { tag: '', kind: scope, search: '', status: '', language: '', notPlaced: false, page: 1 };
}

type Labels = Readonly<Partial<Record<Locale, string>>>;
export function pickLabel(labels: Labels | undefined, locale: Locale): string {
  return labels?.[locale] ?? labels?.[DEFAULT_LOCALE] ?? Object.values(labels ?? {})[0] ?? '';
}
/** "Header › About › Team": the root and the labels of the ancestors down to the placement. */
export function placementPath(placement: ContentPlacement, locale: Locale): string {
  if (placement.hidden === true) return '';
  return [
    pickLabel(placement.rootLabels, locale),
    ...(placement.path ?? []).map(step => pickLabel(step.labels, locale)),
  ]
    .filter(part => part !== '')
    .join(' › ');
}
/** The public address of a placement for a language, or the first one it has; empty when it has none. */
export function placementUrl(placement: ContentPlacement, locale: Locale): string {
  return proposedUrl(placement.urls ?? {}, locale);
}
/**
 * The address preview of "Place in structure": the backend proposal already is the full public path
 * (`/de/news/top-news`, language first), so it is shown as it is. A language without a proposal falls back to the
 * first one that has one, never to another prefix.
 */
export function proposedUrl(
  paths: Readonly<Partial<Record<string, string>>>,
  locale: Locale,
): string {
  const path = paths[locale] ?? Object.values(paths).find(value => value !== undefined);
  return path === undefined || path === ''
    ? ''
    : `/${path.replace(/^\/+/, '')}`.replace(/\/{2,}/g, '/');
}
export function contentTitle(item: ContentItem, locale: Locale): string {
  return item.languages.find(row => row.locale === locale)?.title ?? item.title;
}
/** Published (or scheduled) content with no placement has no public address: the neutral hint of issue 934. */
export function publishedButUnplaced(
  item: Pick<ContentItem, 'publicationState' | 'placements' | 'appearsIn' | 'kind' | 'trashed'>,
): boolean {
  return (
    item.trashed !== true &&
    (item.kind === 'post'
      ? item.publicationState === 'published'
      : item.publicationState !== 'draft') &&
    item.placements.length === 0 &&
    (item.kind === 'page' || item.appearsIn.length === 0)
  );
}
