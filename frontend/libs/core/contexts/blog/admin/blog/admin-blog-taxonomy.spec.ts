import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  NavigationEnd,
  provideRouter,
  Router,
} from '@angular/router';
import { AdminNavigationApi, ApiError, CONTENT_MODEL_V4 } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminBlogTerm,
  type AdminBlogTermDetail,
  type AdminBlogTermPage,
  type BlogRootRemoval,
  BlogTaxonomyApi,
  type BlogTaxonomyKind,
  type BlogTaxonomyPageQuery,
  type BlogTermChange,
} from '@basic/contexts/blog/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { BehaviorSubject, type Observable, of, Subject, switchMap, take, throwError } from 'rxjs';

import { SETTLE_MS } from '../../../../features/admin-layout/list-rows/moved-rows';
import { polyfillDialog } from '../../../../testing/dialog';
import { clickBeside, find, frame, tabTo } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../testing/site-languages';

import { AdminBlogTaxonomy } from './admin-blog-taxonomy';

const parent: AdminBlogTermDetail = {
  id: '019abaaa-0000-7000-8000-000000000001',
  kind: 'category',
  parentId: null,
  sortOrder: 0,
  depth: 0,
  translations: [
    { locale: 'en', name: 'Studio', slug: 'studio' },
    { locale: 'fr', name: 'Atelier', slug: 'atelier' },
  ],
  postCount: 1,
  childCount: 0,
  usageRevision: 'a'.repeat(64),
  paths: { en: 'studio', fr: 'atelier' },
  missingAncestors: {},
};
let categories: readonly AdminBlogTerm[] = [];
let tags: readonly AdminBlogTerm[] = [];
let allowed: readonly string[] = [];
const accessTick = signal(0);
const navigationApi = {
  roots: jest.fn(() =>
    of({
      revision: 0,
      items: [
        {
          key: 'nav:main',
          purpose: 'navigation' as const,
          labels: { en: 'Main navigation' },
          sortOrder: 0,
          reserved: true,
        },
      ],
    }),
  ),
};
const toast = { show: jest.fn(), setClearance: jest.fn() };
const taxonomyRoot = {
  key: 'blog:categories',
  purpose: 'taxonomy' as const,
  labels: { en: 'Categories' },
  sortOrder: 0,
  reserved: true,
};
const catalog = { revision: 0, items: [taxonomyRoot] };
function pagedTerms(
  kind: BlogTaxonomyKind,
  query: BlogTaxonomyPageQuery,
): Observable<AdminBlogTermPage> {
  const all = (kind === 'categories' ? categories : tags).filter(
    term => (term.trashed === true) === (query.trash === true),
  );
  const fold = (value: string): string =>
    value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const needle = fold(query.q?.trim() ?? '');
  const items = all.filter(
    term =>
      (!query.unused || term.postCount === 0) &&
      term.translations.some(row => fold(row.name + ' ' + row.slug).includes(needle)),
  );
  const name = (term: AdminBlogTerm): string =>
    term.translations.find(row => row.locale === query.locale)?.name ??
    term.translations[0]?.name ??
    '';
  if (kind === 'tags')
    items.sort(
      (a, b) =>
        (query.sort === 'usage' ? b.postCount - a.postCount : 0) || name(a).localeCompare(name(b)),
    );
  return of({
    items: items.slice((query.page - 1) * query.size, query.page * query.size),
    total: items.length,
    page: query.page,
    pages: Math.max(1, Math.ceil(items.length / query.size)),
    pageSize: query.size,
    unusedCount: all.filter(term => term.postCount === 0).length,
  });
}

function makeApi() {
  return {
    page: jest.fn(pagedTerms),
    roots: jest.fn(() => of(catalog)),
    saveRoot: jest.fn(() => of(catalog)),
    reorderRoots: jest.fn(() => of(catalog)),
    rootRemoval: jest.fn(),
    removeRoot: jest.fn(() => of(catalog)),
    list: jest.fn(
      (kind: string, _root?: string, trash = false): ReturnType<BlogTaxonomyApi['list']> =>
        of({
          items: (kind === 'categories' ? categories : tags).filter(
            term => (term.trashed === true) === trash,
          ),
        }),
    ),
    get: jest.fn<ReturnType<BlogTaxonomyApi['get']>, Parameters<BlogTaxonomyApi['get']>>(() =>
      of(parent),
    ),
    save: jest.fn((_kind: string, id: string | null, change: BlogTermChange) => {
      const term = {
        ...parent,
        id: id ?? parent.id,
        translations: change.translations,
        parentId: change.parentId ?? null,
      };
      categories = [term];
      return of(term);
    }),
    remove: jest.fn(() => of(undefined)),
    trash: jest.fn(
      (
        kind: string,
        id: string,
        _confirmation?: unknown,
        _root?: string,
        _options?: unknown,
      ): Observable<unknown> => {
        const current =
          (kind === 'tags' ? tags : categories).find(term => term.id === id) ?? parent;
        if (kind === 'tags')
          tags = tags.map(term => (term.id === id ? { ...term, trashed: true } : term));
        else
          categories = categories.map(term => (term.id === id ? { ...term, trashed: true } : term));
        return of({ ...parent, ...current, trashed: true });
      },
    ),
    restore: jest.fn(
      (
        kind: string,
        id: string,
        _confirmation?: unknown,
        _root?: string,
        _options?: unknown,
      ): Observable<unknown> => {
        const current =
          (kind === 'tags' ? tags : categories).find(term => term.id === id) ?? parent;
        if (kind === 'tags')
          tags = tags.map(term => (term.id === id ? { ...term, trashed: false } : term));
        else
          categories = categories.map(term =>
            term.id === id ? { ...term, trashed: false } : term,
          );
        return of({ ...parent, ...current, trashed: false });
      },
    ),
    reorder: jest.fn(() => of({ items: categories })),
    merge: jest.fn(() => of(parent)),
  };
}
const api = makeApi();

