import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  AdminContentApi,
  ApiError,
  BlockTypesApi,
  type ContentItem,
  ContentLanguagesApi,
  type ContentList,
  ContentPublicationApi,
  type ContentQuery,
  MediaAdminApi,
  ModuleState,
  type PublicationCheck,
} from '@basic/api';
import { Table, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminBlogEditor } from '@basic/contexts/blog/admin/blog';
import {
  type AdminBlogPost,
  type AdminBlogTermDetail,
  BlogAdminApi,
  BlogTaxonomyApi,
} from '@basic/contexts/blog/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { formatDate, LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import {
  BehaviorSubject,
  filter,
  type Observable,
  of,
  Subject,
  switchMap,
  take,
  throwError,
} from 'rxjs';

import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
} from '../../../../features/admin-layout/admin-list-preferences';
import {
  ADMIN_PAGE_FRAME,
  AdminPageLabel,
} from '../../../../features/admin-layout/admin-page-label';
import { polyfillDialog } from '../../../../testing/dialog';
import { clickBeside, find, frame, tabTo } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';

import { AdminContent } from './content';
import { CONTENT_LIST_PROFILE } from './content-data';

const titles = ['About us', 'Latest news', 'Contact'];
const tag: AdminBlogTermDetail = {
  id: '019abaaa-0000-7000-8000-000000000001',
  kind: 'tag',
  parentId: null,
  sortOrder: 0,
  depth: 0,
  translations: [{ locale: 'en', name: 'C++ & Angular', slug: 'cpp-angular' }],
  postCount: 0,
  childCount: 0,
  usageRevision: 'a'.repeat(64),
  paths: {},
  missingAncestors: {},
};
const items: ContentItem[] = (['published', 'scheduled', 'draft'] as const).map(
  (publicationState, index) => ({
    id: String(index),
    kind: index === 1 ? 'post' : 'page',
    status: publicationState === 'published' ? 'published' : 'draft',
    publicationState,
    publishedAt: null,
    changedAt: null,
    title: titles[index] ?? '',
    languages: [{ locale: 'en', title: titles[index] ?? '', slug: 'example' }],
    placements: [],
    appearsIn: [],
    mismatches: [],
  }),
);

function setup(
  records: ContentItem[] = items,
  can = (_permission: string): boolean => true,
  tagResponse: Observable<AdminBlogTermDetail> = of(tag),
  pageRows = Number.POSITIVE_INFINITY,
) {
  const detail = jest.fn(
    (): Observable<Partial<ContentItem>> => of({ ...items[2], routesRevision: 'rev' }),
  );
  const account = signal<string | null>('one');
  const place = jest.fn();
  const unplace = jest.fn();
  const getTag = jest.fn(() => tagResponse);
  const publish = jest.fn(() => of({}));
  const showInBlog = jest.fn(() => of({}));
  const trash = jest.fn((): Observable<AdminBlogPost> => of(post));
  const restore = jest.fn((): Observable<AdminBlogPost> => of(post));
  const remove = jest.fn((): Observable<void> => of(undefined));
  const blocks: { value: object[] } = { value: [] };
  const post: AdminBlogPost = {
    id: '2',
    kind: 'page',
    version: 3,
    status: 'draft',
    publishedAt: null,
    teaserMediaId: null,
    categoryIds: [],
    tagIds: [],
    translations: [
      {
        locale: 'en',
        title: 'Contact',
        slug: 'contact',
        excerpt: '',
        bodyMarkdown: 'Body',
        seoTitle: null,
        metaDescription: null,
        noindex: false,
        nofollow: false,
      },
    ],
  };
  const save = jest.fn(() => of(post));
  const get = jest.fn(
    (): Observable<{ blocks: object[] }> => of({ ...post, blocks: blocks.value }),
  );
  const publicationCheck = jest.fn(
    (): Observable<PublicationCheck> =>
      of({ references: [], releasableBy: [], limit: 200, truncated: false }),
  );
  function answerList(query: ContentQuery): Observable<ContentList> {
    const matching = records.filter(item => !query.kind || item.kind === query.kind);
    const filtered = matching.filter(
      item => (item.trashed === true) === (query.status === 'trash'),
    );
    const size = query.pageSize ?? 25;
    const start = ((query.page ?? 1) - 1) * size;
    return of({
      items: filtered.slice(start, start + Math.min(size, pageRows)),
      page: query.page ?? 1,
      pages: Math.ceil(filtered.length / size),
      total: filtered.length,
      pageSize: size,
      routesRevision: '',
      trashTotal: matching.filter(item => item.trashed === true).length,
      trashTruncated: false,
    });
  }
  const list = jest.fn(answerList);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'content/categories', component: AdminContent },
        { path: 'content/tags', component: AdminContent },
        { path: 'content/new', component: AdminBlogEditor },
        { path: 'content/pages', component: AdminContent, data: { fixedKind: 'page' } },
        { path: 'content/posts', component: AdminContent, data: { fixedKind: 'post' } },
        { path: 'content', component: AdminContent },
        { path: 'content/:id', component: AdminBlogEditor },
      ]),
      {
        provide: AdminContentApi,
        useValue: {
          list,
          place,
          unplace,
          get: detail,
        },
      },
      {
        provide: BlogAdminApi,
        useValue: { publish, showInBlog, get, save, trash, restore, remove },
      },
      { provide: ContentPublicationApi, useValue: { publicationCheck } },
      { provide: BlogTaxonomyApi, useValue: { get: getTag, list: () => of({ items: [] }) } },
      { provide: MediaAdminApi, useValue: {} },
      { provide: ContentLanguagesApi, useValue: { list: () => of({ languages: [] }) } },
      { provide: BlockTypesApi, useValue: { get: () => of({ types: [] }) } },
      {
        provide: AdminSession,
        useValue: {
          can,
          me: () => ({
            id: account(),
            permissions: [
              'media.read',
              'media.publish',
              'blog.read',
              'blog.write',
              'blog.publish',
              'blog.delete',
            ].filter(can),
          }),
        },
      },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  const router = TestBed.inject(Router);
  const params = () => router.parseUrl(router.url).queryParams;
  TestBed.inject(ModuleState).adopt(['blog']);
  return {
    account,
    detail,
    place,
    unplace,
    save,
    list,
    answerList,
    publish,
    showInBlog,
    trash,
    restore,
    remove,
    blocks,
    get,
    publicationCheck,
    router,
    params,
    getTag,
  };
}

async function open(url = '/content', locale: Locale = 'en') {
  await TestBed.inject(AdminLanguage).follow(locale);
  const harness = await RouterTestingHarness.create(url);
  await settle(harness.fixture);
  const root = harness.routeNativeElement;
  if (!root) throw new Error('Missing routed component');
  const selectType = async (kind: string): Promise<void> => {
    const select = find<HTMLSelectElement>(root, 'bx-select select');
    select.value = kind;
    select.dispatchEvent(new Event('change'));
    await settle(harness.fixture);
  };
  return { harness, root, selectType };
}

async function render(
  url = '/content',
  records: ContentItem[] = items,
  can = (_permission: string): boolean => true,
  tagResponse: Observable<AdminBlogTermDetail> = of(tag),
) {
  const context = setup(records, can, tagResponse);
  return { ...context, ...(await open(url)) };
}

// Paging contracts need the real totals and requested sizes, but only representative rendered rows.
async function renderPage(url: string, total: number) {
  const context = setup(many(total), undefined, undefined, 3);
  return { ...context, ...(await open(url)) };
}

function texts(root: ParentNode, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map(item => item.textContent?.trim() ?? '');
}

beforeAll(polyfillDialog);
it.each([
  ['pages', 'page', 'post'],
  ['posts', 'post', 'page'],
])('fixes the kind on %s and changes address with the filter', async (path, kind, other) => {
  const { list, selectType, router } = await render(
    '/content/' + path + '?page=1&size=25&kind=' + other,
  );
  expect(router.parseUrl(router.url).queryParams).toEqual({ page: '1', size: '25' });
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind }));
  await selectType(other);
  expect(router.url.split('?')[0]).toBe('/content/' + other + 's');
  expect(router.parseUrl(router.url).queryParams).toEqual({ page: '1', size: '25' });
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: other }));
});
afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

function many(count: number): ContentItem[] {
  const first = items[0];
  if (!first) throw new Error('Missing content fixture');
  return Array.from({ length: count }, (_, index) => ({
    ...first,
    id: String(index),
    title: `Content ${index}`,
  }));
}

function trashOption(root: ParentNode): string | undefined {
  return root.querySelector<HTMLOptionElement>('option[value="trash"]')?.textContent?.trim();
}

it.each([0, 1])(
  'confirms and cancels moving a page/post to trash before refreshing counts (%s)',
  async index => {
    const record = items[index];
    if (!record) throw new Error('Missing fixture');
    const records = [{ ...record }];
    const context = setup(records);
    const response = new Subject<AdminBlogPost>();
    context.trash.mockReturnValue(response);
    const { root, harness } = await open('/content?kind=' + record.kind + '&size=50');
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const trigger = find<HTMLButtonElement>(root, '.trash-move button');
    trigger.click();
    await settle(harness.fixture);
    let dialog = find<HTMLDialogElement>(root, 'dialog[open]');
    expect(dialog.textContent).toContain(
      `"${record.title}" goes offline immediately and can be restored from the trash.`,
    );
    find<HTMLButtonElement>(dialog, 'footer button').click();
    await settle(harness.fixture);
    expect(context.get).not.toHaveBeenCalled();
    expect(context.trash).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await settle(harness.fixture);
    dialog = find(root, 'dialog[open]');
    find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
    await settle(harness.fixture);
    expect(context.trash).toHaveBeenCalledWith(record.id, 3);
    expect(context.list).toHaveBeenCalledTimes(1);
    expect(trashOption(root)).toBe('Trash (0)');
    records[0] = { ...record, trashed: true };
    response.next({
      ...record,
      version: 4,
      categoryIds: [],
      translations: [],
      teaserMediaId: null,
      trashed: true,
    });
    response.complete();
    await settle(harness.fixture);
    expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(0);
    expect(trashOption(root)).toBe('Trash (1)');
    expect(context.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: record.kind, pageSize: 50 }),
    );
    expect(document.activeElement).toBe(root.querySelector('.live'));
    expect(context.publish).not.toHaveBeenCalled();
  },
);

