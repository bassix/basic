import {
  type ContentListItem,
  type ContentListQuery,
  type PageListItem,
  type PageListPage,
  type PageListQuery,
} from '@basic/api';
import { isLocale } from '@basic/i18n';

import { CONTENT_LIST_PROFILE, resolveAdminListState } from './admin-list-state';
import { PAGE_STATES } from './list-language-states/list-language-states';

export type EditorialKind = 'page' | 'content';
export interface EditorialListQuery extends Omit<PageListQuery, 'sort'> {
  readonly sort: PageListQuery['sort'] | ContentListQuery['sort'];
  readonly usage: ContentListQuery['usage'];
}
export interface EditorialListItem extends PageListItem {
  readonly content?: ContentListItem;
}
export interface EditorialListPage extends Omit<PageListPage, 'items'> {
  readonly items: readonly EditorialListItem[];
}
export function editorialListView(
  kind: EditorialKind,
  read: (key: string) => string | null,
  canDelete: boolean,
): EditorialListQuery {
  const page = pageListView(read, canDelete);
  if (kind === 'page') return { ...page, usage: '' };
  const usage = read('usage');
  const sort = read('sort');
  return {
    ...page,
    type: '',
    usage: page.status === 'trash' ? '' : usage === 'used' || usage === 'unused' ? usage : '',
    state:
      page.state === 'published' || page.state === 'draft' || page.state === 'changes'
        ? page.state
        : '',
    sort: sort === 'name' || sort === 'usage' ? sort : 'changed',
  };
}
export function contentQuery(view: EditorialListQuery): ContentListQuery {
  return {
    ...view,
    sort: view.sort === 'name' || view.sort === 'usage' ? view.sort : 'changed',
    state:
      view.state === 'published' || view.state === 'changes' || view.state === 'draft'
        ? view.state
        : '',
  };
}
export function pageQuery(view: EditorialListQuery): PageListQuery {
  return {
    search: view.search,
    type: view.type,
    ...(view.type === 'post' && view.category ? { category: view.category } : {}),
    ...(view.type === 'post' && view.tag ? { tag: view.tag } : {}),
    state: view.state,
    language: view.language,
    status: view.status,
    direction: view.direction,
    page: view.page,
    pageSize: view.pageSize,
    sort:
      view.sort === 'title' ||
      view.sort === 'type' ||
      view.sort === 'state' ||
      view.sort === 'publication'
        ? view.sort
        : 'changed',
  };
}
/** The workspace uses one row contract; the original content retains its own presentation fields. */
export function contentListItem(content: ContentListItem): EditorialListItem {
  return {
    id: content.id,
    version: content.version,
    publicationRevision: '',
    title: content.name,
    type: 'page',
    listingType: null,
    home: false,
    hasDescendants: false,
    trashed: content.trashed,
    path: null,
    locale: 'en',
    fallbackLocale: null,
    languages: content.languages,
    entryId: '',
    root: '',
    publicUrl: null,
    updatedAt: content.updatedAt,
    content,
  };
}

export { PAGE_LIST_DEFAULT } from '@basic/api';
export function pageListView(
  read: (key: string) => string | null,
  canDelete: boolean,
): PageListQuery {
  const status = canDelete && read('status') === 'trash' ? 'trash' : '';
  const type = read('type');
  const language = read('language');
  const term = (key: string): string => {
    const id = read(key);
    return id && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : '';
  };
  const sort = read('sort');
  const paging = resolveAdminListState(CONTENT_LIST_PROFILE, {
    page: read('page'),
    size: read('size'),
  });
  return {
    ...(type === 'post' ? { category: term('category'), tag: term('tag') } : {}),
    search: (read('search') ?? '').slice(0, 120),
    type: type === 'page' || type === 'post' || type === 'listing' ? type : '',
    state: status === 'trash' ? '' : (PAGE_STATES.find(state => state === read('state')) ?? ''),
    language: status === 'trash' || !isLocale(language) ? '' : language,
    status,
    sort:
      sort === 'title' ||
      sort === 'type' ||
      sort === 'publication' ||
      (sort === 'state' && status !== 'trash')
        ? sort
        : sort === 'changed'
          ? 'changed'
          : type === 'post'
            ? 'publication'
            : 'changed',
    direction: read('direction') === 'asc' ? 'asc' : 'desc',
    page: paging.page,
    pageSize: paging.size,
  };
}
export function pageActionKey(action: string): string {
  if (action === 'publish') return 'admin.blog.publish';
  return action === 'withdraw'
    ? 'admin.page.list.bulk.withdraw'
    : `admin.blog.trash.${action === 'trash' ? 'move' : action === 'delete' ? 'purge' : 'restore'}`;
}

export function pageActionReason(reason: string | null | undefined): string {
  const reasons: Readonly<Record<string, string>> = {
    transition_not_allowed: 'noDraft',
    no_translation: 'noDraft',
    needs_content: 'needsContent',
    needs_date: 'needsDate',
    publication_blocked: 'notReady',
    check_failed: 'checkFailed',
    failed: 'failed',
    unattempted: 'unattempted',
    unchanged: 'unchanged',
    not_referenced: 'conflict',
    invalid: 'notReady',
    already_trashed: 'unchanged',
    not_trashed: 'unchanged',
    not_published: 'unchanged',
    version_conflict: 'conflict',
    route_collision: 'conflict',
    state_conflict: 'conflict',
    paths_change: 'addressDecision',
    password_confirmation_required: 'password',
    forbidden: 'forbidden',
    not_found: 'missing',
  };
  return reasons[reason ?? 'unknown'] ?? 'unknown';
}