async function open(
  kind: BlogTaxonomyKind = 'categories',
  query: Record<string, string> = {},
  contentV4 = false,
): Promise<{
  root: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<AdminBlogTaxonomy>>;
}> {
  const routeParams = new BehaviorSubject(convertToParamMap(query));
  TestBed.configureTestingModule({
    imports: [AdminBlogTaxonomy],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: routeParams,
          snapshot: { data: { taxonomyKind: kind }, queryParamMap: routeParams.value },
        },
      },
      { provide: BlogTaxonomyApi, useValue: api },
      { provide: AdminNavigationApi, useValue: navigationApi },
      { provide: CONTENT_MODEL_V4, useValue: contentV4 },
      { provide: ToastService, useValue: toast },
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ id: 'taxonomy-test' }),
          can: (action: string) => {
            accessTick();
            return allowed.includes(action);
          },
        },
      },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  const router = TestBed.inject(Router);
  const navigate = router.navigate.bind(router);
  router.events.subscribe(event => {
    if (event instanceof NavigationEnd)
      routeParams.next(convertToParamMap(router.parseUrl(router.url).queryParams));
  });
  jest.spyOn(router, 'navigate').mockImplementation(async (commands, extras) => {
    if (commands.length === 0) return navigate(commands, { ...extras, relativeTo: undefined });
    return true;
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(AdminBlogTaxonomy);
  await settle(fixture);
  return { root: fixture.nativeElement as HTMLElement, fixture };
}
function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    item => item.textContent?.trim() === name,
  );
  if (found === undefined) throw new Error(`Missing test action: ${name}`);
  return found;
}
function changeName(root: HTMLElement, value: string): void {
  const field = root.querySelector<HTMLInputElement>('.term-form bx-tab:not([hidden]) input');
  if (field === null) throw new Error('Missing name field');
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

beforeAll(() => polyfillDialog());
beforeEach(() => {
  localStorage.clear();
  Object.assign(api, makeApi());
  jest.clearAllMocks();
  categories = [parent];
  tags = [
    { ...parent, kind: 'tag' },
    {
      ...parent,
      id: '019abaaa-0000-7000-8000-000000000002',
      kind: 'tag',
      translations: [{ locale: 'en', name: 'News', slug: 'news' }],
    },
  ];
  allowed = ['blog.read', 'blog.write', 'blog.delete'];
});

describe('taxonomy operator actions', () => {
  it.each([
    ['categories', 'trash', 'Trash'],
    ['tags', 'trash', 'Trash'],
    ['tags', 'unused', 'Unused'],
  ] as const)('restores the %s %s tab from its address', async (kind, status, label) => {
    const { root, fixture } = await open(kind, { status });
    const selected = (): string | undefined =>
      root.querySelector('.collection [role=tab][aria-selected=true]')?.textContent;
    expect(selected()).toContain(label);
    const router = TestBed.inject(Router);
    const tabs = [...root.querySelectorAll<HTMLButtonElement>('.collection [role=tab]')];
    tabs[0]?.click();
    await settle(fixture);
    expect(selected()).toContain('All');
    expect(router.parseUrl(router.url).queryParams['status']).toBeUndefined();
    tabs.find(tab => tab.textContent.includes(label))?.click();
    await settle(fixture);
    expect(router.parseUrl(router.url).queryParams['status']).toBe(status);
  });

  it.each(['tags', 'categories'] as const)(
    'retains the %s tab and keyboard focus while its server window reloads',
    async kind => {
      const { root, fixture } = await open(kind);
      const pending = new Subject<AdminBlogTermPage>();
      api.page.mockReturnValueOnce(pending);
      const tabs = [...root.querySelectorAll<HTMLButtonElement>('.collection [role=tab]')];
      const first = tabs[0],
        target = tabs.at(-1);
      if (first === undefined || target === undefined) throw new Error('Missing view tabs');
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      fixture.detectChanges();
      await frame();
      fixture.detectChanges();
      expect(target.isConnected).toBe(true);
      expect(document.activeElement).toBe(target);
      expect(find(root, '.collection bx-list-rows').getAttribute('aria-busy')).toBe('true');
      pending.next({ items: [], total: 0, page: 1, pages: 1, pageSize: 20, unusedCount: 0 });
      pending.complete();
      await settle(fixture);
      expect(document.activeElement).toBe(target);
    },
  );

  it('warns about the missing default category when the default is moved to the trash, although the detail answer carries no flag', async () => {
    categories = [{ ...parent, postCount: 0, isDefault: true }];
    api.get.mockImplementation(() => {
      const { isDefault: _flag, ...detail } = categories[0] as typeof parent & {
        isDefault?: boolean;
      };
      return of({ ...detail, postCount: 0 });
    });
    const { root, fixture } = await open('categories');
    const row = root.querySelector<HTMLElement>(`[data-term-id="${parent.id}"]`);
    if (row === null) throw new Error('Missing default row');
    button(row, 'Move to trash').click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'New posts will have no default category',
    );
    api.trash.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'New posts will have no default category',
    );
  });
  it.each(['tags', 'categories'] as const)(
    'restores %s under the same identity and offers irreversible deletion only in Trash',
    async kind => {
      categories = categories.map(term => ({ ...term, postCount: 0 }));
      tags = tags.map(term => ({ ...term, postCount: 0 }));
      api.get.mockImplementation((collection: unknown, id: unknown) =>
        of({
          ...parent,
          ...(collection === 'tags' ? tags : categories).find(term => term.id === id),
        }),
      );
      api.remove.mockImplementation(() => {
        if (kind === 'tags') tags = tags.filter(term => term.id !== parent.id);
        else categories = categories.filter(term => term.id !== parent.id);
        return of(undefined);
      });
      const { root, fixture } = await open(kind);
      const row = (): HTMLElement => {
        const value = root.querySelector<HTMLElement>(`[data-term-id="${parent.id}"]`);
        if (value === null) throw new Error('Missing lifecycle row');
        return value;
      };
      const selectView = async (name: string): Promise<void> => {
        const tab = [...root.querySelectorAll<HTMLElement>('[role=tab]')].find(item =>
          item.textContent?.trim().startsWith(name),
        );
        if (tab === undefined) throw new Error('Missing lifecycle tab');
        tab.click();
        await settle(fixture);
      };
      expect(row().textContent).not.toContain('Delete permanently');
      button(row(), 'Move to trash').click();
      await settle(fixture);
      let dialog = root.querySelector('dialog[open]');
      if (dialog === null) throw new Error('Missing move consent');
      expect(dialog.textContent).not.toContain('cannot be undone');
      expect(document.activeElement).toBe(button(dialog, 'Cancel'));
      button(dialog, 'Move to trash').click();
      await settle(fixture);
      expect(root.querySelector(`[data-term-id="${parent.id}"]`)).toBeNull();
      await selectView('Trash');
      expect(row().textContent).not.toContain('Rename');
      button(row(), 'Restore').click();
      await settle(fixture);
      dialog = root.querySelector('dialog[open]');
      if (dialog === null) throw new Error('Missing restore consent');
      expect(dialog.textContent).toContain('Post publication stays unchanged');
      button(dialog, 'Restore').click();
      await settle(fixture);
      expect(api.restore).toHaveBeenCalledWith(
        kind,
        parent.id,
        expect.objectContaining({ usageRevision: parent.usageRevision }),
        undefined,
      );
      await selectView('All');
      expect(row().dataset['termId']).toBe(parent.id);
      button(row(), 'Move to trash').click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
      await settle(fixture);
      await selectView('Trash');
      button(row(), 'Delete permanently').click();
      await settle(fixture);
      dialog = root.querySelector('dialog[open]');
      if (dialog === null) throw new Error('Missing purge consent');
      expect(dialog.textContent).toContain('cannot be undone');
      button(dialog, 'Cancel').click();
      await settle(fixture);
      expect(api.remove).not.toHaveBeenCalled();
      button(row(), 'Delete permanently').click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, 'Delete permanently').click();
      await settle(fixture);
      expect(api.remove).toHaveBeenCalledTimes(1);
      expect(root.querySelector(`[data-term-id="${parent.id}"]`)).toBeNull();
      await frame();
      await settle(fixture);
      expect(document.activeElement?.getAttribute('role')).toBe('tab');
      expect(document.activeElement?.textContent).toContain('Trash');
    },
  );

  describe('when the list answers late after a change', () => {
    /** Moves the first term in sight to the trash and holds the answer of the list back until `answer()`. */
    async function moveWithSlowList(kind: BlogTaxonomyKind, page = 1, slowRequest = false) {
      const { root, fixture } = await open(kind);
      if (page > 1) {
        find<HTMLAnchorElement>(root, `bx-pagination a[aria-label="Page ${page}"]`).click();
        await settle(fixture);
      }
      button(root, 'Move to trash').click();
      await settle(fixture);
      const slow = new Subject<void>();
      const list = makeApi().list;
      api.list.mockImplementation((...args) =>
        slow.pipe(
          take(1),
          switchMap(() => list(...args)),
        ),
      );
      // The page is not stable before the list has answered, so `settle` would wait for ever.
      const render = async (): Promise<void> => {
        for (let step = 0; step < 5; step++) {
          fixture.detectChanges();
          await frame();
        }
      };
      const response = new Subject<unknown>();
      if (slowRequest) {
        const trash = api.trash.getMockImplementation();
        api.trash.mockImplementationOnce((...args) =>
          response.pipe(switchMap(() => trash?.(...args) ?? of(null))),
        );
      }
      button(find(root, 'dialog[open]'), 'Move to trash').click();
      await render();
      return {
        root,
        render,
        respond: async (): Promise<void> => {
          response.next(null);
          await render();
        },
        answer: async (): Promise<void> => {
          slow.next();
          await settle(fixture);
          await render();
        },
      };
    }

    it.each(['tags', 'categories'] as const)(
      'leaves a menu open that the person opened in the trash of the %s meanwhile',
      async kind => {
        const { root, render, answer } = await moveWithSlowList(kind);
        const trash = [...root.querySelectorAll<HTMLElement>('.collection [role=tab]')].at(-1);
        trash?.focus();
        trash?.click();
        await render();
        const trigger = find<HTMLButtonElement>(
          root,
          `[data-term-id="${parent.id}"] bx-menu-button > button`,
        );
        trigger.focus();
        trigger.click();
        await render();
        const item = document.activeElement;
        expect(item?.textContent?.trim()).toBe('Restore');
        await answer();
        expect(document.activeElement?.outerHTML).toBe(item?.outerHTML);
        expect(trigger.getAttribute('aria-expanded')).toBe('true');
      },
    );

    it('leaves a search alone that the person has begun meanwhile', async () => {
      const { root, render, answer } = await moveWithSlowList('tags');
      const search = find<HTMLInputElement>(root, 'input[type=search]');
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
      search.value = 'x';
      search.dispatchEvent(new Event('input'));
      await render();
      await answer();
      expect(search.value).toBe('x');
      expect(document.activeElement).toBe(search);
    });

    it.each([
      ['clicked beside the list', false],
      ['pressed a key in the open dialog', true],
    ])('goes to the next entry when the person has only %s', async (_, inDialog) => {
      const { root, respond, answer } = await moveWithSlowList('tags', 1, inDialog);
      if (inDialog)
        find(root, 'dialog[open]').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
        );
      else clickBeside(root);
      await respond();
      expect(root.querySelector('dialog[open]')).toBeNull();
      await answer();
      const next = root.querySelector(`[data-term-id="${tags[1]?.id ?? ''}"] .select-term`);
      expect(next).not.toBeNull();
      expect(document.activeElement).toBe(next);
    });

    it('goes to the target of a merge that the search has hidden, also after a click beside the list', async () => {
      const { root, fixture } = await open('tags');
      const search = find<HTMLInputElement>(root, 'input[type=search]');
      search.value = 'Studio';
      search.dispatchEvent(new Event('input'));
      await settle(fixture);
      button(root, 'Merge into another tag').click();
      await settle(fixture);
      const dialog = find(root, 'dialog[open]');
      const target = find<HTMLSelectElement>(dialog, 'select');
      target.value = tags[1]?.id ?? '';
      target.dispatchEvent(new Event('change'));
      await settle(fixture);
      const slow = new Subject<unknown>();
      api.merge.mockReturnValueOnce(of(parent));
      tags = tags.slice(1);
      const list = makeApi().list;
      api.list.mockImplementation((...args) =>
        slow.pipe(
          take(1),
          switchMap(() => list(...args)),
        ),
      );
      button(dialog, 'Merge tags').click();
      await frame();
      fixture.detectChanges();
      await frame();
      clickBeside(root);
      slow.next(null);
      await settle(fixture);
      await settle(fixture);
      expect(search.value).toBe('');
      expect(document.activeElement).toBe(
        root.querySelector(`[data-term-id="${tags[0]?.id ?? ''}"] .select-term`),
      );
    });

    describe('with several pages', () => {
      const id = (index: number): string => 'tag-' + String(index).padStart(3, '0');
      const row = (root: ParentNode, index: number): Element | null =>
        root.querySelector(`[data-term-id="${id(index)}"] .select-term`);
      function many(count: number): void {
        tags = Array.from({ length: count }, (_, index) => ({
          ...parent,
          id: id(index),
          kind: 'tag' as const,
          translations: [{ locale: 'en' as const, name: id(index), slug: id(index) }],
        }));
        api.get.mockImplementation((_kind?: unknown, wanted?: unknown) =>
          of({ ...parent, ...tags.find(term => term.id === wanted) }),
        );
      }

      it('goes to the entry before when the page has gone with its last entry, also after a click beside the list', async () => {
        many(51);
        const { root, answer } = await moveWithSlowList('tags', 2);
        clickBeside(root);
        await answer();
        expect(root.querySelectorAll('[data-term-id]')).toHaveLength(50);
        expect(document.activeElement).toBe(row(root, 49));
      });

      it('stays on the page that the person has turned to, also after a click beside the list', async () => {
        many(101);
        const { root, render, answer } = await moveWithSlowList('tags');
        find<HTMLAnchorElement>(root, 'bx-pagination a[aria-label="Page 2"]').click();
        await render();
        expect(row(root, 60)).not.toBeNull();
        clickBeside(root);
        await answer();
        expect(row(root, 60)).not.toBeNull();
        expect(row(root, 1)).toBeNull();
      });

      it.each([
        ['list loads', false],
        ['request runs', true],
      ])('stays in the view to which the browser has gone back while the %s', async (_, slow) => {
        many(101);
        const { root, render, respond, answer } = await moveWithSlowList('tags', 2, slow);
        // The Back button of the browser: no click and no key reaches the page.
        await TestBed.inject(Router).navigateByUrl('/?page=1&size=50');
        await render();
        expect(row(root, 1)).not.toBeNull();
        await respond();
        await answer();
        expect(row(root, 1)).not.toBeNull();
        expect(row(root, 60)).toBeNull();
      });
    });

    it('leaves the focus in the navigation when the person has closed the dialog early and gone there', async () => {
      const { root, render, respond, answer } = await moveWithSlowList('tags', 1, true);
      find(root, 'dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true }));
      await render();
      expect(root.querySelector('dialog[open]')).toBeNull();
      // The page locks its own controls while the request runs.
      const link = document.createElement('button');
      document.body.append(link);
      link.focus();
      link.click();
      await respond();
      await answer();
      expect(root.querySelector(`[data-term-id="${parent.id}"]`)).toBeNull();
      expect(document.activeElement).toBe(link);
      link.remove();
    });
  });

  it('explains a reserved name in Trash and retains the unsaved translation', async () => {
    api.save.mockReturnValueOnce(
      throwError(
        () => new ApiError(422, { violations: [{ field: 'translations.en', code: 'trash' }] }),
      ),
    );
    const { root, fixture } = await open('tags');
    button(root, 'Rename and translate').click();
    await settle(fixture);
    changeName(root, 'Reserved in Trash');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.querySelector('bx-alert')?.textContent).toContain(
      'Restore it there instead of creating a duplicate',
    );
    expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
      'Reserved in Trash',
    );
  });

  it.each(['categories', 'tags'] as const)(
    'links v4 %s to the corresponding Posts filter',
    async kind => {
      allowed = [...allowed, 'page.read'];
      categories = categories.map(term => ({ ...term, trashedPostCount: 1 }));
      tags = tags.map(term => ({ ...term, trashedPostCount: 1 }));
      const { root } = await open(kind, {}, true);
      expect(root.textContent).toContain('Posts in trash: 1');
      const link = root.querySelector(`[data-term-id="${parent.id}"] a`);
      expect(link?.getAttribute('href')).toBe(
        `/content/posts?${kind === 'tags' ? 'tag' : 'category'}=${parent.id}`,
      );
      expect(link?.textContent).toContain('Studio');
      expect(link?.textContent).toContain('Posts: 0');
      expect(link?.closest('button')).toBeNull();
    },
  );
  it('links tag usage in the list and deletion preview to Content with an accessible tag name', async () => {
    api.get.mockReturnValueOnce(of({ ...parent, kind: 'tag' }));
    const { root, fixture } = await open('tags');
    const check = (link: HTMLAnchorElement | null, visible: string): void => {
      expect(link?.firstElementChild?.textContent?.trim()).toBe(visible);
      expect(link?.textContent?.trim()).toBe(`${visible}, show the posts with the tag "Studio"`);
      expect(link?.querySelector('.visually-hidden')?.textContent).toBe(
        ', show the posts with the tag "Studio"',
      );
      expect(link?.getAttribute('href')).toBe(`/content?tag=${parent.id}`);
      expect(link?.getAttribute('aria-label')).toBeNull();
      expect(link?.closest('button')).toBeNull();
    };
    check(root.querySelector(`[data-term-id="${parent.id}"] a`), 'Posts: 1');
    button(root, 'Move to trash').click();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Assignments and translations are retained');
    expect(dialog?.textContent).not.toContain('cannot be undone');
    button(dialog ?? root, 'Cancel').click();
    await settle(fixture);
    expect(fixture.componentInstance.canLeave()).toBe(true);
    expect(api.trash).not.toHaveBeenCalled();
  });
  it('combines multilingual accent-folded search, unused and usage sort, and resets pagination', async () => {
    tags = Array.from({ length: 51 }, (_, index) => ({
      ...parent,
      id: `tag-${index}`,
      kind: 'tag',
      postCount: index === 0 ? 0 : index,
      translations: [
        { locale: 'en', name: `Tag ${String(index).padStart(2, '0')}`, slug: `tag-${index}` },
        { locale: 'fr', name: 'Café', slug: `cafe-${index}` },
      ],
    }));
    const { root, fixture } = await open('tags');
    const names = (): string[] =>
      Array.from(root.querySelectorAll('.term-row .term-name')).map(
        el => el.textContent?.trim() ?? '',
      );
    expect(names()).toHaveLength(50);
    expect(root.querySelector('[bar-status]')?.textContent).toContain('Tags: 51');
    const secondPage = root.querySelector<HTMLAnchorElement>(
      'bx-pagination a[aria-label="Page 2"]',
    );
    if (secondPage === null) throw new Error('Missing second page');
    secondPage.click();
    await settle(fixture);
    expect(names()).toEqual(['Tag 50']);
    const select = root.querySelector<HTMLSelectElement>('bx-action-bar select');
    if (select === null) throw new Error('Missing sort');
    select.value = 'usage';
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(names()[0]).toBe('Tag 50');
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (search === null) throw new Error('Missing search');
    search.value = 'CAFE';
    search.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(root, 'Unused (1)').click();
    await settle(fixture);
    expect(names()).toEqual(['Tag 00']);
    expect(root.querySelector('[bar-status]')?.textContent).toContain('Tags: 1 of 51');
    expect(root.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('50');
    expect(root.querySelector('bx-pagination [aria-current="page"]')?.textContent).toContain(
      'Page 1 of 1',
    );
    search.value = 'missing';
    search.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(root.querySelector('bx-empty-state')?.textContent).toContain('No tag matches "missing"');
    button(root, 'Clear search').click();
    await settle(fixture);
    expect(names()).toEqual(['Tag 00']);
  });

  it('opens the refused language and exposes a name error without losing a new tag or requiring a slug', async () => {
    api.save.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'name_taken', locale: 'de' })),
    );
    const { root, fixture } = await open('tags');
    button(root, 'New tag').click();
    await settle(fixture);
    changeName(root, 'New');
    await settle(fixture);
    button(root, 'Deutsch').click();
    await settle(fixture);
    changeName(root, 'Besetzt');
    await settle(fixture);
    button(root, 'English').click();
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith('tags', null, {
      translations: [
        { locale: 'en', name: 'New', slug: '' },
        { locale: 'de', name: 'Besetzt', slug: '' },
      ],
    });
    expect(root.querySelector('.term-form .translation')?.getAttribute('lang')).toBe('de');
    const input = root.querySelector<HTMLInputElement>('.term-form input');
    expect(input?.value).toBe('Besetzt');
    expect(input?.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('.term-form')?.textContent).toContain(
      'Another tag is already called "Besetzt"',
    );
  });

  it('describes tag deletion, focuses Cancel and then the next row or New tag after the reload', async () => {
    api.get.mockReturnValueOnce(of({ ...parent, kind: 'tag' }));
    const { root, fixture } = await open('tags');
    button(root, 'Move to trash').click();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing delete dialog');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.ownerDocument.activeElement).toBe(button(dialog, 'Cancel'));
    expect(dialog.querySelector('h2')?.textContent).toBe('Move "Studio" to trash?');
    expect(dialog.querySelector('.dialog-name')?.textContent).toBe('Studio');
    expect(dialog.querySelectorAll('.dialog-name')).toHaveLength(1);
    expect(dialog.textContent).toContain('Assignments and translations are retained');
    expect(dialog.textContent).not.toContain('cannot be undone');
    api.trash.mockImplementationOnce(() => {
      tags = tags.filter(term => term.id !== parent.id);
      return of(undefined);
    });
    button(dialog, 'Move to trash').click();
    await settle(fixture);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.querySelector('dialog[open]')).toBe(null);
    expect(
      root.ownerDocument.activeElement?.closest('[data-term-id]')?.getAttribute('data-term-id'),
    ).toBe(tags[0]?.id);
    api.get.mockReturnValueOnce(of({ ...parent, ...tags[0], postCount: 0 }));
    button(root, 'Move to trash').click();
    await settle(fixture);
    const lastDialog = root.querySelector('dialog[open]');
    if (lastDialog === null) throw new Error('Missing last deletion');
    expect(lastDialog.querySelector('select')).toBe(null);
    api.trash.mockImplementationOnce(() => {
      tags = [];
      return of(undefined);
    });
    button(lastDialog, 'Move to trash').click();
    await settle(fixture);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.ownerDocument.activeElement).toBe(button(root, 'New tag'));
    expect(root.querySelector('bx-empty-state')?.textContent).toContain('No tags yet');
  });

  it.each(['categories', 'tags'] as const)(
    'opens %s with a Back to Content link and no writes',
    async kind => {
      const { root } = await open(kind);
      expect(api.list).toHaveBeenCalledWith(
        ...(kind === 'categories' ? [kind, 'blog:categories'] : [kind]),
      );
      const back = root.querySelector<HTMLAnchorElement>('a.back');
      expect(back?.textContent?.trim()).toBe('Back to Content');
      expect(back?.getAttribute('href')).toBe('/content');
      if (kind === 'categories') {
        expect(api.roots).toHaveBeenCalledTimes(1);
        expect(root.querySelector<HTMLSelectElement>('.root-selector select')?.value).toBe(
          'blog:categories',
        );
      }
      expect(api.save).not.toHaveBeenCalled();
      expect(api.saveRoot).not.toHaveBeenCalled();
      expect(api.trash).not.toHaveBeenCalled();
    },
  );

  it.each([
    { status: 422, code: 'invalid_request', text: 'Enter a name' },
    { status: 409, code: 'name_conflict', text: 'Choose a different slug' },
  ])(
    'keeps the draft and explains a $code response in taxonomy terms',
    async ({ status, code, text }) => {
      api.save.mockReturnValueOnce(throwError(() => new ApiError(status, { code })));
      const { root, fixture } = await open();
      button(root, 'Rename / edit').click();
      await settle(fixture);
      changeName(root, 'Unsaved name');
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe('Unsaved name');
      expect(root.querySelector('bx-alert')?.textContent).toContain(text);
      expect(root.querySelector('bx-alert')?.textContent).not.toContain('Markdown');
    },
  );
  it.each([
    ['a category', 'Rename / edit', '.term-form', 'save'],
    ['a root', 'Rename root', '.root-form', 'saveRoot'],
  ] as const)(
    'says only what is wrong with the name of %s after a limited save',
    async (_, edit, form, method) => {
      api[method].mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
      const { root, fixture } = await open();
      button(root, edit).click();
      await settle(fixture);
      const submit = async (name: string): Promise<void> => {
        const fields = root.querySelectorAll<HTMLInputElement>(form + ' input');
        for (const input of method === 'save' ? [...fields].slice(0, 1) : fields) {
          input.value = name;
          input.dispatchEvent(new Event('input'));
        }
        await settle(fixture);
        button(root.querySelector(form) ?? root, 'Save').click();
        await settle(fixture);
      };
      await submit('New name');
      expect(root.querySelector('bx-rate-limit-notice')).not.toBeNull();
      await submit('');
      expect(api[method]).toHaveBeenCalledTimes(1);
      expect(root.querySelector('bx-rate-limit-notice')).toBeNull();
      expect(root.querySelector('bx-alert[tone=error]')).not.toBeNull();
    },
  );
  it('renames in the inspector while retaining other translations and announces success', async () => {
    const { root, fixture } = await open();
    button(root, 'Rename / edit').click();
    await settle(fixture);
    changeName(root, 'Workshop');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith('categories', parent.id, {
      parentId: null,
      translations: [{ locale: 'en', name: 'Workshop', slug: 'studio' }, parent.translations[1]],
    });
    expect(root.querySelector('.term-form')).toBe(null);
    expect(root.querySelector('.term-name')?.textContent).toContain('Workshop');
    expect(toast.show).toHaveBeenCalledWith('Taxonomy saved.', { kind: 'success', snackbar: true });
  });

  it('does not accept a slug proposal until the operator confirms every displayed change', async () => {
    const changes = [{ id: parent.id, locale: 'en' as const, slug: 'studio', newSlug: 'studio-2' }];
    api.save.mockReturnValueOnce(
      throwError(
        () => new ApiError(409, { code: 'name_conflict', taxonomy: { slugChanges: changes } }),
      ),
    );
    const { root, fixture } = await open();
    button(root, 'Rename / edit').click();
    await settle(fixture);
    changeName(root, 'Workshop');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing proposal');
    expect(dialog.textContent).toContain('studio-2');
    expect(dialog.textContent).toContain('English');
    expect(api.save).toHaveBeenCalledTimes(1);
    button(dialog, 'Confirm').click();
    await settle(fixture);
    expect(api.save).toHaveBeenLastCalledWith(
      'categories',
      parent.id,
      expect.objectContaining({ confirmSlugChanges: true }),
    );
  });

  it('refreshes stale usage and requires another explicit confirmation before retrying deletion', async () => {
    const current = { ...parent, postCount: 3, usageRevision: 'b'.repeat(64) };
    api.get.mockReturnValueOnce(of(parent)).mockReturnValueOnce(of(current));
    api.trash.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
    const { root, fixture } = await open();
    button(root, 'Move to trash').click();
    await settle(fixture);
    let dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing deletion preview');
    expect(dialog.textContent).toContain('Assignments and translations are retained');
    button(dialog, 'Move to trash').click();
    await settle(fixture);
    expect(api.trash).toHaveBeenCalledTimes(1);
    dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing updated deletion preview');
    expect(dialog.textContent).toContain('Assignments and translations are retained');
    expect(dialog.textContent).toContain('The usage changed.');
    button(dialog, 'Move to trash').click();
    await settle(fixture);
    expect(api.trash).toHaveBeenLastCalledWith(
      'categories',
      parent.id,
      expect.objectContaining({ confirm: true, usageRevision: 'b'.repeat(64) }),
      undefined,
    );
    expect(api.trash).toHaveBeenCalledTimes(2);
  });

  it('keeps an unsaved draft when a taxonomy switch is cancelled', async () => {
    const { root, fixture } = await open();
    button(root, 'Rename / edit').click();
    await settle(fixture);
    changeName(root, 'Unfinished draft');
    await settle(fixture);
    const leaving = fixture.componentInstance.canLeave();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing unsaved-change confirmation');
    button(dialog, 'Keep editing').click();
    await expect(leaving).resolves.toBe(false);
    await settle(fixture);
    expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
      'Unfinished draft',
    );
    expect(api.save).not.toHaveBeenCalled();
  });

  it.each(['categories', 'tags'] as const)(
    'loads only the %s workspace on a direct route',
    async kind => {
      const { root } = await open(kind);
      expect(api.list).toHaveBeenCalledTimes(2);
      if (kind === 'categories') expect(api.list).toHaveBeenCalledWith(kind, 'blog:categories');
      else expect(api.list).toHaveBeenCalledWith(kind);
      expect(api.roots).toHaveBeenCalledTimes(kind === 'categories' ? 1 : 0);
      expect(button(root, kind === 'categories' ? 'New category' : 'New tag')).toBeInstanceOf(
        HTMLButtonElement,
      );
      expect(root.querySelector('.children')).toBe(null);
    },
  );

  it('preserves a selected draft until leaving is explicitly confirmed', async () => {
    const { root, fixture } = await open();
    button(root, 'Rename / edit').click();
    await settle(fixture);
    changeName(root, 'Unfinished');
    await settle(fixture);
    const leaving = fixture.componentInstance.canLeave();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing leave confirmation');
    button(dialog, 'Discard changes').click();
    await expect(leaving).resolves.toBe(true);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('exposes contextual actions by keyboard and returns focus to the selected row after closing', async () => {
    const { root, fixture } = await open();
    const trigger = root.querySelector<HTMLButtonElement>('.term-row bx-menu-button .trigger');
    if (trigger === null) throw new Error('Missing contextual action trigger');
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(root.ownerDocument.activeElement?.textContent?.trim()).toBe('Rename / edit');
    button(root, 'Rename / edit').click();
    await settle(fixture);
    button(root, 'Back to list').click();
    await settle(fixture);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.ownerDocument.activeElement).toBe(root.querySelector('.select-term'));
  });

  describe('when somebody else has removed a category inside another one', () => {
    const child = (name: string): AdminBlogTermDetail => ({
      ...parent,
      id: name,
      parentId: parent.id,
      depth: 1,
      translations: [{ locale: 'en', name, slug: name }],
    });
    async function remove(...gone: string[]) {
      categories = [parent, child('ada'), child('bea'), child('cem')];
      const { root, fixture } = await open();
      document.body.append(root);
      // every category is 40 px high and stands below the one before it
      jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const place = [...root.querySelectorAll('li.term')].indexOf(this);
        return new DOMRect(0, Math.max(0, place) * 40, 100, 40);
      });
      const select = (id: string): HTMLElement => find(root, `[data-term-id="${id}"] .select-term`);
      return {
        root,
        fixture,
        select,
        answer: async (): Promise<void> => {
          categories = categories.filter(term => !gone.includes(term.id));
          const page = fixture.componentInstance as unknown as { loaded: { reload(): void } };
          page.loaded.reload();
          await settle(fixture);
        },
      };
    }
    afterEach(() => jest.restoreAllMocks());

    it('does nothing on a click that hits the next category in its place', async () => {
      const { root, fixture, select, answer } = await remove('ada');
      await answer();
      const click = async (after: number): Promise<void> => {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
        Object.defineProperty(event, 'timeStamp', { value: performance.now() + after });
        select('bea').dispatchEvent(event);
        await settle(fixture);
      };
      await click(-50);
      expect(root.querySelector('.inspector')).toBeNull();
      await click(SETTLE_MS);
      expect(root.querySelector('.inspector')).not.toBeNull();
    });

    it.each([
      ['next category', ['bea'], 'bea', 'cem'],
      ['category before', ['cem'], 'cem', 'bea'],
      ['category around it', ['ada', 'bea', 'cem'], 'bea', parent.id],
    ])('goes on to the %s with the focus', async (_, gone, from, next) => {
      const { root, select, answer } = await remove(...gone);
      select(from).focus();
      await answer();
      const row = find(root, `[data-term-id="${next}"]`);
      expect(row.contains(document.activeElement)).toBe(true);
    });
  });

  it('keeps sibling ordering in the category action menu', async () => {
    const sibling = { ...parent, id: '019abaaa-0000-7000-8000-000000000003', sortOrder: 1 };
    categories = [parent, sibling];
    const { root, fixture } = await open();
    button(root, 'Move down').click();
    await settle(fixture);
    expect(api.reorder).toHaveBeenCalledWith(null, [sibling.id, parent.id]);
  });

  it('merges tags only after the operator chooses a target and confirms current usage', async () => {
    const { root, fixture } = await open('tags');
    button(root, 'Merge into another tag').click();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing merge preview');
    expect(button(dialog, 'Merge tags').disabled).toBe(true);
    expect(dialog.querySelector('h2')?.textContent).toBe('Merge tag');
    expect(dialog.querySelector('.dialog-name')?.textContent).toBe('Studio');
    expect(dialog.querySelectorAll('.dialog-name')).toHaveLength(1);
    expect(dialog.textContent).toContain('Posts with this tag: 1');
    expect(dialog.textContent).toContain('The old address redirects to the chosen tag.');
    expect(dialog.textContent).toContain('Missing translations are retained.');
    expect(dialog.textContent).toContain('The source identity ends.');
    expect(dialog.textContent).toContain('cannot be undone');
    const select = dialog.querySelector('select');
    if (select === null) throw new Error('Missing target selector');
    expect(select.selectedOptions[0]?.textContent?.trim()).toBe('Choose a tag');
    expect(dialog.textContent).toContain('Choose a tag to enable Merge tags.');
    expect(select.textContent).toContain('News (Posts: 1)');
    select.value = tags[1]?.id ?? '';
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(button(dialog, 'Merge tags').disabled).toBe(false);
    const targetId = tags[1]?.id;
    api.merge.mockImplementationOnce(() => {
      tags = tags.filter(term => term.id !== parent.id);
      return of(parent);
    });
    button(dialog, 'Merge tags').click();
    await settle(fixture);
    expect(api.merge).toHaveBeenCalledWith(parent.id, targetId, parent.usageRevision);
    expect(api.trash).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.querySelector('dialog[open]')).toBe(null);
    expect(
      root.ownerDocument.activeElement?.closest('[data-term-id]')?.getAttribute('data-term-id'),
    ).toBe(targetId);
    expect(toast.show).toHaveBeenLastCalledWith('"Studio" merged into "News".', {
      kind: 'success',
      snackbar: true,
    });
  });

  it('reloads an edited conflict only after the operator discards the draft', async () => {
    api.save.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'name_conflict' })));
    api.get.mockReturnValueOnce(
      of({
        ...parent,
        translations: [{ locale: 'en', name: 'Current server name', slug: 'studio' }],
      }),
    );
    const { root, fixture } = await open();
    button(root, 'Rename / edit').click();
    await settle(fixture);
    changeName(root, 'My draft');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    button(root, 'Reload current item').click();
    await settle(fixture);
    expect(api.get).not.toHaveBeenCalled();
    const dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing discard confirmation');
    button(dialog, 'Discard changes').click();
    await settle(fixture);
    expect(api.get).toHaveBeenCalledWith('categories', parent.id);
    expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
      'Current server name',
    );
  });

  it('explains a blocked departure while a destructive confirmation is open', async () => {
    const { root, fixture } = await open();
    button(root, 'Move to trash').click();
    await settle(fixture);
    expect(fixture.componentInstance.canLeave()).toBe(false);
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringContaining('Finish or cancel'), {
      kind: 'info',
    });
    expect(api.trash).not.toHaveBeenCalled();
  });

  it('offers no write or delete actions to a reader', async () => {
    allowed = ['blog.read'];
    const { root } = await open();
    const buttons = Array.from(root.querySelectorAll('button')).map(item =>
      item.textContent?.trim(),
    );
    expect(buttons).not.toContain('Rename / edit');
    expect(buttons).not.toContain('Move to trash');
    expect(buttons).not.toContain('New category');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('loads no private taxonomy data without blog.read', async () => {
    allowed = [];
    const { root } = await open();
    expect(api.list).not.toHaveBeenCalled();
    expect(api.roots).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain('Studio');
  });
});