it.each(['restore', 'purge'] as const)(
  'recovers the last Trash page after %s and refreshes its count',
  async action => {
    const records = many(26).map(item => ({
      ...item,
      trashed: true,
      languages: [{ locale: 'en' as const, title: item.title, slug: 'example' }],
    }));
    const context = setup(records, undefined, undefined, 3);
    const draft: AdminBlogPost = {
      id: '25',
      version: 4,
      status: 'draft',
      publicationState: 'draft',
      trashed: false,
      publishedAt: null,
      teaserMediaId: null,
      categoryIds: [],
      translations: [],
    };
    context.restore.mockImplementation(() => {
      records.pop();
      return of(draft);
    });
    context.remove.mockImplementation(() => {
      records.pop();
      return of(undefined);
    });
    const { root, harness } = await open(
      '/content?status=trash&kind=page&page=2&size=25&sort=title&dir=asc',
    );
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    expect(trashOption(root)).toBe('Trash (26)');
    expect(root.querySelector('.publication-action')).toBeNull();
    expect(root.querySelector('.quick-link')).toBeNull();
    expect(root.querySelector('.trash-move')).toBeNull();
    const trigger = find<HTMLButtonElement>(root, `.trash-${action} button`);
    trigger.click();
    await settle(harness.fixture);
    if (action === 'purge') {
      let dialog = find<HTMLDialogElement>(root, 'dialog[open]');
      expect(dialog.textContent).toContain('cannot be undone');
      expect(dialog.textContent).toContain('blocks and language versions');
      expect(dialog.textContent).toContain(
        'Structure entries stay without content, and media stay',
      );
      find<HTMLButtonElement>(dialog, 'footer button').click();
      await settle(harness.fixture);
      expect(context.remove).not.toHaveBeenCalled();
      expect(context.get).not.toHaveBeenCalled();
      trigger.click();
      await settle(harness.fixture);
      dialog = find(root, 'dialog[open]');
      find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
      await settle(harness.fixture);
      expect(context.remove).toHaveBeenCalledWith('25');
      expect(context.restore).not.toHaveBeenCalled();
    } else {
      expect(context.restore).toHaveBeenCalledWith('25', 3);
      expect(context.remove).not.toHaveBeenCalled();
    }
    await settle(harness.fixture);
    expect(context.params()).toEqual({
      status: 'trash',
      kind: 'page',
      size: '25',
      sort: 'title',
      dir: 'asc',
      page: '1',
    });
    expect(context.list.mock.calls.map(([query]) => query.page)).toEqual([2, 2, 1]);
    expect(trashOption(root)).toBe('Trash (25)');
    expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(3);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      action === 'restore'
        ? '"Content 25" is restored as a draft.'
        : '"Content 25" is permanently deleted.',
    );
    expect(context.publish).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(root.querySelector('.live'));
  },
);

it.each([false, true])('hides lifecycle controls without blog.delete (Trash=%s)', async trashed => {
  const records = many(1).map(item => ({ ...item, trashed }));
  const context = setup(records, permission => permission !== 'blog.delete');
  const { root } = await open(trashed ? '/content?status=trash' : '/content');
  expect(root.querySelector('.trash-move, .trash-restore, .trash-purge')).toBeNull();
  expect(context.trash).not.toHaveBeenCalled();
  expect(context.restore).not.toHaveBeenCalled();
  expect(context.remove).not.toHaveBeenCalled();
});

it('keeps a refused Restore actionable, blocks concurrent submissions and reloads only after retry succeeds', async () => {
  const records = many(2).map(item => ({ ...item, trashed: true }));
  const context = setup(records);
  const pending = new Subject<AdminBlogPost>();
  context.restore.mockReturnValueOnce(pending);
  const { root, harness } = await open('/content?status=trash&size=50');
  const trigger = find<HTMLButtonElement>(root, '.trash-restore button');
  trigger.click();
  await settle(harness.fixture);
  trigger.click();
  find<HTMLButtonElement>(root, '.trash-purge button').click();
  await settle(harness.fixture);
  expect(context.restore).toHaveBeenCalledTimes(1);
  expect(context.remove).not.toHaveBeenCalled();
  expect(context.list).toHaveBeenCalledTimes(1);
  pending.error(new ApiError(409));
  await settle(harness.fixture);
  expect(root.querySelector('bx-alert')?.textContent).toContain('Please retry or reload the list');
  expect(context.list).toHaveBeenCalledTimes(1);
  expect(trashOption(root)).toBe('Trash (2)');
  records.shift();
  find<HTMLButtonElement>(root, 'bx-alert bx-button button').click();
  await settle(harness.fixture);
  expect(context.restore).toHaveBeenCalledTimes(2);
  expect(context.list).toHaveBeenCalledTimes(2);
  expect(trashOption(root)).toBe('Trash (1)');
  expect(root.querySelector('bx-alert')).toBeNull();
});

it('changes to Trash atomically while preserving the other filters, ordering and size', async () => {
  const { root, harness, list, params } = await renderPage(
    '/content?kind=page&q=About&language=en&sort=title&dir=asc&size=50&page=2',
    51,
  );
  const select = find<HTMLSelectElement>(root, 'select:has(option[value="trash"])');
  select.value = 'trash';
  select.dispatchEvent(new Event('change'));
  await settle(harness.fixture);
  expect(params()).toEqual({
    kind: 'page',
    q: 'About',
    language: 'en',
    sort: 'title',
    dir: 'asc',
    size: '50',
    status: 'trash',
    page: '1',
  });
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: 'page',
      search: 'About',
      language: 'en',
      sort: 'title',
      direction: 'asc',
      pageSize: 50,
      page: 1,
      status: 'trash',
    }),
  );
  expect(root.querySelector('.publication-action')).toBeNull();
});

it('preserves Trash and size in the existing editor Back link', async () => {
  const { root, harness } = await render(
    '/content?status=trash&kind=page&size=50',
    many(1).map(item => ({ ...item, trashed: true })),
  );
  find<HTMLAnchorElement>(root, '.title').click();
  await settle(harness.fixture);
  const editor = harness.routeNativeElement;
  if (!editor) throw new Error('Missing editor');
  const back = find<HTMLAnchorElement>(editor, 'a.link');
  expect(
    TestBed.inject(Router).parseUrl(back.getAttribute('href') ?? '').queryParams,
  ).toMatchObject({ status: 'trash', kind: 'page', size: '50' });
});

async function resize(
  root: HTMLElement,
  harness: RouterTestingHarness,
  size: string,
): Promise<void> {
  const select = find<HTMLSelectElement>(root, 'bx-pagination select');
  select.value = size;
  select.dispatchEvent(new Event('change'));
  await settle(harness.fixture);
}

it.each([
  ['alone', 'scheduled', 'Scheduled', 'Cancel schedule'],
  ['beside a published one', 'published', 'Published', 'Unpublish'],
] as const)(
  'says that a planned language never came: %s (issue 3055)',
  async (_name, publicationState, state, action) => {
    const [item] = items;
    if (!item) throw new Error('Missing item');
    setup([{ ...item, publicationState, overdue: true }]);
    const { root } = await open();
    const cell = find(root, 'tbody .publication-status');
    expect([...cell.children].map(part => part.textContent?.trim())).toEqual([
      state,
      'Not published on time',
      action,
    ]);
  },
);

it('hands New and Manage to the page frame and releases them on leaving the list', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: ADMIN_PAGE_FRAME, useValue: true }] });
  setup();
  const { root, harness } = await open('/content');
  const label = TestBed.inject(AdminPageLabel);
  expect(root.querySelector('.new-content, .manage')).toBeNull();
  const actions = label.actions();
  if (!actions) throw new Error('Missing header actions');
  const view = actions.createEmbeddedView({});
  view.detectChanges();
  const bar = view.rootNodes.find(node => node instanceof HTMLElement);
  if (!bar) throw new Error('Missing header controls');
  expect(bar.querySelectorAll('.new-content')).toHaveLength(1);
  expect(bar.querySelectorAll('.manage')).toHaveLength(1);
  view.destroy();
  harness.fixture.destroy();
  expect(label.actions()).toBeNull();
});

it('uses the account size preference and keeps New separate from Manage', async () => {
  localStorage.setItem('bx_admin_list_page_size:content:one', '50');
  const { root, list } = await renderPage('/content?sort=title&dir=asc&page=2', 51);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 50 }));
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(1);
  expect(find(root, '.title').textContent).toBe('About us');
  expect(
    root.querySelector('.content-actions')?.children[0]?.classList.contains('new-content'),
  ).toBe(true);
  expect(root.querySelector('bx-action-bar .manage')).toBeNull();
});

it('changes size and resets the page in one navigation while retaining the sort', async () => {
  const { root, harness, params, list, router, publish, place, unplace } = await renderPage(
    '/content?size=50&sort=title&dir=asc&page=2',
    51,
  );
  const navigate = jest.spyOn(router, 'navigate');
  await resize(root, harness, '100');
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(params()).toMatchObject({ size: '100', page: '1', sort: 'title', dir: 'asc' });
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
  expect(
    TestBed.inject(AdminListPreferences).read('one', ADMIN_LIST_IDS.content, CONTENT_LIST_PROFILE),
  ).toBe(100);
  expect(publish).not.toHaveBeenCalled();
  expect(place).not.toHaveBeenCalled();
  expect(unplace).not.toHaveBeenCalled();
});

it('retains size when submitting the search in one navigation', async () => {
  const { root, harness, router, params, list } = await render('/content?size=100');
  const navigate = jest.spyOn(router, 'navigate');
  find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(harness.fixture);
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(params()['size']).toBe('100');
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
});

it('gives URL size precedence over the preference and retains it when clearing filters', async () => {
  localStorage.setItem('bx_admin_list_page_size:content:one', '100');
  const { root, harness, list, params, publish, place, unplace } = await renderPage(
    '/content?size=25&page=2&q=Example',
    26,
  );
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 25 }));
  find<HTMLButtonElement>(root, 'bx-active-filters[data-shown] li > bx-button button').click();
  await settle(harness.fixture);
  expect(params()).toMatchObject({ size: '25', page: '1' });
  expect(params()['q']).toBeUndefined();
  expect(publish).not.toHaveBeenCalled();
  expect(place).not.toHaveBeenCalled();
  expect(unplace).not.toHaveBeenCalled();
});

const retainedAddress = '/content?sort=title&dir=asc&page=2&size=50';
const retainedParams = { size: '50', page: '2', sort: 'title', dir: 'asc' };

it('retains the chosen size through pagination and requests the selected page', async () => {
  const { root, harness, list, params } = await renderPage('/content?size=50', 51);
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(3);
  expect([...root.querySelectorAll('tbody .title')].map(link => link.getAttribute('href'))).toEqual(
    many(3).map(item => '/content/' + item.id),
  );
  find<HTMLAnchorElement>(root, 'bx-pagination a[href*="page=2"]').click();
  await settle(harness.fixture);
  expect(list.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
    [1, 50],
    [2, 50],
  ]);
  expect(params()).toEqual({ page: '2', size: '50' });
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(1);
  expect(root.querySelector('tbody .title')?.getAttribute('href')).toBe('/content/50');
});