describe('category root workflows', () => {
  it.each([
    [3, 2, '3 categories, including 2 in Trash'],
    [1, 1, '1 category, including 1 in Trash'],
  ] as const)(
    'refuses an occupied root with %s categories and %s in Trash',
    async (count, trashCount, expected) => {
      const key = 'blog:taxonomy:occupied';
      api.roots.mockReturnValue(
        of({
          ...catalog,
          items: [
            ...catalog.items,
            {
              ...taxonomyRoot,
              key,
              purpose: 'taxonomy' as const,
              labels: { en: 'Occupied' },
              sortOrder: 1,
              reserved: false,
            },
          ],
        }),
      );
      const preview: BlogRootRemoval = {
        key,
        mode: 'delete',
        revision: 0,
        treeRevision: 1,
        usageRevision: parent.usageRevision,
        categoryCount: count,
        trashCount,
        postCount: 1,
        membershipCount: 1,
        preservedIds: [],
        removedIds: [parent.id],
        navigationReferenceCount: 0,
      };
      api.rootRemoval.mockReturnValue(of(preview));
      const { root, fixture } = await open();
      const select = root.querySelector<HTMLSelectElement>('.root-selector select');
      if (select === null) throw new Error('Missing root selector');
      select.value = key;
      select.dispatchEvent(new Event('change'));
      await settle(fixture);
      button(root, 'Delete root').click();
      await settle(fixture);
      const dialog = root.querySelector('dialog[open]');
      if (dialog === null) throw new Error('Missing root consent');
      expect(dialog.textContent).toContain(expected);
      expect(dialog.querySelector('select')).toBeNull();
      dialog.querySelector<HTMLInputElement>('input[type=checkbox]')?.click();
      await settle(fixture);
      expect(button(dialog, 'Confirm').disabled).toBe(true);
      await (fixture.componentInstance as unknown as { removeRoot(): Promise<void> }).removeRoot();
      expect(api.removeRoot).not.toHaveBeenCalled();
    },
  );

  it.each([
    [0, true, '0 categories moved to Trash. The default category and its ancestor path were kept.'],
    [1, true, '1 category moved to Trash. The default category and its ancestor path were kept.'],
    [3, false, '3 categories moved to Trash.'],
  ] as const)(
    'reports the confirmed clear count %s and retained default %s',
    async (count, preserve, expected) => {
      api.rootRemoval.mockReturnValue(
        of({
          key: 'blog:categories',
          mode: 'clear',
          revision: 0,
          treeRevision: 1,
          usageRevision: parent.usageRevision,
          categoryCount: count + (preserve ? 1 : 0),
          postCount: 0,
          membershipCount: 0,
          preservedIds: preserve ? [parent.id] : [],
          removedIds: Array.from({ length: count }, (_, i) => 'removed-' + i),
          navigationReferenceCount: 0,
        }),
      );
      const { root, fixture } = await open();
      button(root, 'Clear root').click();
      await settle(fixture);
      const dialog = root.querySelector('dialog[open]');
      if (dialog === null) throw new Error('Missing clear confirmation');
      dialog.querySelector<HTMLInputElement>('input[type=checkbox]')?.click();
      await settle(fixture);
      button(dialog, 'Confirm').click();
      await settle(fixture);
      expect(api.removeRoot).toHaveBeenCalledTimes(1);
      expect(root.querySelector('.notice')?.textContent?.trim()).toBe(expected);
    },
  );

  it('creates a real catalog entry and selects its stable key without changing category URLs', async () => {
    const added = {
      key: 'blog:taxonomy:second',
      purpose: 'taxonomy' as const,
      labels: { en: 'Stories' },
      sortOrder: 1,
      reserved: false,
    };
    api.saveRoot.mockReturnValueOnce(of({ revision: 1, items: [...catalog.items, added] }));
    const { root, fixture } = await open();
    button(root, 'New root').click();
    await settle(fixture);
    const input = root.querySelector<HTMLInputElement>('.root-form input');
    if (input === null) throw new Error('Missing root label');
    input.value = 'Stories';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    const form = root.querySelector('.root-form');
    if (form === null) throw new Error('Missing root editor');
    button(form, 'Save').click();
    await settle(fixture);
    expect(api.saveRoot).toHaveBeenCalledWith(null, 0, { en: 'Stories' });
    expect(api.list).toHaveBeenCalledWith('categories', added.key);
    expect(api.list).toHaveBeenLastCalledWith('categories', added.key, true);
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { root: added.key } }),
    );
    expect(api.save).not.toHaveBeenCalled();
  });

  it('preserves labels after a catalog conflict and requires an explicit reload before retry', async () => {
    api.saveRoot.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
    const { root, fixture } = await open();
    button(root, 'Rename root').click();
    await settle(fixture);
    const input = root.querySelector<HTMLInputElement>('.root-form input');
    if (input === null) throw new Error('Missing root label');
    input.value = 'Retained label';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    const form = root.querySelector('.root-form');
    if (form === null) throw new Error('Missing root editor');
    button(form, 'Save').click();
    await settle(fixture);
    expect(input.value).toBe('Retained label');
    expect(button(form, 'Save').disabled).toBe(true);
    button(form, 'Reload catalog').click();
    await settle(fixture);
    expect(input.value).toBe('Retained label');
    expect(button(form, 'Save').disabled).toBe(false);
  });

  it('clears acknowledgement after changed root usage and retains all effects for a fresh confirmation', async () => {
    const preview: BlogRootRemoval = {
      key: 'blog:categories',
      mode: 'clear',
      revision: 0,
      treeRevision: 1,
      usageRevision: 'a'.repeat(64),
      categoryCount: 0,
      postCount: 0,
      membershipCount: 0,
      preservedIds: [parent.id],
      removedIds: [],
      navigationReferenceCount: 0,
    };
    api.rootRemoval.mockReturnValueOnce(of(preview)).mockReturnValueOnce(
      of({
        ...preview,
        treeRevision: 2,
        usageRevision: 'b'.repeat(64),
        categoryCount: 2,
        removedIds: ['new-child'],
      }),
    );
    api.removeRoot.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
    const { root, fixture } = await open();
    button(root, 'Clear root').click();
    await settle(fixture);
    let dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing root removal preview');
    expect(dialog.textContent).toContain('Direct menu placements affected: 0');
    expect(button(dialog, 'Confirm').disabled).toBe(true);
    const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (checkbox === null) throw new Error('Missing informed acknowledgement');
    checkbox.click();
    await settle(fixture);
    button(dialog, 'Confirm').click();
    await settle(fixture);
    dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing updated root removal preview');
    expect(dialog.textContent).toContain('Categories to move to the trash: 1');
    expect(button(dialog, 'Confirm').disabled).toBe(true);
    expect(api.removeRoot).toHaveBeenCalledTimes(1);
    expect(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  });
});

it('restores the visible root selection when a category draft blocks the switch', async () => {
  api.roots.mockReturnValueOnce(
    of({
      revision: 0,
      items: [
        ...catalog.items,
        {
          ...taxonomyRoot,
          key: 'blog:taxonomy:second',
          labels: { en: 'Second' },
          sortOrder: 1,
          reserved: false,
        },
      ],
    }),
  );
  const { root, fixture } = await open();
  root.querySelector<HTMLButtonElement>('.select-term')?.click();
  await settle(fixture);
  changeName(root, 'Retained draft');
  await settle(fixture);
  const select = root.querySelector<HTMLSelectElement>('.root-selector select');
  if (select === null) throw new Error('Missing root selector');
  select.value = 'blog:taxonomy:second';
  select.dispatchEvent(new Event('change'));
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (dialog === null) throw new Error('Missing leave confirmation');
  button(dialog, 'Keep editing').click();
  await settle(fixture);
  expect(select.value).toBe('blog:categories');
  expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe('Retained draft');
  expect(api.list).not.toHaveBeenCalledWith('categories', 'blog:taxonomy:second');
});

it('does not request or render Navigation roots for Editorial but Admin opens the selected root through the leave guard', async () => {
  const { root, fixture } = await open();
  expect(navigationApi.roots).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain('Navigation roots');
  fixture.destroy();
  TestBed.resetTestingModule();
  allowed = [...allowed, 'navigation.write'];
  const admin = await open();
  expect(navigationApi.roots).toHaveBeenCalledTimes(1);
  admin.root.querySelector<HTMLButtonElement>('.select-term')?.click();
  await settle(admin.fixture);
  changeName(admin.root, 'Unfinished category');
  await settle(admin.fixture);
  admin.root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(admin.fixture);
  button(admin.root, 'Open navigation').click();
  await settle(admin.fixture);
  const dialog = admin.root.querySelector('dialog[open]');
  if (dialog === null) throw new Error('Missing category leave confirmation');
  button(dialog, 'Keep editing').click();
  await settle(admin.fixture);
  expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  expect(admin.root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
    'Unfinished category',
  );
});