it('retains size and safe list context through the real editor, an existing save and Back', async () => {
  const { root, harness, router, list, save } = await renderPage(
    retainedAddress + '&unsafe=ignored',
    51,
  );
  find<HTMLAnchorElement>(root, '.title').click();
  await settle(harness.fixture);
  const editorRoot = harness.routeNativeElement;
  if (!editorRoot) throw new Error('Missing editor');
  const back = find<HTMLAnchorElement>(editorRoot, 'a.link');
  expect(router.parseUrl(back.getAttribute('href') ?? '').queryParams).toEqual(retainedParams);
  const editor = harness.routeDebugElement?.componentInstance as AdminBlogEditor;
  await editor.save();
  expect(save).toHaveBeenCalledWith('2', expect.objectContaining({ version: 3 }));
  back.click();
  await settle(harness.fixture);
  expect(list.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
    [2, 50],
    [2, 50],
  ]);
});

it('retains size in the new editor save return state and its Back link', async () => {
  const { router, harness, list, save } = await renderPage(retainedAddress, 51);
  const address = router.url;
  await router.navigateByUrl('/content/new?kind=post');
  await settle(harness.fixture);
  const creationRoot = harness.routeNativeElement;
  if (!creationRoot) throw new Error('Missing new editor');
  for (const [selector, value] of [
    ['.translation input', 'New content'],
    ['bx-blog-body-editor textarea', 'Draft body'],
  ] as const) {
    const field = find<HTMLInputElement | HTMLTextAreaElement>(creationRoot, selector);
    field.value = value;
    field.dispatchEvent(new Event('input'));
  }
  await settle(harness.fixture);
  const creation = harness.routeDebugElement?.componentInstance as AdminBlogEditor;
  await creation.save();
  await settle(harness.fixture);
  expect(save).toHaveBeenLastCalledWith(null, expect.objectContaining({ kind: 'post' }));
  expect(router.lastSuccessfulNavigation()?.extras.state?.['contentList']).toBe(address);
  const retainedRoot = harness.routeNativeElement;
  if (!retainedRoot) throw new Error('Missing retained editor');
  const retained = find<HTMLAnchorElement>(retainedRoot, 'a.link');
  expect(router.parseUrl(retained.getAttribute('href') ?? '').queryParams).toEqual(retainedParams);
  retained.click();
  await settle(harness.fixture);
  expect(list.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
    [2, 50],
    [2, 50],
  ]);
});

it('retains the routed size after recreating the list', async () => {
  const { harness, router, list, params } = await renderPage(retainedAddress, 51);
  const original = harness.routeDebugElement?.componentInstance as AdminContent;
  await router.navigateByUrl('/content/2');
  await settle(harness.fixture);
  await router.navigateByUrl(retainedAddress);
  await settle(harness.fixture);
  expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(AdminContent);
  expect(harness.routeDebugElement?.componentInstance).not.toBe(original);
  expect(
    harness.routeNativeElement?.querySelector<HTMLSelectElement>('bx-pagination select')?.value,
  ).toBe('50');
  expect(params()).toEqual(retainedParams);
  expect(list.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
    [2, 50],
    [2, 50],
  ]);
});

it('recovers an echoed out-of-range page once and keeps the requested size', async () => {
  const { params, list, root } = await renderPage('/content?size=50&page=9', 80);
  expect(list.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
    [9, 50],
    [2, 50],
  ]);
  expect(params()).toEqual({ page: '2', size: '50' });
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(3);
  expect(root.querySelector('.range')?.textContent).toContain('51–80 of 80');
});

it('does not loop if the correction also returns an out-of-range page', async () => {
  const { harness, router, root, list, params } = await render('/content?size=50');
  list.mockClear().mockImplementation(query =>
    of({
      items: [],
      total: 0,
      page: query.page ?? 1,
      pages: Math.max(1, (query.page ?? 1) - 1),
      pageSize: 50,
      routesRevision: '',
    }),
  );
  await router.navigateByUrl('/content?size=50&page=9');
  await settle(harness.fixture);
  expect(list.mock.calls.map(([query]) => query.page)).toEqual([9, 8]);
  expect(params()).toEqual({ size: '50', page: '8' });
  expect(root.querySelector('.range')).toBeNull();
  expect(root.querySelector('bx-pagination a')).toBeNull();
});

it.each([0, 1])('keeps the size control and truthful range for %s rows', async count => {
  const { root } = await render('/content?size=100', many(count));
  expect(find<HTMLSelectElement>(root, 'bx-pagination select').value).toBe('100');
  expect(root.querySelector('bx-pagination nav')).toBeNull();
  expect(root.querySelector('.range')?.textContent).toContain(
    count === 0 ? '0–0 of 0' : '1–1 of 1',
  );
});

it('clears count and footer during pending/error responses and retries with the requested size', async () => {
  const { root, harness, router, list } = await render('/content?size=100');
  const pending = new Subject<ContentList>();
  list.mockReturnValueOnce(pending);
  await router.navigateByUrl('/content?size=100&q=Example');
  harness.fixture.detectChanges();
  expect(root.querySelector('.live')?.textContent?.trim()).toBe('');
  expect(root.querySelector('.range')).toBeNull();
  expect(root.querySelector('bx-pagination a')).toBeNull();
  pending.error(new ApiError(500));
  await settle(harness.fixture);
  expect(root.querySelector('.live')?.textContent?.trim()).toBe('');
  expect(root.querySelector('.range')).toBeNull();
  expect(root.querySelector('bx-pagination a')).toBeNull();
  find<HTMLButtonElement>(root, 'bx-error-state button').click();
  await settle(harness.fixture);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
  expect(root.querySelector('.range')?.textContent).toContain('1–3 of 3');
  expect(root.querySelector('.live')?.textContent?.trim()).toBe('3 items');
});

it('shows an honest capped total and clears the note after an uncapped response', async () => {
  // Totals belong to the list and pagination; avoid mounting 100 table rows and their card copies here.
  // Recompile the routed owner too: earlier tests cached its view with the real Table definition.
  TestBed.overrideComponent(AdminContent, {});
  TestBed.overrideComponent(Table, { set: { template: '' } });
  const { list, router } = setup();
  list.mockReturnValueOnce(
    of({
      items: many(100),
      total: 5000,
      page: 1,
      pages: 50,
      pageSize: 100,
      truncated: true,
      routesRevision: 'rev',
    }),
  );
  const { root, harness } = await open('/content?size=100&q=Example');
  expect(root.querySelector('bx-table')).not.toBeNull();
  expect(root.querySelectorAll('tbody tr')).toHaveLength(0);
  expect(root.querySelector('p[role=note]')?.textContent?.trim()).toBe(
    'Only the newest 5,000 items are listed and counted.',
  );
  expect(root.querySelector('.range')?.textContent).toContain('1–100 of 5,000');
  expect(root.querySelector('.live')?.textContent?.trim()).toBe('5000 items');
  await router.navigateByUrl('/content?size=100');
  await settle(harness.fixture);
  expect(root.querySelector('p[role=note]')).toBeNull();
  expect(root.querySelector('.range')?.textContent).toContain('1–3 of 3');
  expect(root.querySelector('.live')?.textContent?.trim()).toBe('3 items');
});

it('drops old account rows and pending responses and reads only the new account preference', async () => {
  const { root, harness, list, account, router } = await render('/content', many(1));
  const preferences = TestBed.inject(AdminListPreferences);
  preferences.write('one', ADMIN_LIST_IDS.content, CONTENT_LIST_PROFILE, 100);
  preferences.write('two', ADMIN_LIST_IDS.content, CONTENT_LIST_PROFILE, 50);
  const stale = new Subject<ContentList>();
  list.mockReturnValueOnce(stale);
  await router.navigateByUrl('/content?size=25&q=old');
  harness.fixture.detectChanges();
  const pending = new Subject<ContentList>();
  list.mockReturnValueOnce(pending);
  account.set(null);
  harness.fixture.detectChanges();
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(0);
  account.set('two');
  await router.navigateByUrl('/content');
  harness.fixture.detectChanges();
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(0);
  pending.next({
    items: many(2).map(row => ({ ...row, id: 'new-' + row.id, title: 'New account' })),
    total: 2,
    page: 1,
    pages: 1,
    pageSize: 50,
    routesRevision: 'two',
  });
  pending.complete();
  await settle(harness.fixture);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 50 }));
  expect(preferences.read('one', ADMIN_LIST_IDS.content, CONTENT_LIST_PROFILE)).toBe(100);
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(2);
  stale.next({
    items: many(1),
    total: 1,
    page: 1,
    pages: 1,
    pageSize: 25,
    routesRevision: 'old',
  });
  stale.complete();
  await settle(harness.fixture);
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(2);
  expect([...root.querySelectorAll('tbody .title')].map(link => link.getAttribute('href'))).toEqual(
    ['/content/new-0', '/content/new-1'],
  );
  expect(root.querySelector('.range')?.textContent).toContain('1–2 of 2');
});

it.each(['size=20', 'size=999999999', 'size=50&size=100'])(
  'rejects untrusted routed and stored sizes: %s',
  async query => {
    localStorage.setItem('bx_admin_list_page_size:content:one', 'all');
    const { list, params } = await render('/content?' + query);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 25 }));
    expect(params()).toEqual({ page: '1', size: '25' });
  },
);

it.each([
  ['en', 1, 'item'],
  ['pl', 2, 'elementy'],
  ['pl', 5, 'elementów'],
] as const)('uses the %s content count for %s rows', async (locale, count, noun) => {
  setup(many(count));
  const { root } = await open('/content', locale);
  expect(root.querySelector('.live')?.textContent?.trim()).toBe(`${count} ${noun}`);
});

it('keeps pending tag IDs out of the view until their lookup resolves', async () => {
  const response = new Subject<AdminBlogTermDetail>();
  const { root, harness, getTag, router, list } = await render(
    `/content?tag=${tag.id}&sort=title&page=3`,
    [],
    undefined,
  );
  expect(getTag).toHaveBeenCalledWith('tags', tag.id);
  const otherId = '019abaaa-0000-7000-8000-000000000002';
  getTag.mockReturnValue(response);
  await router.navigateByUrl(`/content?tag=${otherId}&sort=title&page=3`);
  await new Promise(resolve => setTimeout(resolve, 0));
  harness.fixture.detectChanges();
  expect(root.textContent).not.toContain(tag.id);
  expect(root.textContent).not.toContain(otherId);
  expect(root.querySelector('bx-active-filters[data-shown] bx-skeleton')).not.toBeNull();
  response.next(tag);
  response.complete();
  await settle(harness.fixture);
  expect(root.querySelector('bx-active-filters[data-shown]')).toBeNull();
  expect(root.querySelector('bx-empty-state')?.textContent).toContain(
    'No posts have the tag "C++ & Angular" yet.',
  );
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ tag: otherId, page: 1 }));
});