it.each([
  [false, 'navigation.write'],
  [true, 'structure.read'],
] as const)('loads category navigation options for model v4=%s with %s', async (v4, action) => {
  allowed = [...allowed, action];
  const { root } = await open('categories', {}, v4);
  expect(navigationApi.roots).toHaveBeenCalledTimes(1);
  expect(root.querySelector('bx-accordion-item')?.textContent).toContain('Main navigation');
});

it.each([
  [false, ['structure.read', 'structure.write']],
  [true, ['navigation.write']],
] as const)(
  'does not load category roots with only the other model actions (v4=%s)',
  async (v4, actions) => {
    allowed = [...allowed, ...actions];
    const { root } = await open('categories', {}, v4);
    expect(navigationApi.roots).not.toHaveBeenCalled();
    expect(root.querySelector('bx-accordion-item')).toBeNull();
  },
);

it('lets a v4 structure reader see roots without an editing action', async () => {
  allowed = [...allowed, 'structure.read'];
  const { root, fixture } = await open('categories', {}, true);
  expect(navigationApi.roots).toHaveBeenCalledTimes(1);
  expect(root.querySelector('bx-accordion-item')?.textContent).toContain('Main navigation');
  expect(root.querySelector('bx-accordion-item bx-button')).toBeNull();
  await (
    fixture.componentInstance as unknown as { openNavigation: () => Promise<void> }
  ).openNavigation();
  expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
});

it('opens the selected v4 structure root after the category leave guard accepts', async () => {
  allowed = [...allowed, 'structure.read', 'structure.write'];
  navigationApi.roots.mockReturnValueOnce(
    of({
      revision: 1,
      items: [
        {
          key: 'nav:footer',
          purpose: 'navigation' as const,
          labels: { en: 'Footer' },
          sortOrder: 1,
          reserved: true,
        },
      ],
    }),
  );
  const { root, fixture } = await open('categories', {}, true);
  root.querySelector<HTMLButtonElement>('.select-term')?.click();
  await settle(fixture);
  changeName(root, 'Unfinished category');
  await settle(fixture);
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  const select = root.querySelector<HTMLSelectElement>('bx-accordion-item select');
  if (select === null) throw new Error('Missing navigation root selection');
  select.value = 'nav:footer';
  select.dispatchEvent(new Event('change'));
  await settle(fixture);
  button(root, 'Open navigation').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (dialog === null) throw new Error('Missing category leave confirmation');
  button(dialog, 'Discard changes').click();
  await settle(fixture);
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/content/structure'], {
    queryParams: { root: 'nav:footer' },
    queryParamsHandling: 'merge',
    info: expect.any(Object) as object,
  });
});

it('recovers failed v4 navigation options through Retry without losing the category draft', async () => {
  allowed = [...allowed, 'structure.read', 'structure.write'];
  navigationApi.roots.mockReturnValueOnce(throwError(() => new ApiError(503)));
  const { root, fixture } = await open('categories', {}, true);
  root.querySelector<HTMLButtonElement>('.select-term')?.click();
  await settle(fixture);
  changeName(root, 'Retained category draft');
  await settle(fixture);
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  const accordion = root.querySelector('bx-accordion-item');
  if (accordion === null) throw new Error('Missing navigation options');
  expect(accordion.querySelector('[role=alert]')?.textContent).toContain('Could not load roots');
  expect(navigationApi.roots).toHaveBeenCalledTimes(1);
  button(accordion, 'Try again').click();
  await settle(fixture);
  expect(navigationApi.roots).toHaveBeenCalledTimes(2);
  expect(accordion.querySelector('[role=alert]')).toBeNull();
  expect(accordion.querySelector('select')?.textContent).toContain('Main navigation');
  expect(root.querySelector<HTMLInputElement>('.term-form input')?.value).toBe(
    'Retained category draft',
  );
  expect(api.save).not.toHaveBeenCalled();
});