it('restores the tag from the URL and clears only that filter from the empty state', async () => {
  const { root, harness, list, params } = await render(
    `/content?tag=${tag.id}&sort=title&page=3`,
    [],
  );
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ tag: tag.id, page: 1 }));
  expect(root.querySelector('bx-empty-state')?.textContent).toContain(
    'No posts have the tag "C++ & Angular" yet.',
  );
  find<HTMLButtonElement>(root, 'bx-empty-state button').click();
  await settle(harness.fixture);
  expect(params()).toEqual({ page: '1', size: '25', sort: 'title' });
});

it('clears only the tag chip while retaining the other filters', async () => {
  const { root, harness, params } = await render(`/content?tag=${tag.id}&q=Example&sort=title`, []);
  find<HTMLButtonElement>(root, 'bx-active-filters[data-shown] bx-chip button').click();
  await settle(harness.fixture);
  expect(params()).toEqual({ page: '1', size: '25', q: 'Example', sort: 'title' });
});

it.each(['', '&q=Example'])(
  'distinguishes empty trash from filtered results (%s)',
  async filter => {
    const { root } = await render('/content?status=trash' + filter, []);
    const empty = find(root, 'bx-empty-state');
    expect(find(empty, '[role=heading]').textContent?.trim()).toBe(
      filter === '' ? 'The trash is empty' : 'No matching content',
    );
    expect(empty.querySelector('button')?.textContent?.trim() ?? null).toBe(
      filter === '' ? null : 'Clear filters',
    );
  },
);

it.each(['status=draft', 'language=fr', 'q=Example', 'kind=post'])(
  'shows the generic no-matches state when the tag is combined with %s',
  async filter => {
    const { root, harness, params } = await render(`/content?tag=${tag.id}&${filter}`, []);
    expect(root.querySelector('bx-active-filters[data-shown] bx-chip')?.textContent).toBe(
      'Tag: C++ & Angular',
    );
    expect(find(root, 'bx-empty-state [role=heading]').textContent?.trim()).toBe(
      'No matching content',
    );
    const reset = find<HTMLButtonElement>(root, 'bx-empty-state button');
    expect(reset.textContent?.trim()).toBe('Clear filters');
    reset.click();
    await settle(harness.fixture);
    expect(params()).toEqual({ page: '1', size: '25' });
  },
);

it.each([404, 500])('handles a tag lookup failure %s without displaying its ID', async status => {
  const { root, harness, params } = await render(
    `/content?tag=${tag.id}&q=Example&sort=title`,
    [],
    undefined,
    throwError(() => new ApiError(status)),
  );
  expect(root.textContent).not.toContain(tag.id);
  expect(root.textContent).not.toContain('Deleted tag');
  if (status === 404) {
    expect(root.querySelectorAll('bx-active-filters[data-shown] bx-chip')).toHaveLength(1);
    expect(find(root, 'bx-empty-state [role=heading]').textContent?.trim()).toBe(
      'This tag no longer exists.',
    );
    expect(root.querySelector('.live')).toBeNull();
    find<HTMLButtonElement>(root, 'bx-empty-state button').click();
    await settle(harness.fixture);
    expect(params()).toEqual({ page: '1', size: '25', q: 'Example', sort: 'title' });
    expect(root.querySelector('.live')?.textContent?.trim()).toBe('0 items');
  } else expect(root.querySelector('bx-error-state')).not.toBeNull();
});

it.each([
  ['Blog categories', '/content/categories'],
  ['Blog tags', '/content/tags'],
])('opens %s through Manage with read permission alone', async (label, destination) => {
  const { harness, root, router } = await render('/content', items, right => right === 'blog.read');
  const menu = find(root, 'bx-menu-button.manage');
  expect(find(menu, '[role=menu]').getAttribute('popover')).toBe('manual');
  expect(find(menu, '.label').textContent).toBe('Manage');
  expect(find(menu, '.text').textContent).toBe('Manage');
  expect(root.querySelector('.new-content')).toBeNull();
  find<HTMLButtonElement>(menu, 'button').click();
  await settle(harness.fixture);
  const links = [...menu.querySelectorAll<HTMLAnchorElement>('[role=menuitem]')];
  expect(links.map(link => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([
    ['Blog categories', '/content/categories'],
    ['Blog tags', '/content/tags'],
  ]);
  links.find(link => link.textContent?.trim() === label)?.click();
  await settle(harness.fixture);
  expect(router.url).toBe(destination + '?page=1&size=25');
});

it('shows both kinds by default, a neutral unsortable Type column and labelled mobile cells', async () => {
  const { root, list } = await render();
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: '', page: 1 }));
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(3);
  const typeHeader = find(root, 'thead th:nth-child(3)');
  expect(typeHeader.textContent?.trim()).toBe('Type');
  expect(typeHeader.querySelector('button')).toBeNull();
  expect(typeHeader.hasAttribute('aria-sort')).toBe(false);
  expect(
    [...root.querySelectorAll('tbody tr td:nth-child(3)')].map(cell => cell.textContent?.trim()),
  ).toEqual(['Page', 'Post', 'Page']);
  expect(
    [...root.querySelectorAll('tbody .publication-status bx-badge')].map(badge =>
      badge.textContent?.trim(),
    ),
  ).toEqual(['Published', 'Scheduled', 'Draft']);
  expect(
    [...root.querySelectorAll('tbody .publication-status bx-badge')].map(badge =>
      badge.getAttribute('data-tone'),
    ),
  ).toEqual(['success', 'info', 'warning']);
  expect(root.querySelector('.status-toggle')).toBeNull();
  expect(
    [...root.querySelectorAll('bx-select option')]
      .slice(0, 3)
      .map(option => option.textContent?.trim()),
  ).toEqual(['All types', 'Page', 'Post']);
  expect(root.querySelector('bx-checkbox.not-placed')).toBeNull();
});

it('filters by type, resets pagination and retains other URL state', async () => {
  const { harness, list, params, selectType, router } = await render(
    '/content?q=Example&status=draft&language=fr&sort=title&dir=asc&page=3',
  );
  await selectType('post');
  expect(params()).toEqual({
    page: '1',
    size: '25',
    q: 'Example',
    status: 'draft',
    language: 'fr',
    sort: 'title',
    dir: 'asc',
  });
  expect(router.url.split('?')[0]).toBe('/content/posts');
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'post', page: 1 }));
  expect(
    harness.routeNativeElement?.querySelectorAll('tbody tr:has(th[scope="row"])'),
  ).toHaveLength(1);
});

it('restores the type and search when returning to a filtered URL', async () => {
  const { harness, root, list, router } = await render();
  await router.navigateByUrl(
    '/content?kind=post&q=Example&status=draft&language=fr&sort=title&dir=asc',
  );
  await settle(harness.fixture);
  expect(find<HTMLSelectElement>(root, 'bx-select select').value).toBe('post');
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'post', search: 'Example' }),
  );
});

it('removes only the type chip', async () => {
  const { harness, root, list, params } = await render(
    '/content?kind=post&q=Example&status=draft&language=fr&sort=title&dir=asc',
  );
  find<HTMLButtonElement>(root, 'bx-active-filters[data-shown] bx-chip button').click();
  await settle(harness.fixture);
  expect(params()['kind']).toBeUndefined();
  expect(params()['q']).toBe('Example');
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: '' }));
});

it('offers Without placement for either type and resets it when changing type', async () => {
  const { harness, list, params, selectType, router } = await render('/content?notPlaced=1&page=3');
  expect(
    find<HTMLSelectElement>(harness.fixture.nativeElement as HTMLElement, 'bx-select select').value,
  ).toBe('page');
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'page', notPlaced: true }));
  await selectType('post');
  expect(router.url).toBe('/content/posts?page=1&size=25');
  expect(params()).toEqual({ page: '1', size: '25' });
  expect(harness.routeNativeElement?.querySelector('bx-checkbox.not-placed')).not.toBeNull();
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'post', notPlaced: false, page: 1 }),
  );
});

it('sets Without placement on Page and resets the page', async () => {
  const { root, harness, list, params, router } = await render('/content?kind=page&page=3');
  find<HTMLInputElement>(root, 'bx-checkbox input').click();
  await settle(harness.fixture);
  expect(router.url.split('?')[0]).toBe('/content/pages');
  expect(params()).toEqual({ page: '1', size: '25', notPlaced: '1' });
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'page', notPlaced: true, page: 1 }),
  );
});

it('clears Without placement when removing the type chip', async () => {
  const { root, harness, params } = await render('/content?kind=page&notPlaced=1');
  find<HTMLButtonElement>(root, 'bx-active-filters[data-shown] bx-chip button').click();
  await settle(harness.fixture);
  expect(params()).toEqual({ page: '1', size: '25' });
  expect(root.querySelector('bx-checkbox.not-placed')).toBeNull();
});

it.each([
  ['  Über 100%_guide  ', 'Über 100%_guide'],
  ['', ''],
])('searches for "%s", keeping the other filters and resetting the page', async (term, search) => {
  const { harness, root, list, params } = await render(
    '/content?kind=post&q=Old&page=3&status=scheduled&language=fr',
  );
  const input = find<HTMLInputElement>(root, 'input[name=q]');
  const form = find<HTMLFormElement>(root, 'form');
  expect(input.value).toBe('Old');
  input.value = term;
  input.dispatchEvent(new Event('input'));
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(harness.fixture);
  expect(params()).toEqual({
    page: '1',
    size: '25',
    kind: 'post',
    ...(search ? { q: search } : {}),
    status: 'scheduled',
    language: 'fr',
  });
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: 'post',
      search,
      status: 'scheduled',
      language: 'fr',
      page: 1,
    }),
  );
});

it('keeps typed text while a filter changes, and forgets it with the filters', async () => {
  const { harness, root, params } = await render('/content?kind=post&q=Old&status=scheduled');
  const input = (): HTMLInputElement => find<HTMLInputElement>(root, 'input[name=q]');

  input().value = 'New words';
  input().dispatchEvent(new Event('input'));
  await TestBed.inject(Router).navigateByUrl('/content?kind=post&q=Old&status=draft');
  await settle(harness.fixture);
  expect(input().value).toBe('New words');

  // a link or the back button with another search still fills the field
  await TestBed.inject(Router).navigateByUrl('/content?kind=post&q=Linked');
  await settle(harness.fixture);
  expect(input().value).toBe('Linked');

  input().value = 'New words';
  input().dispatchEvent(new Event('input'));
  find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(harness.fixture);
  expect(params()['q']).toBe('New words');
});