describe('page-only taxonomy bulk deletion', () => {
  it('restores used terms in bulk but requires the individual membership decision before permanent deletion', async () => {
    const usedId = '019abaaa-0000-7000-8000-000000000002';
    tags = [
      { ...parent, kind: 'tag', trashed: true, postCount: 0 },
      {
        ...parent,
        id: usedId,
        kind: 'tag',
        trashed: true,
        postCount: 2,
        translations: [{ locale: 'en', name: 'Used tag', slug: 'used-tag' }],
      },
    ];
    api.get.mockImplementation((_kind: unknown, id: unknown) =>
      of({ ...parent, ...tags.find(term => term.id === id) }),
    );
    api.remove.mockImplementation((_kind?: unknown, id?: unknown) => {
      tags = tags.filter(term => term.id !== id);
      return of(undefined);
    });
    const { root, fixture } = await open('tags');
    const chooseView = async (name: string): Promise<void> => {
      const tab = [...root.querySelectorAll<HTMLElement>('[role=tab]')].find(item =>
        item.textContent?.trim().startsWith(name),
      );
      if (tab === undefined) throw new Error('Missing term view');
      tab.click();
      await settle(fixture);
    };
    const apply = async (action: string): Promise<void> => {
      const check = root.querySelector<HTMLInputElement>('bx-list-select-all input');
      if (check === null) throw new Error('Missing page selection');
      check.click();
      await settle(fixture);
      button(root, action).click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, action).click();
      await settle(fixture);
      await frame();
      await settle(fixture);
    };
    await chooseView('Trash');
    await apply('Restore');
    expect(api.restore).toHaveBeenCalledTimes(2);
    expect(toast.show).toHaveBeenLastCalledWith(
      '2 restored.',
      expect.objectContaining({ kind: 'success' }),
    );
    await chooseView('All');
    await apply('Move to trash');
    expect(api.trash).toHaveBeenCalledTimes(2);
    await chooseView('Trash');
    await apply('Delete permanently');
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(api.remove).toHaveBeenCalledWith(
      'tags',
      parent.id,
      { confirm: true, usageRevision: parent.usageRevision },
      undefined,
      { handleForbidden: true },
    );
    expect(root.querySelector('bx-list-report')?.textContent).toContain('1 permanently deleted');
    expect(root.querySelector('bx-list-report')?.textContent).toContain('1 skipped');
    expect(root.querySelector('bx-list-report')?.textContent).toContain('Used tag');
    expect(tags.map(term => [term.id, term.trashed])).toEqual([[usedId, true]]);
  });

  const rows = (): AdminBlogTermDetail[] =>
    ['Alpha', 'Sentinel', 'Zulu'].map((name, index) => ({
      ...parent,
      id: 'bulk-' + index,
      kind: 'tag',
      postCount: 0,
      translations: [{ locale: 'en', name, slug: name.toLowerCase() }],
    }));
  const tick = async (
    root: HTMLElement,
    fixture: ReturnType<typeof TestBed.createComponent<AdminBlogTaxonomy>>,
    id: string,
  ): Promise<void> => {
    const box = root.querySelector<HTMLInputElement>(
      '[data-term-id="' + id + '"] .row-selection input',
    );
    if (!box) throw new Error('Missing row checkbox');
    box.click();
    await settle(fixture);
  };
  it('recovers page one after deleting the only tag on page two and retains the result and focus', async () => {
    const terms = Array.from({ length: 51 }, (_, index) => ({
      ...parent,
      id: 'tag-' + index,
      kind: 'tag' as const,
      postCount: 0,
      translations: [
        {
          locale: 'en' as const,
          name: 'Tag ' + String(index).padStart(2, '0'),
          slug: 'tag-' + index,
        },
      ],
    }));
    tags = terms;
    api.get.mockImplementation((_kind?: unknown, id?: unknown) =>
      of(terms.find(term => term.id === id) ?? parent),
    );
    const fresh = new Subject<{ items: readonly AdminBlogTerm[] }>();
    api.list
      .mockReturnValueOnce(of({ items: terms }))
      .mockReturnValueOnce(of({ items: [] }))
      .mockReturnValueOnce(fresh);
    const { root, fixture } = await open('tags');
    const component = fixture.componentInstance as unknown as { page: () => number };
    root.querySelector<HTMLAnchorElement>('bx-pagination a[aria-label="Page 2"]')?.click();
    await settle(fixture);
    expect(component.page()).toBe(2);
    await tick(root, fixture, 'tag-50');
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    expect(component.page()).toBe(2);
    // The row stays in sight until the first page is there, and so does the focus above it.
    expect(document.activeElement).toBe(root.querySelector('bx-list-select-all input'));
    tags = terms.slice(0, 50); // The server's next flat window sees the same committed deletion.
    fresh.next({ items: tags });
    fresh.complete();
    await settle(fixture);
    await frame();
    await settle(fixture);
    expect(component.page()).toBe(1);
    expect(
      [...root.querySelectorAll<HTMLElement>('[data-term-id]')].map(row => row.dataset['termId']),
    ).toEqual(terms.slice(0, 50).map(term => term.id));
    expect(toast.show).toHaveBeenLastCalledWith(
      '1 moved to the trash.',
      expect.objectContaining({ kind: 'success' }),
    );
    expect(document.activeElement).toBe(root.querySelector('bx-list-select-all input'));
    expect(api.trash.mock.calls).toEqual([
      [
        'tags',
        'tag-50',
        { confirm: true, usageRevision: parent.usageRevision },
        undefined,
        { handleForbidden: true },
      ],
    ]);
  });
  it('confirms once, cancels without writes, then deletes only non-adjacent rows with their usage revisions', async () => {
    const terms = rows();
    tags = terms;
    api.get.mockImplementation((_kind?: unknown, id?: unknown) =>
      of(terms.find(term => term.id === id) ?? parent),
    );
    const { root, fixture } = await open('tags');
    await tick(root, fixture, 'bulk-0');
    await tick(root, fixture, 'bulk-2');
    const page = root.querySelector<HTMLInputElement>('bx-list-select-all input');
    expect(page?.indeterminate).toBe(true);
    expect(page?.labels?.[0]?.textContent).toContain('Select all on this page');
    button(root, 'Move to trash').click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'Apply "Move to trash" to 2 selected items?',
    );
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'Assignments and translations are retained',
    );
    button(root.querySelector('dialog[open]') ?? root, 'Cancel').click();
    await settle(fixture);
    expect(api.trash).not.toHaveBeenCalled();
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    await settle(fixture);
    await frame();
    await settle(fixture);
    expect(api.trash.mock.calls).toEqual([
      [
        'tags',
        'bulk-0',
        { confirm: true, usageRevision: parent.usageRevision },
        undefined,
        { handleForbidden: true },
      ],
      [
        'tags',
        'bulk-2',
        { confirm: true, usageRevision: parent.usageRevision },
        undefined,
        { handleForbidden: true },
      ],
    ]);
    expect(toast.show).toHaveBeenLastCalledWith(
      '2 moved to the trash.',
      expect.objectContaining({ kind: 'success' }),
    );
    expect(page?.checked).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('bx-list-select-all input'));
    const sentinel = root.querySelector<HTMLInputElement>(
      '[data-term-id="bulk-1"] .row-selection input',
    );
    sentinel?.focus();
    sentinel?.click();
    await settle(fixture);
    expect(document.activeElement).toBe(sentinel);
  });
  it('keeps the menu of a tag open that the person has opened while the selected ones were moved', async () => {
    const terms = rows();
    tags = terms;
    const answer = new Subject<AdminBlogTermDetail>();
    api.get.mockReturnValueOnce(answer);
    const { root, fixture } = await open('tags');
    await tick(root, fixture, 'bulk-0');
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    await settle(fixture);
    const menu = find<HTMLButtonElement>(root, '[data-term-id="bulk-1"] bx-menu-button > button');
    tabTo(menu);
    menu.click();
    await settle(fixture);
    answer.error(new ApiError(409, {}));
    await settle(fixture);
    await frame();
    await settle(fixture);
    expect(root.querySelector('bx-list-report')).not.toBeNull();
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(menu.parentElement?.contains(document.activeElement)).toBe(true);
  });
  it('keeps running across language and unchanged-permission refreshes without reloading', async () => {
    const terms = rows();
    const first = terms[0],
      sentinel = terms[1];
    if (!first || !sentinel) throw new Error('Missing taxonomy fixtures');
    tags = terms;
    const pending = new Subject<AdminBlogTermDetail>();
    api.get.mockReturnValueOnce(pending);
    const { root, fixture } = await open('tags');
    await tick(root, fixture, 'bulk-0');
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    const before = api.list.mock.calls.length;
    accessTick.update(value => value + 1);
    await TestBed.inject(AdminLanguage).follow('fr');
    await TestBed.inject(AdminLanguage).follow('en');
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(before);
    pending.next(first);
    pending.complete();
    await settle(fixture);
    expect(api.trash).toHaveBeenCalledTimes(1);
    await frame();
    await settle(fixture);
    expect(toast.show).toHaveBeenLastCalledWith(
      '1 moved to the trash.',
      expect.objectContaining({ kind: 'success' }),
    );
    // A later row operation must not let the old result steal focus from its dialog.
    api.get.mockReturnValueOnce(of(sentinel));
    const row = root.querySelector('[data-term-id="bulk-1"]');
    if (!row) throw new Error('Missing row');
    button(row, 'Move to trash').click();
    await settle(fixture);
    await frame();
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (!dialog) throw new Error('Missing row dialog');
    expect(document.activeElement).toBe(button(dialog, 'Cancel'));
  });
  it('names in-use and child decisions and revision conflicts without deleting a descendant or accepting broader consent', async () => {
    const terms = rows().map(term => ({ ...term, kind: 'category' as const }));
    categories = [
      ...terms,
      { ...(terms[0] as AdminBlogTermDetail), id: 'child', parentId: 'bulk-0' },
    ];
    api.get.mockImplementation((_kind?: unknown, id?: unknown) =>
      of({
        ...(terms.find(term => term.id === id) ?? parent),
        childCount: id === 'bulk-0' ? 1 : 0,
      }),
    );
    api.trash.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
    const { root, fixture } = await open();
    expect(root.querySelector('.row-selection')).toBeNull();
    button(root, 'List view').click();
    await settle(fixture);
    await tick(root, fixture, 'bulk-0');
    await tick(root, fixture, 'bulk-2');
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    await settle(fixture);
    expect(api.trash).toHaveBeenCalledTimes(1);
    expect(api.trash).toHaveBeenCalledWith(
      'categories',
      'bulk-2',
      { confirm: true, usageRevision: parent.usageRevision },
      undefined,
      { handleForbidden: true },
    );
    await frame();
    await settle(fixture);
    const outcome = root.querySelector('bx-list-report')?.textContent;
    expect(outcome).toContain('Nothing changed: ');
    expect(outcome).toContain('1 skipped');
    expect(outcome).toContain('1 failed');
    expect(outcome).toContain('Alpha');
    expect(outcome).toContain('Zulu');
    expect(outcome).toContain('Open this term');
    expect(outcome).toContain('Version or state conflict');
  });
  it.each(['tags', 'categories'] as const)(
    'retains assignments while moving used and unused %s with the existing revision contract',
    async kind => {
      const terms = rows().map((term, index) => ({
        ...term,
        kind: kind === 'tags' ? ('tag' as const) : ('category' as const),
        postCount: index === 0 ? 1 : 0,
        isDefault: index === 2,
      }));
      tags = terms;
      categories = terms;
      api.get.mockImplementation((_kind?: unknown, id?: unknown) => {
        const { isDefault: _hint, ...detail } = terms.find(term => term.id === id) ?? parent;
        return of(detail);
      });
      const { root, fixture } = await open(kind);
      const component = fixture.componentInstance as unknown as {
        view: { set(value: string): void };
        selectedRoot: { set(value: string): void };
      };
      if (kind === 'categories') {
        component.view.set('list');
        component.selectedRoot.set('custom-root');
        await settle(fixture);
      }
      await tick(root, fixture, 'bulk-0');
      await tick(root, fixture, 'bulk-2');
      button(root, 'Move to trash').click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
      await settle(fixture);
      await frame();
      await settle(fixture);
      expect(api.trash).toHaveBeenCalledTimes(2);
      expect(api.trash).toHaveBeenCalledWith(
        kind,
        'bulk-2',
        { confirm: true, usageRevision: parent.usageRevision },
        kind === 'categories' ? 'custom-root' : undefined,
        { handleForbidden: true },
      );
      expect(api.get).toHaveBeenCalledWith(
        kind,
        'bulk-0',
        kind === 'categories' ? 'custom-root' : undefined,
        { handleForbidden: true },
      );
      expect(toast.show).toHaveBeenLastCalledWith(
        '2 moved to the trash.',
        expect.objectContaining({ kind: 'success' }),
      );
    },
  );
  it('clears consent on tree/root/query/page changes and refuses a stale detail response after permission loss', async () => {
    categories = rows().map(term => ({ ...term, kind: 'category' }));
    const { root, fixture } = await open();
    button(root, 'List view').click();
    await settle(fixture);
    await tick(root, fixture, 'bulk-0');
    button(root, 'Move to trash').click();
    await settle(fixture);
    const component = fixture.componentInstance as unknown as {
      view: { set(value: string): void };
      selectedRoot: { set(value: string): void };
      query: { set(value: string): void };
      page: { set(value: number): void };
    };
    component.view.set('tree');
    await settle(fixture);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(root.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    component.view.set('list');
    await settle(fixture);
    for (const change of [
      () => component.selectedRoot.set('other-root'),
      () => component.query.set('A'),
      () => component.page.set(2),
    ]) {
      const box = root.querySelector<HTMLInputElement>('bx-list-select-all input');
      box?.click();
      await settle(fixture);
      change();
      await settle(fixture);
      expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
        '0 selected',
      );
    }
    component.query.set('');
    await settle(fixture);
    await tick(root, fixture, 'bulk-0');
    const pending = new Subject<AdminBlogTermDetail>();
    api.get.mockReturnValueOnce(pending);
    button(root, 'Move to trash').click();
    await settle(fixture);
    const submit = button(root.querySelector('dialog[open]') ?? root, 'Move to trash');
    submit.click();
    submit.click();
    fixture.detectChanges();
    allowed = ['blog.read'];
    accessTick.update(value => value + 1);
    pending.next({ ...parent, postCount: 0 });
    pending.complete();
    await settle(fixture);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.trash).not.toHaveBeenCalled();
    expect(root.querySelector('bx-list-report')).toBeNull();
  });
});

describe('shared taxonomy page sizes', () => {
  it.each(['tags', 'categories'] as const)(
    'keeps the %s Trash window separate and recovers the last page after restoring its selected rows',
    async kind => {
      const terms = Array.from({ length: 45 }, (_, index) => ({
        ...parent,
        id: 'trash-window-' + String(index).padStart(2, '0'),
        kind: kind === 'tags' ? ('tag' as const) : ('category' as const),
        parentId: null,
        sortOrder: index,
        trashed: true,
        postCount: 0,
        childCount: 0,
        translations: [
          {
            locale: 'en' as const,
            name: 'Trash ' + String(index).padStart(2, '0'),
            slug: 'trash-' + index,
          },
        ],
      }));
      if (kind === 'tags') tags = terms;
      else categories = terms;
      api.get.mockImplementation((_kind: unknown, id: unknown) =>
        of({ ...parent, ...terms.find(term => term.id === id) }),
      );
      const { root, fixture } = await open(kind, { size: '20' });
      const tab = [...root.querySelectorAll<HTMLElement>('[role=tab]')].find(item =>
        item.textContent?.trim().startsWith('Trash'),
      );
      if (!tab) throw new Error('Missing Trash view');
      tab.click();
      await settle(fixture);
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(20);
      expect(api.page).toHaveBeenLastCalledWith(
        kind,
        expect.objectContaining({ trash: true, page: 1, size: 20 }),
      );
      root.querySelector<HTMLAnchorElement>('bx-pagination a[aria-label="Page 3"]')?.click();
      await settle(fixture);
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(5);
      root.querySelector<HTMLInputElement>('bx-list-select-all input')?.click();
      await settle(fixture);
      const bar = root.querySelector<HTMLElement>('bx-list-toolbar .bulk');
      if (!bar) throw new Error('Missing bulk bar');
      button(bar, 'Restore').click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, 'Restore').click();
      await settle(fixture);
      await frame();
      await settle(fixture);
      expect(api.restore).toHaveBeenCalledTimes(5);
      expect(api.remove).not.toHaveBeenCalled();
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(20);
      expect(api.page).toHaveBeenLastCalledWith(
        kind,
        expect.objectContaining({ trash: true, page: 2, size: 20 }),
      );
      expect(toast.show).toHaveBeenLastCalledWith(
        '5 restored.',
        expect.objectContaining({ kind: 'success' }),
      );
      expect(document.activeElement).toBe(root.querySelector('bx-list-select-all input'));
      expect(
        (kind === 'tags' ? tags : categories).filter(term => term.trashed === true),
      ).toHaveLength(40);
      const all = [...root.querySelectorAll<HTMLElement>('[role=tab]')].find(item =>
        item.textContent?.trim().startsWith('All'),
      );
      if (!all) throw new Error('Missing normal view');
      all.click();
      await settle(fixture);
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(5);
      if (kind === 'categories') {
        expect(root.querySelector('bx-pagination')).toBeNull();
        expect(TestBed.inject(Router).url).toBe('/');
      }
    },
  );

  it.each(['tags', 'categories'] as const)(
    'uses server windows, clears selection and remembers the %s size while leaving trees unpaged',
    async kind => {
      const terms = Array.from({ length: 65 }, (_, index) => ({
        ...parent,
        id: 'size-' + index,
        kind: kind === 'tags' ? ('tag' as const) : ('category' as const),
        postCount: 0,
        translations: [
          {
            locale: 'en' as const,
            name: 'Size ' + String(index).padStart(2, '0'),
            slug: 'size-' + index,
          },
        ],
      }));
      if (kind === 'tags') tags = terms;
      else categories = terms;
      const { root, fixture } = await open(kind);
      if (kind === 'categories') {
        expect(root.querySelector('bx-pagination')).toBeNull();
        expect(api.page).not.toHaveBeenCalled();
        button(root, 'List view').click();
        await settle(fixture);
      }
      const before = kind === 'tags' ? 50 : 20;
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(before);
      root.querySelector<HTMLAnchorElement>('bx-pagination a[aria-label="Page 2"]')?.click();
      await settle(fixture);
      root.querySelector<HTMLInputElement>('[data-term-id] .row-selection input')?.click();
      await settle(fixture);
      const select = root.querySelector<HTMLSelectElement>('bx-pagination select');
      if (!select) throw new Error('Missing shared size choice');
      select.value = '25';
      select.dispatchEvent(new Event('change'));
      await settle(fixture);
      expect(root.querySelectorAll('[data-term-id]')).toHaveLength(25);
      expect(api.page).toHaveBeenLastCalledWith(
        kind,
        expect.objectContaining({ page: 1, size: 25 }),
      );
      expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
        '0 selected',
      );
      expect(localStorage.getItem(`bx_admin_list_page_size:${kind}:taxonomy-test`)).toBe('25');
      await TestBed.inject(Router).navigateByUrl(
        kind === 'categories' ? '/?view=list&page=2&size=20' : '/?page=2&size=20',
      );
      await settle(fixture);
      expect(root.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('20');
      expect(api.page).toHaveBeenLastCalledWith(
        kind,
        expect.objectContaining({ page: 2, size: 20 }),
      );
      await TestBed.inject(Router).navigateByUrl(kind === 'categories' ? '/?view=list' : '/');
      await settle(fixture);
      expect(root.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('25');

      if (kind === 'categories') {
        button(root, 'Tree view').click();
        await settle(fixture);
        expect(root.querySelector('bx-pagination')).toBeNull();
        expect(root.querySelectorAll('[data-term-id]')).toHaveLength(65);
      }
    },
  );
});

it('opens the first language of the site in an English administration (issue 3053)', () =>
  onGermanSite(async () => {
    const { root, fixture } = await open('tags');
    button(root, 'New tag').click();
    await settle(fixture);
    expect(languageTabs(find(root, '.term-form'))).toEqual({
      names: ['Deutsch', 'English'],
      open: 'Deutsch',
    });
  }));