it('keeps type, search and sort when following a pagination link', async () => {
  const first = items[0];
  if (first === undefined) throw new Error('Missing content fixture');
  const records = Array.from({ length: 26 }, (_, index) => ({
    ...first,
    id: String(index),
  }));
  const { harness, root, list, params } = await render(
    '/content?kind=page&q=Example&sort=title',
    records,
  );
  find<HTMLAnchorElement>(root, 'bx-pagination a[href*="page=2"]').click();
  await settle(harness.fixture);
  expect(params()).toEqual({ size: '25', kind: 'page', q: 'Example', sort: 'title', page: '2' });
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'page', search: 'Example', sort: 'title', page: 2 }),
  );
});

it.each([
  [2, 'Publish', 'Contact', true, 'It becomes public in every language that has a text.'],
  [
    0,
    'Unpublish',
    'About us',
    false,
    'It leaves the website in every language. Links to it end on a not-found page.',
  ],
  [
    1,
    'Cancel schedule',
    'Latest news',
    false,
    'It goes back to draft and is not published at the planned time.',
  ],
] as const)(
  'confirms %s / %s, preserves the view, locks other rows and restores focus',
  async (index, action, title, published, text) => {
    const records = items.slice();
    const { harness, root, publish, list, router } = await render(
      '/content?status=draft&sort=title&dir=desc&page=1',
      records,
    );
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const response = new Subject<object>();
    publish.mockReturnValue(response);
    const opener = find<HTMLButtonElement>(
      root,
      `.publication-action[data-content-id="${index}"] button`,
    );
    expect(opener.getAttribute('aria-label')).toBe(
      `${index === 1 ? 'Cancel the schedule of' : action} "${title}"`,
    );
    const address = router.url;
    const calls = list.mock.calls.length;
    opener.click();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'dialog[open]');
    expect(publish).not.toHaveBeenCalled();
    const heading = find(dialog, 'h2');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(heading.textContent).toBe(
      `${index === 1 ? 'Cancel the schedule of' : action} "${title}"?`,
    );
    expect(find(dialog, '.body p').textContent?.trim()).toBe(text);
    expect(
      [...dialog.querySelectorAll('footer button')].map(button => button.textContent?.trim()),
    ).toEqual([index === 1 ? 'Keep schedule' : 'Cancel', action]);
    const cancel = find<HTMLButtonElement>(dialog, 'footer button');
    cancel.click();
    await settle(harness.fixture);
    expect(document.activeElement).toBe(opener);
    expect(publish).not.toHaveBeenCalled();
    opener.click();
    await settle(harness.fixture);
    find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
    await settle(harness.fixture);
    expect(dialog.open).toBe(published);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(
      ...(published ? [String(index), true, []] : [String(index), false]),
    );
    expect(opener.getAttribute('aria-busy')).toBe('true');
    const others = [
      ...root.querySelectorAll<HTMLButtonElement>('tbody .publication-action button'),
    ].filter(button => button !== opener);
    expect(others.map(button => button.disabled)).toEqual([true, true]);
    opener.click();
    expect(publish).toHaveBeenCalledTimes(1);
    const changed = records[index];
    if (changed === undefined) throw new Error('Missing content fixture');
    records[index] = { ...changed, publicationState: published ? 'published' : 'draft' };
    response.next({});
    response.complete();
    await settle(harness.fixture);
    expect(list).toHaveBeenCalledTimes(calls + 1);
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'draft', sort: 'title', direction: 'desc', page: 1 }),
    );
    expect(router.url).toBe(address);
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      kind: 'success',
      message:
        index === 1
          ? `The schedule of "${title}" is cancelled.`
          : `"${title}" is ${published ? 'published' : 'no longer public'}.`,
    });
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute('aria-label')).toBe(
      `${published ? 'Unpublish' : 'Publish'} "${title}"`,
    );
    expect(opener.getAttribute('aria-busy')).toBeNull();
    expect(others.map(button => button.disabled)).toEqual([false, false]);
  },
);

it.each([0, 2])(
  'restores row %s focus to the visible card after a publication change',
  async index => {
    const { root, harness, publish } = await render();
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const copies = [
      ...root.querySelectorAll<HTMLElement>(`.publication-action[data-content-id="${index}"]`),
    ];
    expect(copies).toHaveLength(2);
    for (const copy of copies)
      Reflect.set(copy, 'checkVisibility', () => copy.closest('.cards') !== null);
    const card = find<HTMLButtonElement>(
      root,
      `.cards .publication-action[data-content-id="${index}"] button`,
    );
    card.focus();
    card.click();
    await settle(harness.fixture);
    find<HTMLButtonElement>(root, 'dialog[open] footer bx-button:last-child button').click();
    await settle(harness.fixture);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(card);
  },
);

it('explains the future website visibility in the Publish dialog only', async () => {
  const draft = items[2];
  if (draft === undefined) throw new Error('Missing draft fixture');
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const records = [future, new Date(Date.now() - 86_400_000).toISOString(), null].map(
    (visibleFrom, index) => ({ ...draft, id: String(index), visibleFrom }),
  );
  const { harness, root } = await render('/content', records);
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  for (const [index, item] of records.entries()) {
    find<HTMLButtonElement>(
      root,
      `.publication-action[data-content-id="${item.id}"] button`,
    ).click();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-publish-dialog dialog[open]');
    const expected = ['It becomes public in every language that has a text.'];
    if (index === 0) {
      const time = formatDate(new Date(future), 'en', { dateStyle: 'medium', timeStyle: 'short' });
      expected.push(`The website shows it from ${time}.`);
      expect(find(root, 'tbody .period').textContent).toContain(time);
    }
    expect(
      [...dialog.querySelectorAll('.body p:not([role=status])')].map(p => p.textContent?.trim()),
    ).toEqual(expected);
    find<HTMLButtonElement>(dialog, 'footer button').click();
    await settle(harness.fixture);
  }
});

it('names a block that starts later in the Publish dialog, and summarises several', async () => {
  const { harness, root, blocks } = await render('/content', items);
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  const later = (days: number, type = 'text') => ({
    type,
    visibleFrom: new Date(Date.now() + days * 86_400_000).toISOString(),
  });
  const notes = async (): Promise<(string | undefined)[]> => {
    find<HTMLButtonElement>(root, '.publication-action[data-content-id="2"] button').click();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-publish-dialog dialog[open]');
    const out = [...dialog.querySelectorAll('.body p:not([role=status])')].map(p =>
      p.textContent?.trim(),
    );
    find<HTMLButtonElement>(dialog, 'footer button').click();
    await settle(harness.fixture);
    return out;
  };

  expect(await notes()).toHaveLength(1);
  blocks.value = [later(2), { type: 'text', visibleFrom: null }];
  expect((await notes())[1]).toMatch(/^The website shows block "[^"]+" from .+\.$/);
  blocks.value = [later(3), later(2, 'quote')];
  expect((await notes())[1]).toMatch(
    /^2 blocks appear on the website later; the first one from .+\.$/,
  );
});

it.each(['returned', 'failed'] as const)(
  'waits for the block lookup (%s) as well as the image check before enabling publication',
  async outcome => {
    const draft = items[2];
    if (draft === undefined) throw new Error('Missing draft fixture');
    const from = new Date(Date.now() + 86_400_000).toISOString();
    const { harness, root, get, publicationCheck, publish } = await render('/content', [
      ...items.slice(0, 2),
      { ...draft, visibleFrom: from },
    ]);
    const blocks = new Subject<{ blocks: object[] }>();
    const images = new Subject<PublicationCheck>();
    get.mockReturnValueOnce(blocks);
    publicationCheck.mockReturnValueOnce(images);
    const opener = find<HTMLButtonElement>(root, '.publication-action[data-content-id="2"] button');
    opener.click();
    await settle(harness.fixture);
    expect(get).toHaveBeenCalledWith('2');
    expect(publicationCheck).toHaveBeenCalledWith('2', undefined);
    expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
    images.next({ references: [], releasableBy: [], limit: 200, truncated: false });
    images.complete();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-publish-dialog dialog[open]');
    const confirm = find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button');
    expect(confirm.disabled).toBe(true);
    expect(find(dialog, 'bx-spinner [role="status"]').textContent).toBe('Checking blocks …');
    expect(find(dialog, '.loading-blocks span[aria-hidden="true"]').textContent).toBe(
      'Checking blocks …',
    );
    expect(opener.getAttribute('aria-busy')).toBe('true');
    expect(
      [...root.querySelectorAll<HTMLButtonElement>('tbody .publication-action button')]
        .filter(button => button !== opener)
        .map(button => button.disabled),
    ).toEqual([true, true]);
    confirm.click();
    // Guard clicks delivered before the disabled binding has rendered as well.
    find<HTMLElement>(dialog, 'footer bx-button:last-child').click();
    expect(publish).not.toHaveBeenCalled();
    if (outcome === 'returned') {
      blocks.next({ blocks: [{ type: 'text', visibleFrom: from }] });
      blocks.complete();
    } else blocks.error(new ApiError(500));
    await settle(harness.fixture);
    expect(confirm.disabled).toBe(false);
    expect(dialog.textContent).not.toContain('Checking blocks …');
    const lead = [...dialog.querySelectorAll('.body p:not([role=status])')].map(p =>
      p.textContent?.trim(),
    );
    expect(lead[1]).toBe(
      `The website shows it from ${formatDate(new Date(from), 'en', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })}.`,
    );
    if (outcome === 'returned') expect(lead[2]).toMatch(/^The website shows block "[^"]+" from /);
    else expect(lead).toHaveLength(2);
    expect(publish).not.toHaveBeenCalled();
    confirm.click();
    await settle(harness.fixture);
    expect(publish).toHaveBeenCalledWith('2', true, []);
    expect(dialog.open).toBe(false);
  },
);

it.each(['response', 'error', 'empty'] as const)(
  'keeps a reopened publication dialog locked when an older block lookup ends with %s',
  async outcome => {
    const { harness, root, get, publish, publicationCheck } = await render();
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const older = new Subject<{ blocks: object[] }>();
    const current = new Subject<{ blocks: object[] }>();
    get.mockReturnValueOnce(older).mockReturnValueOnce(current);
    const opener = find<HTMLButtonElement>(root, '.publication-action[data-content-id="2"] button');
    opener.click();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-publish-dialog dialog[open]');
    find<HTMLButtonElement>(dialog, 'footer button').click();
    await settle(harness.fixture);
    expect(opener.getAttribute('aria-busy')).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.click();
    await settle(harness.fixture);
    expect(get).toHaveBeenCalledTimes(2);
    expect(publicationCheck).toHaveBeenCalledTimes(2);
    if (outcome === 'error') older.error(new ApiError(500));
    else {
      if (outcome === 'response') {
        older.next({
          blocks: [{ type: 'text', visibleFrom: new Date(Date.now() + 86_400_000).toISOString() }],
        });
      }
      older.complete();
    }
    await settle(harness.fixture);
    const confirm = find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button');
    expect(dialog.open).toBe(true);
    expect(confirm.disabled).toBe(true);
    expect(dialog.querySelectorAll('.body p:not(.loading-blocks):not([role=status])')).toHaveLength(
      1,
    );
    expect(find(dialog, 'bx-spinner [role="status"]').textContent).toBe('Checking blocks …');
    find<HTMLElement>(dialog, 'footer bx-button:last-child').click();
    expect(publish).not.toHaveBeenCalled();
    current.next({ blocks: [] });
    current.complete();
    await settle(harness.fixture);
    expect(confirm.disabled).toBe(false);
    expect(dialog.textContent).not.toContain('Checking blocks …');
  },
);

it('focuses the live count after the changed row leaves the filtered list', async () => {
  const records = items.slice();
  const { harness, root, publish } = await render('/content?status=published', records);
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  const response = new Subject<object>();
  publish.mockReturnValue(response);
  find<HTMLButtonElement>(root, '.publication-action button').click();
  await settle(harness.fixture);
  find<HTMLButtonElement>(root, 'dialog[open] footer bx-button:last-child button').click();
  records.shift();
  response.next({});
  response.complete();
  await settle(harness.fixture);
  expect(document.activeElement).toBe(find(root, 'p.live[tabindex="-1"]'));
});

it.each([
  ['the list loads after unpublishing', '', '.publication-action'],
  ['the request to unpublish runs', '', '.publication-action'],
  ['the request to restore runs', '?status=trash', '.trash-restore'],
])('leaves the focus in the search that the person has begun while %s', async (when, url, row) => {
  const { harness, root, list, answerList, publish, restore } = await render(
    '/content' + url,
    items.map(item => ({ ...item, trashed: url !== '' })),
  );
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  const [response, slow] = [new Subject<AdminBlogPost>(), new Subject<void>()];
  if (when.includes('request')) {
    publish.mockReturnValue(response);
    restore.mockReturnValue(response);
  }
  list.mockImplementation(query => slow.pipe(switchMap(() => answerList(query))));
  find<HTMLButtonElement>(root, row + ' button').click();
  await settle(harness.fixture);
  root.querySelector<HTMLButtonElement>('dialog[open] footer bx-button:last-child button')?.click();
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(list).toHaveBeenCalledTimes(when.includes('request') ? 1 : 2);
  const search = find<HTMLInputElement>(root, 'form[role=search] input');
  search.focus();
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  response.next({} as AdminBlogPost);
  // The page is not stable before the list has answered, so `settle` would wait for ever.
  await frame();
  harness.fixture.detectChanges();
  slow.next();
  await settle(harness.fixture);
  expect(list).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(search);
});

it('puts the focus on the count after a move to the trash, also when a key was pressed in the dialog', async () => {
  const records = items.slice();
  const { harness, root, trash } = await render('/content', records);
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  const response = new Subject<AdminBlogPost>();
  trash.mockReturnValue(response);
  find<HTMLButtonElement>(root, '.trash-move button').click();
  await settle(harness.fixture);
  const dialog = find(root, 'dialog[open]');
  find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
  await settle(harness.fixture);
  expect(trash).toHaveBeenCalled();
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  records.shift();
  response.next({} as AdminBlogPost);
  await settle(harness.fixture);
  expect(root.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(2);
  expect(document.activeElement).toBe(root.querySelector('.live'));
});

describe('a focus that waits for the list after an entry has left it', () => {
  /** The page is not stable before the list has answered, so `settle` would wait for ever. */
  async function redraw({ harness }: { harness: RouterTestingHarness }): Promise<void> {
    for (let step = 0; step < 4; step++) {
      await frame();
      harness.fixture.detectChanges();
    }
  }
  /** Restores the first entry in sight and holds the list back until `answer()`. */
  async function restoreWithSlowList(page: 1 | 2) {
    const records = many(page === 1 ? 51 : 26).map(item => ({ ...item, trashed: true }));
    const context = await render(`/content?status=trash&page=${page}&size=25`, records);
    document.body.append(context.harness.fixture.nativeElement as HTMLElement);
    const open = new BehaviorSubject(false);
    context.list.mockImplementation(query =>
      open.pipe(
        filter(Boolean),
        take(1),
        switchMap(() => context.answerList(query)),
      ),
    );
    find<HTMLButtonElement>(context.root, '.trash-restore button').click();
    records.splice((page - 1) * 25, 1);
    await redraw(context);
    return {
      ...context,
      answer: async (): Promise<void> => {
        open.next(true);
        await settle(context.harness.fixture);
        await settle(context.harness.fixture);
      },
    };
  }

  it('goes to the count when the page has gone with its last entry, also after a click beside the list', async () => {
    const { root, params, answer } = await restoreWithSlowList(2);
    clickBeside(root);
    await answer();
    expect(params()['page']).toBe('1');
    expect(document.activeElement).toBe(root.querySelector('.live'));
  });

  it('goes nowhere when the person has turned the page, also after a click beside the list', async () => {
    const context = await restoreWithSlowList(1);
    const { root, params, answer } = context;
    find<HTMLAnchorElement>(root, 'bx-pagination a[href*="page=2"]').click();
    await redraw(context);
    clickBeside(root);
    await answer();
    expect(params()['page']).toBe('2');
    expect(document.activeElement).not.toBe(root.querySelector('.live'));
  });

  it('goes nowhere when the browser has gone back to another view', async () => {
    const context = await restoreWithSlowList(1);
    // The Back button of the browser: no click and no key reaches the page.
    await context.router.navigateByUrl('/content?status=trash&page=1&size=25&q=Content');
    await redraw(context);
    await context.answer();
    expect(document.activeElement).not.toBe(context.root.querySelector('.live'));
  });
});

it.each([
  [403, 'You may not publish or unpublish content.', 'filter'],
  [422, '"About us" cannot be published yet. Open it to see what is missing.', 'sort'],
  [500, 'The change could not be saved. Try again.', 'page'],
  [null, 'The change could not be saved. Try again.', 'filter'],
] as const)(
  'handles action error %s and clears it when the view changes',
  async (status, message, change) => {
    const records = many(change === 'page' ? 26 : 1);
    const { harness, root, publish, list, selectType } = await render('/content', records);
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const response = new Subject<object>();
    publish.mockReturnValue(response);
    const opener = find<HTMLButtonElement>(root, '.publication-action button');
    opener.click();
    await settle(harness.fixture);
    find<HTMLButtonElement>(root, 'dialog[open] footer bx-button:last-child button').click();
    response.error(status === null ? { status: 403 } : new ApiError(status));
    await settle(harness.fixture);
    expect(find(root, 'bx-alert[data-tone="error"]').textContent).toContain(message);
    expect(list).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    expect(document.activeElement).toBe(opener);
    if (change === 'filter') await selectType('page');
    else {
      const selector = change === 'sort' ? 'button.sort' : 'bx-pagination a[href*="page=2"]';
      find<HTMLElement>(root, selector).click();
      await settle(harness.fixture);
    }
    expect(root.querySelector('bx-alert[data-tone="error"]')).toBeNull();
  },
);

it('shows New without a filter reset for an empty installation', async () => {
  const { root } = await render('/content', []);
  expect(find(root, 'bx-empty-state [role=heading]').textContent?.trim()).toBe('No content yet');
  expect(find(root, '.new-content').textContent?.trim()).toBe('New');
  expect(texts(root, 'bx-empty-state button')).toEqual(['New']);
});

it.each([
  ['pages', 'page', 'No pages yet'],
  ['posts', 'post', 'No posts yet.'],
])('keeps %s to their own kind, which is no filter there', async (path, kind, empty) => {
  const { harness, root, params, list } = await render(`/content/${path}?q=Missing`, []);
  expect(texts(root, 'bx-active-filters[data-shown] bx-chip .label')).toEqual([
    'Search content: Missing',
  ]);
  expect(texts(root, 'bx-empty-state [role=heading]')).toEqual(['No matching content']);
  expect(texts(root, 'bx-empty-state button')).toEqual(['Clear filters']);

  find<HTMLButtonElement>(root, 'bx-empty-state button').click();
  await settle(harness.fixture);
  expect(params()).toEqual({ page: '1', size: '25' });
  expect(TestBed.inject(Router).url.split('?')[0]).toBe('/content/' + path);
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ kind, search: '' }));
  expect(root.querySelector('bx-active-filters[data-shown]')).toBeNull();
  expect(root.textContent).not.toContain('Clear filters');
  expect(texts(root, 'bx-empty-state [role=heading]')).toEqual([empty]);

  find<HTMLButtonElement>(root, 'bx-empty-state button').click();
  await settle(harness.fixture);
  expect(find(root, 'dialog[open]').textContent).toContain('Create post');
});

it('offers New in an empty list only to a person who may write', async () => {
  const { root } = await render('/content/posts', [], permission => permission !== 'blog.write');
  expect(texts(root, 'bx-empty-state [role=heading]')).toEqual(['No posts yet.']);
  expect(root.querySelector('bx-empty-state button')).toBeNull();
});

it('distinguishes no matches from an empty installation and clears every filter', async () => {
  const { harness, root, params, list } = await render(
    '/content?kind=page&notPlaced=1&q=Missing&language=de&status=draft&page=3&sort=title',
    [],
  );
  expect(find(root, 'bx-empty-state [role=heading]').textContent?.trim()).toBe(
    'No matching content',
  );
  const clear = find<HTMLButtonElement>(root, 'bx-empty-state button');
  expect(clear.textContent?.trim()).toBe('Clear filters');
  clear.click();
  await settle(harness.fixture);
  expect(params()).toEqual({ page: '1', size: '25', sort: 'title' });
  expect(list).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: '',
      notPlaced: false,
      search: '',
      language: '',
      status: '',
      page: 1,
    }),
  );
});

it.each(['page', 'post'] as const)(
  'opens the type dialog without creating content and routes the %s choice',
  async kind => {
    const { harness, root, router, list } = await render();
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const calls = list.mock.calls.length;
    find<HTMLButtonElement>(root, '.new-content button').click();
    await settle(harness.fixture);
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    expect(dialog.open).toBe(true);
    expect(find(dialog, 'h2').textContent?.trim()).toBe('Choose content type');
    expect(router.url).toBe('/content?page=1&size=25');
    expect(list).toHaveBeenCalledTimes(calls);
    expect(document.activeElement).toBe(find(dialog, '.type-choices button'));
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('.type-choices button');
    expect([...buttons].map(button => button.textContent?.trim())).toEqual([
      'Create page',
      'Create post',
    ]);
    expect(find(dialog, '#create-page-hint').textContent).toBe(
      'Pages belong in your site structure',
    );
    expect(find(dialog, '#create-post-hint').textContent).toBe(
      'Posts use blog categories and tags',
    );
    buttons[kind === 'page' ? 0 : 1]?.click();
    await settle(harness.fixture);
    expect(router.url).toBe('/content/new?kind=' + kind);
  },
);

it.each(['Cancel', 'Escape'])('restores focus to New after %s', async dismissal => {
  const { harness, root, router } = await render();
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  const opener = find<HTMLButtonElement>(root, '.new-content button');
  opener.click();
  await settle(harness.fixture);
  const dialog = find<HTMLDialogElement>(root, 'dialog');
  if (dismissal === 'Cancel') find<HTMLButtonElement>(dialog, 'footer button').click();
  else {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.close();
  }
  await settle(harness.fixture);
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
  expect(router.url).toBe('/content?page=1&size=25');
});

it('hides creation choices without write permission and loads no data without read permission', async () => {
  const { harness, root, list, publish } = await render(
    '/content',
    items,
    permission => permission === 'blog.read',
  );
  expect(list).toHaveBeenCalledTimes(1);
  expect(root.querySelector('.new-content')).toBeNull();
  expect(root.querySelector(':scope > bx-dialog')).toBeNull();
  expect(root.querySelector('.publication-action')).toBeNull();
  expect(root.querySelectorAll('tbody .publication-status bx-badge')).toHaveLength(3);
  expect(publish).not.toHaveBeenCalled();
  const session = TestBed.inject(AdminSession);
  jest.spyOn(session, 'can').mockReturnValue(false);
  await TestBed.inject(Router).navigateByUrl('/content?q=changed');
  await settle(harness.fixture);
  expect(list).toHaveBeenCalledTimes(1);
  expect(root.querySelector('bx-menu-button.manage')).toBeNull();
});

it('checks a Content row and publishes its references through the shared dialog in one write', async () => {
  const { root, harness, publish, publicationCheck } = await render();
  const id = '00000000-0000-4000-8000-000000000101';
  publicationCheck.mockReturnValueOnce(
    of({
      references: [
        {
          id,
          version: 6,
          state: 'releasable',
          asset: null,
          usedIn: [{ place: 'teaser' }],
        },
      ],
      releasableBy: ['ROLE_ADMIN'],
      limit: 200,
      truncated: false,
    }),
  );
  find<HTMLButtonElement>(root, '.publication-action[data-content-id="2"] button').click();
  await settle(harness.fixture);
  expect(publicationCheck).toHaveBeenCalledWith('2', undefined);
  const primary = [
    ...root.querySelectorAll<HTMLButtonElement>('bx-publish-dialog dialog[open] button'),
  ].find(item => item.textContent?.trim() === 'Publish with 1 image');
  if (!primary) throw new Error('Missing image publication confirmation');
  primary.click();
  await settle(harness.fixture);
  expect(publish).toHaveBeenCalledWith('2', true, [{ id, version: 6 }]);
  expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain('1 image released.');
});

it('does not reopen a closed publication dialog when a stale block lookup returns', async () => {
  const { harness, root, get, publish } = await render();
  const stale = new Subject<{ blocks: object[] }>();
  get.mockReturnValueOnce(stale);
  find<HTMLButtonElement>(root, '.publication-action[data-content-id="2"] button').click();
  await settle(harness.fixture);
  const dialog = find<HTMLDialogElement>(root, 'bx-publish-dialog dialog[open]');
  find<HTMLButtonElement>(dialog, 'footer button').click();
  await settle(harness.fixture);
  stale.next({
    blocks: [{ type: 'text', visibleFrom: new Date(Date.now() + 86_400_000).toISOString() }],
  });
  stale.complete();
  await settle(harness.fixture);
  expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
  expect(root.querySelector('.loading-blocks')).toBeNull();
  expect(publish).not.toHaveBeenCalled();
});

it('keeps compact language filters in site order with full accessible names', async () => {
  const first = items[0];
  if (!first) throw new Error('Missing content fixture');
  const record = {
    ...first,
    languages: [...SUPPORTED_LOCALES].reverse().map(locale => ({
      locale,
      title: 'Translated title',
      slug: 'translated',
    })),
  };
  const { root, harness, params } = await render('/content', [record]);
  const tags = Array.from(
    root.querySelectorAll<HTMLButtonElement>('tbody .languages .chip-button'),
  );
  expect(tags.map(tag => tag.textContent?.trim())).toEqual(
    SUPPORTED_LOCALES.map(locale => locale.toUpperCase()),
  );
  expect(tags.map(tag => tag.title)).toEqual(
    SUPPORTED_LOCALES.map(locale => LANGUAGE_NAMES[locale]),
  );
  expect(root.querySelectorAll('tbody bx-chip[data-size="sm"]')).toHaveLength(7);
  const tag = tags[0];
  if (!tag) throw new Error('Missing language filter');
  tag.click();
  await settle(harness.fixture);
  expect(params()['language']).toBe(SUPPORTED_LOCALES[0]);
});

it('removes the language filter when clicking its active language', async () => {
  const { root, harness, params } = await render('/content?language=' + SUPPORTED_LOCALES[0]);
  find<HTMLButtonElement>(root, '.languages .chip-button').click();
  await settle(harness.fixture);
  expect(params()['language']).toBeUndefined();
});

it('links the content preview to the complete public path without adding a language prefix', async () => {
  const first = items[0];
  if (first === undefined) throw new Error('Missing content fixture');
  const { root } = await render('/content', [
    {
      ...first,
      placements: [{ root: 'nav:main', urls: { de: '/de/hallo-welt' } }],
    },
  ]);
  const link = Array.from(root.querySelectorAll<HTMLAnchorElement>('.quick-link')).find(
    candidate => candidate.textContent?.trim() === 'Preview',
  );
  expect(link?.getAttribute('href')).toBe('/de/hallo-welt');
});

async function selectContent(
  root: ParentNode,
  harness: Awaited<ReturnType<typeof open>>['harness'],
  ...ids: string[]
): Promise<void> {
  for (const id of ids) {
    find<HTMLInputElement>(root, `tbody input[aria-label="${titles[Number(id)]}"]`).click();
    await settle(harness.fixture);
  }
}
async function confirmContent(
  root: ParentNode,
  harness: Awaited<ReturnType<typeof open>>['harness'],
  action: string,
): Promise<void> {
  find<HTMLButtonElement>(root, `.bulk [data-action="${action}"] button`).click();
  await settle(harness.fixture);
  find<HTMLButtonElement>(
    root,
    '.bulk-confirmation dialog[open] footer bx-button:last-child button',
  ).click();
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  await settle(harness.fixture);
}

it('moves only non-adjacent selected contents after one confirmation and names a conflict', async () => {
  const readable = signal(true);
  const { root, harness, trash, get, list } = await render(
    '/content',
    items,
    permission => permission !== 'blog.read' || readable(),
  );
  get.mockReturnValue(of({ version: 7, status: 'draft', trashed: false, blocks: [] }));
  trash
    .mockReturnValueOnce(of({ trashed: true } as AdminBlogPost))
    .mockReturnValueOnce(throwError(() => new ApiError(409)));
  await selectContent(root, harness, '0', '2');
  await settle(harness.fixture);
  expect(find<HTMLInputElement>(root, 'thead input').indeterminate).toBe(true);
  find<HTMLButtonElement>(root, '.bulk [data-action="move"] button').click();
  await settle(harness.fixture);
  expect(find(root, '.bulk-confirmation dialog[open]').textContent).toContain(
    'Apply "Move to trash" to 2 selected items?',
  );
  find<HTMLButtonElement>(root, '.bulk-confirmation footer button').click();
  await settle(harness.fixture);
  expect(trash).not.toHaveBeenCalled();
  await confirmContent(root, harness, 'move');
  expect(trash.mock.calls).toEqual([
    ['0', 7],
    ['2', 7],
  ]);
  expect(list).toHaveBeenCalledTimes(2);
  expect(find(root, 'bx-list-report').textContent).toContain('1 moved to the trash, 1 skipped.');
  expect(find(root, 'bx-list-report li').textContent).toContain(
    'Contact: Version or state conflict',
  );
  expect(find<HTMLInputElement>(root, 'thead input').checked).toBe(false);
  readable.set(false);
  await settle(harness.fixture);
  expect(root.querySelector('bx-list-report')).toBeNull();
  expect(root.textContent).not.toContain('Contact');
});

it('keeps a menu open that the person has opened while the selected contents were moved', async () => {
  const { root, harness, trash, get } = await render();
  get.mockReturnValue(of({ version: 7, status: 'draft', trashed: false, blocks: [] }));
  const answer = new Subject<AdminBlogPost>();
  trash.mockReturnValueOnce(answer);
  await selectContent(root, harness, '0');
  await confirmContent(root, harness, 'move');
  expect(trash).toHaveBeenCalledTimes(1);
  const menu = find<HTMLButtonElement>(root, 'bx-menu-button > button');
  tabTo(menu);
  menu.click();
  await settle(harness.fixture);
  const item = document.activeElement;
  answer.error(new ApiError(409));
  await settle(harness.fixture);
  expect(root.querySelector('bx-list-report')).not.toBeNull();
  expect(menu.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(item);
});

it('disables lifecycle Retry during a bulk run and reports both rows after a language change', async () => {
  const { root, harness, get, restore } = await render(
    '/content?status=trash',
    items.map(item => ({ ...item, trashed: true })),
  );
  get.mockReturnValue(of({ version: 7, status: 'draft', trashed: true, blocks: [] }));
  restore.mockReturnValueOnce(throwError(() => new ApiError(409)));
  find<HTMLButtonElement>(root, '.trash-restore button').click();
  await settle(harness.fixture);
  const pending = new Subject<AdminBlogPost>();
  restore.mockReturnValueOnce(pending).mockReturnValue(of({ trashed: false } as AdminBlogPost));
  await selectContent(root, harness, '0', '2');
  await confirmContent(root, harness, 'restore');
  const retry = [...root.querySelectorAll<HTMLButtonElement>('bx-alert button')].find(
    button => button.textContent?.trim() === 'Try again',
  );
  expect(retry?.disabled).toBe(true);
  retry?.click();
  expect(restore).toHaveBeenCalledTimes(2);
  await TestBed.inject(AdminLanguage).follow('de');
  await settle(harness.fixture);
  pending.next({ trashed: false } as AdminBlogPost);
  pending.complete();
  await settle(harness.fixture);
  expect(restore.mock.calls).toEqual([
    ['0', 7],
    ['0', 7],
    ['2', 7],
  ]);
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  await settle(harness.fixture);
  expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
    '2 als Entwürfe wiederhergestellt.',
  );
});

it('places only published posts from a selection without republishing drafts', async () => {
  const { root, harness, get, publish, showInBlog, list } = await render(
    '/content/posts?notPlaced=1',
    items.map(row => ({ ...row, kind: 'post' })),
  );
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'post', notPlaced: true }));
  get
    .mockReturnValueOnce(of({ kind: 'post', publicationState: 'published', blocks: [] }))
    .mockReturnValueOnce(of({ kind: 'post', publicationState: 'draft', blocks: [] }));
  await selectContent(root, harness, '0', '2');
  await settle(harness.fixture);
  await confirmContent(root, harness, 'place');
  expect(showInBlog.mock.calls).toEqual([['0']]);
  expect(publish).not.toHaveBeenCalled();
});

it('checks publication per row without releasing images or opening a row dialog', async () => {
  const { root, harness, get, publish, publicationCheck } = await render();
  get.mockReturnValue(of({ status: 'draft', version: 3, blocks: [] }));
  publicationCheck
    .mockReturnValueOnce(of({ references: [], truncated: false, limit: 200, releasableBy: [] }))
    .mockReturnValueOnce(
      of({
        references: [
          {
            id: 'image',
            version: 1,
            state: 'releasable',
            usedIn: [{ place: 'teaser' }],
            asset: null,
          },
        ],
        releasableBy: [],
        limit: 200,
        truncated: false,
      }),
    );
  publish.mockReturnValue(of({ status: 'published' }));
  await selectContent(root, harness, '0', '2');
  await settle(harness.fixture);
  await confirmContent(root, harness, 'publish');
  expect(publicationCheck.mock.calls).toEqual([
    ['0', undefined, { handleForbidden: true }],
    ['2', undefined, { handleForbidden: true }],
  ]);
  expect(publish.mock.calls).toEqual([['0', true]]);
  expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
  expect(find(root, 'bx-list-report li').textContent).toContain('Contact: Needs a decision');
});

it.each(['page', 'size', 'filter', 'search', 'trash', 'sort', 'account'])(
  'clears Content selection and consent when %s changes',
  async change => {
    const { root, harness, router, account, trash } = await render();
    await selectContent(root, harness, '0');
    await settle(harness.fixture);
    find<HTMLButtonElement>(root, '.bulk [data-action="move"] button').click();
    await settle(harness.fixture);
    if (change === 'account') account.set('two');
    else
      await router.navigateByUrl(
        '/content?' +
          ({
            page: 'page=2',
            size: 'size=50',
            filter: 'kind=post',
            search: 'q=Contact',
            trash: 'status=trash',
            sort: 'sort=title',
          }[change] ?? ''),
      );
    await settle(harness.fixture);
    expect(root.querySelector('.bulk-confirmation dialog[open]')).toBeNull();
    expect([...root.querySelectorAll<HTMLInputElement>('tbody input:checked')]).toHaveLength(0);
    expect(trash).not.toHaveBeenCalled();
  },
);

it('serialises Content writes and reports completed rows after navigation', async () => {
  const { root, harness, trash, get, router } = await render();
  get.mockReturnValue(of({ version: 3, status: 'draft', blocks: [] }));
  const response = new Subject<AdminBlogPost>();
  trash.mockReturnValue(response);
  await selectContent(root, harness, '0', '2');
  await settle(harness.fixture);
  find<HTMLButtonElement>(root, '.bulk [data-action="move"] button').click();
  await settle(harness.fixture);
  const confirm = find<HTMLElement>(root, '.bulk-confirmation footer bx-button:last-child');
  confirm.click();
  confirm.click();
  await settle(harness.fixture);
  expect(trash.mock.calls).toEqual([['0', 3]]);
  await router.navigateByUrl('/content?kind=post');
  response.next({ trashed: true } as AdminBlogPost);
  response.complete();
  await settle(harness.fixture);
  expect(trash).toHaveBeenCalledTimes(1);
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  await settle(harness.fixture);
  expect(root.querySelector('bx-list-report')?.textContent).toContain(
    '1 moved to the trash, 1 skipped.',
  );
});

it('offers only permitted state-specific Content actions', async () => {
  const { root, harness } = await render(
    '/content?status=trash',
    items.map(item => ({ ...item, trashed: true })),
    permission => permission !== 'blog.publish',
  );
  await selectContent(root, harness, '0');
  expect(
    [...root.querySelectorAll('.bulk .action')].map(button => button.getAttribute('data-action')),
  ).toEqual(['restore', 'purge']);
  expect(root.querySelector('.publication-action')).toBeNull();
});

it.each(['restore', 'purge', 'withdraw'] as const)(
  'uses the existing explicit %s endpoint with one consent',
  async action => {
    const inTrash = action !== 'withdraw';
    const { root, harness, get, restore, remove, publish } = await render(
      inTrash ? '/content?status=trash' : '/content',
      items.slice(0, 1).map(item => ({ ...item, trashed: inTrash })),
    );
    get.mockReturnValue(
      of({
        version: 9,
        status: 'published',
        publicationState: 'published',
        trashed: inTrash,
        blocks: [],
      }),
    );
    restore.mockReturnValue(of({ trashed: false } as AdminBlogPost));
    publish.mockReturnValue(of({ status: 'draft' }));
    await selectContent(root, harness, '0');
    await settle(harness.fixture);
    if (action === 'purge') {
      find<HTMLButtonElement>(root, '.bulk [data-action="purge"] button').click();
      await settle(harness.fixture);
      expect(find(root, '.bulk-confirmation').textContent).toContain(
        'the selected items (1), their blocks and language versions are deleted; Structure entries stay without content, and media stay.',
      );
    }
    await confirmContent(root, harness, action);
    if (action === 'purge') expect(remove.mock.calls).toEqual([['0']]);
    else if (action === 'restore') expect(restore.mock.calls).toEqual([['0', 9]]);
    else expect(publish.mock.calls).toEqual([['0', false]]);
  },
);

it('reports unready, already-published and denied contents without a false success', async () => {
  const { root, harness, get, publish } = await render();
  get
    .mockReturnValueOnce(of({ status: 'published', publicationState: 'published', blocks: [] }))
    .mockReturnValueOnce(of({ status: 'draft', blocks: [] }))
    .mockReturnValueOnce(throwError(() => new ApiError(403)));
  publish.mockReturnValue(throwError(() => new ApiError(422)));
  find<HTMLInputElement>(root, 'thead input').click();
  await settle(harness.fixture);
  expect(
    [...root.querySelectorAll<HTMLInputElement>('tbody input')].every(box => box.checked),
  ).toBe(true);
  await confirmContent(root, harness, 'publish');
  expect(publish.mock.calls).toEqual([['1', true]]);
  const result = find(root, 'bx-list-report');
  expect(result.textContent).toContain('0 published, 1 unchanged, 2 skipped.');
  expect([...result.querySelectorAll('li')].map(row => row.textContent?.trim())).toEqual([
    'About us: Already in this state.',
    'Latest news: Not ready. Open the content to check what is missing.',
    'Contact: Missing permission.',
  ]);
});

it('clears selection from the shared bar and returns focus to its surviving page control', async () => {
  const { root, harness } = await render();
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  find<HTMLInputElement>(root, 'input[data-select-all]').click();
  await settle(harness.fixture);
  expect(find<HTMLInputElement>(root, 'thead input').checked).toBe(true);
  const clear = find<HTMLButtonElement>(root, 'bx-list-toolbar .clear button');
  clear.focus();
  clear.click();
  await settle(harness.fixture);
  expect(find<HTMLInputElement>(root, 'thead input').checked).toBe(false);
  expect(document.activeElement).toBe(find(root, 'input[data-select-all]'));
});

it.each(['account', 'permission'])(
  'rechecks %s after publication preflight before writing',
  async change => {
    const permitted = signal(true);
    const { root, harness, account, get, publicationCheck, publish } = await render(
      '/content',
      items.slice(2),
      permission => permission !== 'blog.publish' || permitted(),
    );
    get.mockReturnValue(of({ status: 'draft', version: 3, blocks: [] }));
    const check = new Subject<PublicationCheck>();
    publicationCheck.mockReturnValue(check);
    await selectContent(root, harness, '2');
    await settle(harness.fixture);
    await confirmContent(root, harness, 'publish');
    expect(publicationCheck).toHaveBeenCalledTimes(1);
    if (change === 'account') account.set('two');
    else permitted.set(false);
    check.next({ references: [], truncated: false, limit: 200, releasableBy: [] });
    check.complete();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await settle(harness.fixture);
    expect(publish).not.toHaveBeenCalled();
    expect(root.querySelector('bx-list-report')).toBeNull();
    if (change === 'permission') {
      await selectContent(root, harness, '2');
      await settle(harness.fixture);
      const offered = Array.from(root.querySelectorAll('.bulk .action'), action =>
        action.getAttribute('data-action'),
      );
      expect(offered).toEqual(['move']);
    }
  },
);

it.each(['account', 'session', 'read permission'])(
  'discards delayed bulk feedback after a change of %s with no read access',
  async change => {
    const readable = signal(true);
    const { root, harness, account, get, trash, list } = await render(
      '/content',
      items,
      permission => permission !== 'blog.read' || readable(),
    );
    get.mockReturnValue(of({ status: 'draft', version: 3, blocks: [] }));
    const pending = new Subject<AdminBlogPost>();
    trash.mockReturnValue(pending);
    await selectContent(root, harness, '0', '2');
    await confirmContent(root, harness, 'move');
    expect(trash).toHaveBeenCalledTimes(1);
    if (change === 'session') {
      account.set(null);
      await settle(harness.fixture);
    }
    readable.set(false);
    if (change !== 'read permission') account.set(change === 'account' ? 'two' : 'one');
    list.mockReturnValue(throwError(() => new ApiError(403)));
    await settle(harness.fixture);
    expect(root.textContent).not.toContain('About us');
    expect(root.textContent).not.toContain('Contact');
    pending.next({ trashed: true } as AdminBlogPost);
    pending.complete();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await settle(harness.fixture);
    expect(trash).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(root.textContent).not.toContain('About us');
    expect(root.textContent).not.toContain('Contact');
  },
);

it.each(['place', 'publish'] as const)('reports a closed default after bulk %s', async action => {
  const { root, harness, detail, get, publish, showInBlog } = await render(
    '/content/posts',
    items.map(row => ({ ...row, kind: 'post' })),
  );
  get.mockReturnValue(
    of({ kind: 'post', publicationState: action === 'place' ? 'published' : 'draft', blocks: [] }),
  );
  publish.mockReturnValue(of({ status: 'published' }));
  detail.mockReturnValue(
    of({
      placements: [],
      blogListings: [{ id: 'closed', published: false, selected: false, labels: null }],
    }),
  );
  await selectContent(root, harness, '0', '2');
  await settle(harness.fixture);
  await confirmContent(root, harness, action);
  expect(
    [...find(root, 'bx-list-report').querySelectorAll('li')].map(row => row.textContent?.trim()),
  ).toEqual([
    'About us: The post waits until the listing is published.',
    'Contact: The post waits until the listing is published.',
  ]);
  if (action === 'place') expect(showInBlog).toHaveBeenCalledWith('0', 'closed');
  else expect(publish).toHaveBeenCalledWith('0', true, undefined, 'closed');
});
