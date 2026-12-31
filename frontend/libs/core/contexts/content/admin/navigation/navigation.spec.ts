import { CdkDrag } from '@angular/cdk/drag-drop';
import { APP_BASE_HREF } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import {
  AdminContentApi,
  type AdminNavigation,
  AdminNavigationApi,
  type AdminNavigationEntry,
  ApiError,
  CONTENT_MODEL_V4,
  type ContentList,
  type ContentQuery,
  EditorPagesApi,
  MediaAdminApi,
  ModuleState,
  type NavigationChange,
  PAGES_EDITOR,
  SiteApi,
} from '@basic/api';
import { MenuButton, SearchField, Select } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../testing/site-languages';

import { AdminNavigation as Page } from './navigation';

const blog: AdminNavigationEntry = {
  id: 'blog',
  parentId: null,
  sortOrder: 0,
  depth: 0,
  labels: { en: 'Blog', de: 'Blog' },
  target: { type: 'page', value: 'blog' },
  visible: true,
  newTab: false,
};
let state: AdminNavigation;
let allowed: boolean;
let menuAllowed = true;
const contentRead = signal(true);
const accountId = signal('operator');
const navigationRoot = {
  key: 'nav:main',
  purpose: 'navigation' as const,
  labels: { en: 'Main navigation' },
  sortOrder: 0,
  reserved: true,
};
const catalog = { revision: 0, items: [navigationRoot] };
const api = {
  roots: jest.fn(() => of(catalog)),
  saveRoot: jest.fn(() => of(catalog)),
  reorderRoots: jest.fn(() => of(catalog)),
  rootRemoval: jest.fn(),
  removeRoot: jest.fn(() => of(catalog)),
  get: jest.fn((_root?: string) => of(state)),
  save: jest.fn((_id: string | null, _change: NavigationChange, _root?: string) => of(state)),
  previewPage: jest.fn(() =>
    of({ slugs: { en: { slug: 'page-name', automatic: true } }, paths: { en: '/en/page-name' } }),
  ),
  move: jest.fn(() => of(state)),
  remove: jest.fn(() => of(undefined)),
};
const contentPost = {
  id: 'content',
  kind: 'page' as const,
  status: 'draft' as const,
  publicationState: 'draft' as const,
  publishedAt: null,
  changedAt: null,
  title: 'Original text title',
  languages: [{ locale: 'en' as const, title: 'Original text title', slug: 'technical-content' }],
  placements: [],
  appearsIn: [],
  mismatches: [],
};
function contentList(query: ContentQuery): ContentList {
  return {
    items: [contentPost],
    page: query.page ?? 1,
    pages: 1,
    total: 1,
    pageSize: query.pageSize ?? 25,
    routesRevision: '',
  };
}
const contentApi = {
  list: jest.fn((query: ContentQuery) => of(contentList(query))),
};
async function open(
  pages = false,
  waitForRequests = true,
  url?: string,
): Promise<{
  root: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<Page>>;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: APP_BASE_HREF, useValue: '/admin/' },
      { provide: PAGES_EDITOR, useValue: pages },
      { provide: AdminNavigationApi, useValue: api },
      { provide: AdminContentApi, useValue: contentApi },
      { provide: SiteApi, useValue: { get: () => of({ defaultLocale: 'en' }) } },
      {
        provide: AdminSession,
        useValue: {
          can: (action: string) =>
            allowed &&
            (action !== 'navigation.write' || menuAllowed) &&
            (action !== 'blog.read' || contentRead()),
          permissions: () => new Set(['media.read']),
          me: () => ({ id: accountId(), permissions: [] }),
        },
      },
      provideTransloco({
        config: {
          availableLangs: [...SUPPORTED_LOCALES],
          defaultLang: 'en',
          reRenderOnLangChange: true,
        },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  if (url) await TestBed.inject(Router).navigateByUrl(url);
  await TestBed.inject(AdminLanguage).follow('en');
  TestBed.inject(ModuleState).adopt(['blog']);
  const fixture = TestBed.createComponent(Page);
  if (waitForRequests) await settle(fixture);
  else fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}
function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    item => item.textContent?.trim() === name,
  );
  if (found === undefined) throw new Error(`Missing action: ${name}`);
  return found;
}
async function rowAction(
  root: HTMLElement,
  fixture: ReturnType<typeof TestBed.createComponent<Page>>,
  name: string,
): Promise<void> {
  const trigger = root.querySelector<HTMLButtonElement>('.entry-row bx-menu-button .trigger');
  if (trigger === null) throw new Error('Missing entry action menu');
  trigger.click();
  await settle(fixture);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  button(root, name).click();
  await settle(fixture);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
}
function value(root: ParentNode, selector: string, text: string): void {
  const field = root.querySelector<HTMLInputElement>(selector);
  if (field === null) throw new Error(`Missing field: ${selector}`);
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
beforeAll(() => polyfillDialog());
beforeEach(() => {
  allowed = true;
  menuAllowed = true;
  contentRead.set(true);
  accountId.set('operator');
  state = {
    revision: 7,
    items: [
      blog,
      {
        ...blog,
        id: 'contact',
        sortOrder: 1,
        labels: { en: 'Contact' },
        target: { type: 'page', value: 'contact' },
      },
    ],
    categories: [],
    preview: [],
  };
  jest.clearAllMocks();
  api.get.mockImplementation(() => of(state));
  api.save.mockImplementation(() => of(state));
  contentApi.list.mockImplementation(query => of(contentList(query)));
});

it('loads no private menu without the central action', async () => {
  allowed = false;
  await open();
  expect(api.get).not.toHaveBeenCalled();
});
it.each([['page'], ['page', 'post', 'listing']])(
  'offers only the v4 creation types allowed by the server: %j',
  async (...pageTypes) => {
    managedState();
    state = { ...state, pages: state.pages?.map(page => ({ ...page, type: 'listing' as const })) };
    const choices = jest.fn(() => of({ items: [], total: 0, page: 1, pages: 1, pageTypes }));
    TestBed.configureTestingModule({
      providers: [
        { provide: CONTENT_MODEL_V4, useValue: true },
        {
          provide: EditorPagesApi,
          useValue: { choices, roots: () => of(catalog), structure: () => of(state) },
        },
      ],
    });
    const { root, fixture } = await open(true);
    button(root, 'New page').click();
    await settle(fixture);
    expect(choices).toHaveBeenCalledWith('', 1);
    const dialog = root.querySelector('[data-create-page]');
    expect(dialog?.textContent).toContain('Shows its contents at an address of the Structure.');
    const select = dialog?.querySelector('bx-select');
    expect(select).not.toBeNull();
    const options = fixture.debugElement
      .queryAll(By.directive(Select))
      .find(item => item.nativeElement === select);
    expect((options?.componentInstance as Select).options().map(option => option.value)).toEqual([
      ...pageTypes,
      'copy',
    ]);
    if (pageTypes.includes('post')) {
      if (!dialog) throw new Error('Missing creation dialog');
      choose(dialog, 'Type', 'post');
      await settle(fixture);
      expect(button(dialog, 'Create and edit').disabled).toBe(true);
      choose(dialog, 'Parent entry', blog.id);
      await settle(fixture);
      button(dialog, 'Create and edit').click();
      await settle(fixture);
      expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/content/pages/new'], {
        queryParams: { root: 'nav:main', parentId: blog.id, type: 'post' },
      });
    }
  },
);
it.each(['blog', 'news'])(
  'carries the chosen %s listing section into the new editor',
  async listingType => {
    managedState();
    TestBed.configureTestingModule({
      providers: [
        { provide: CONTENT_MODEL_V4, useValue: true },
        {
          provide: EditorPagesApi,
          useValue: {
            choices: () => of({ pageTypes: ['page', 'post', 'listing'] }),
            roots: () => of(catalog),
            structure: () => of(state),
          },
        },
      ],
    });
    const { root, fixture } = await open(true);
    button(root, 'New page').click();
    await settle(fixture);
    const dialog = find(root, '[data-create-page]');
    choose(dialog, 'Type', 'listing');
    await settle(fixture);
    expect(control(dialog, 'Section').value).toBe('blog');
    const section = control(dialog, 'Section');
    if (!(section instanceof HTMLSelectElement)) throw new Error('Missing listing section select');
    expect(Array.from(section.options).map(option => option.text)).toEqual(['Blog', 'News']);
    choose(dialog, 'Section', listingType);
    button(dialog, 'Create and edit').click();
    await settle(fixture);
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/content/pages/new'], {
      queryParams: { root: 'nav:main', parentId: null, type: 'listing', listingType },
    });
  },
);
it('composes Structure search, trash filter, native library navigation and Add in that order', async () => {
  const { root } = await open(true);
  const bar = find(root, '.collection > bx-action-bar.structure-toolbar');
  expect(Array.from(bar.querySelectorAll('input, a, button')).map(item => item.tagName)).toEqual([
    'INPUT',
    'INPUT',
    'A',
    'BUTTON',
  ]);
  expect(find<HTMLLabelElement>(bar, '.search label').textContent?.trim()).toBe('Search Pages');
  expect(find<HTMLLabelElement>(bar, '.search label').htmlFor).toBe(find(bar, 'input').id);
  expect(find(bar, '.trash-filter label').textContent?.trim()).toBe('Show trash');
  expect(find<HTMLInputElement>(bar, '.trash-filter input').tabIndex).toBe(0);
  const link = find<HTMLAnchorElement>(bar, 'a[bx-action-bar-link]');
  expect(link.textContent?.trim()).toBe('Content library');
  expect(link.getAttribute('href')).toBe('/admin/content');
  expect(link.getAttribute('data-variant')).toBe('tertiary');
  expect(link.tabIndex).toBe(0);
  expect(link.querySelector('a, button, [tabindex]')).toBeNull();
  expect(button(bar, 'Add entry').disabled).toBe(false);
  expect(root.querySelector('.collection > .toolbar')).toBeNull();

  const router = TestBed.inject(Router);
  const navigate = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    let preventedByControl: boolean | undefined;
    // Observe the anchor/router result before preventing jsdom's unsupported browser navigation.
    root.addEventListener(
      'click',
      event => {
        preventedByControl = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...options });
    link.dispatchEvent(event);
    expect(preventedByControl).toBe(false);
  }
  expect(navigate).not.toHaveBeenCalled();
  const ordinary = new MouseEvent('click', { bubbles: true, cancelable: true });
  link.dispatchEvent(ordinary);
  expect(ordinary.defaultPrevented).toBe(true);
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith(router.createUrlTree(['/content']), expect.any(Object));
});
it.each([false, true])(
  'preserves filtering and inspector controls with pagesMode=%s',
  async pages => {
    const { root, fixture } = await open(pages);
    const bar = find(root, '.structure-toolbar');
    expect(bar.querySelectorAll('a[bx-action-bar-link]')).toHaveLength(pages ? 1 : 0);
    expect(find<HTMLLabelElement>(bar, '.search label').textContent?.trim()).toBe(
      pages ? 'Search Pages' : 'Search navigation',
    );
    value(bar, 'input', 'Contact');
    await settle(fixture);
    expect(
      Array.from(root.querySelectorAll('.entry-row .select-entry')).map(row =>
        row.textContent?.trim(),
      ),
    ).toEqual(['Contact']);
    value(bar, 'input', '');
    await settle(fixture);
    expect(root.querySelectorAll('.entry-row')).toHaveLength(2);
    button(bar, 'Add entry').click();
    await settle(fixture);
    expect(find(root, '.workspace').classList.contains('with-inspector')).toBe(true);
    expect(find(root, '.workspace').classList.contains('pages-workspace')).toBe(pages);
    expect(find<HTMLInputElement>(bar, 'input').disabled).toBe(true);
    expect(button(bar, 'Add entry').disabled).toBe(false);
    expect(root.querySelector('.inspector .entry-form')).not.toBeNull();
    button(find(root, '.inspector'), 'Cancel').click();
    await settle(fixture);
    expect(find(root, '.workspace').classList.contains('with-inspector')).toBe(false);
    expect(find<HTMLInputElement>(bar, 'input').disabled).toBe(false);
  },
);
it('keeps named, untabbable preview and edit panels, focuses the first field and cancels without a write', async () => {
  const { root, fixture } = await open(true);
  const inspector = find(root, 'aside.inspector');
  expect(inspector.getAttribute('aria-label')).toBe('Preview');
  expect(inspector.hasAttribute('tabindex')).toBe(false);
  expect(find(inspector, 'nav').getAttribute('aria-label')).toBe('Preview');
  button(root, 'Add entry').click();
  await settle(fixture);
  expect(inspector.getAttribute('aria-label')).toBe('Edit');
  expect(inspector.hasAttribute('tabindex')).toBe(false);
  expect(document.activeElement).toBe(find(root, '.entry-form input'));
  const cancel = button(inspector, 'Cancel');
  cancel.focus();
  expect(document.activeElement).toBe(cancel);
  cancel.click();
  await settle(fixture);
  expect(inspector.getAttribute('aria-label')).toBe('Preview');
  expect(root.querySelector('.entry-form')).toBeNull();
  expect(api.save).not.toHaveBeenCalled();
});
it.each([false, true])(
  'retains busy-state bindings while saving with pagesMode=%s',
  async pages => {
    const { root, fixture } = await open(pages);
    const bar = find(root, '.structure-toolbar');
    await rowAction(root, fixture, 'Edit');
    const delayed = new Subject<AdminNavigation>();
    api.save.mockImplementationOnce(() => delayed);
    button(find(root, '.inspector'), 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(find<HTMLInputElement>(bar, 'input').disabled).toBe(true);
    expect(button(bar, 'Add entry').disabled).toBe(true);
    expect(button(find(root, '.inspector'), 'Cancel').disabled).toBe(true);
    if (pages)
      expect(find<HTMLAnchorElement>(bar, 'a').getAttribute('href')).toBe('/admin/content');
    delayed.next({ ...state, selectedId: blog.id });
    delayed.complete();
    await settle(fixture);
    expect(button(bar, 'Add entry').disabled).toBe(false);
    expect(find<HTMLInputElement>(bar, 'input').disabled).toBe(pages);
  },
);
it('exposes Pages root actions only after their stable workspace is ready', async () => {
  const delayed = new Subject<AdminNavigation>();
  api.get.mockImplementationOnce(() => delayed);
  const { root, fixture } = await open(true, false);
  fixture.detectChanges();
  expect(root.querySelector('.roots-toolbar')).toBeNull();
  expect(root.querySelector('.structure-toolbar')).toBeNull();
  delayed.next(state);
  delayed.complete();
  await settle(fixture);
  const trigger = root.querySelector<HTMLButtonElement>('.roots-toolbar bx-menu-button .trigger');
  if (trigger === null) throw new Error('Missing loaded root actions');
  trigger.click();
  await settle(fixture);
  expect(trigger.isConnected).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(root.querySelectorAll('.roots-toolbar')).toHaveLength(1);
});
it('keeps root recovery controls available when the initial Pages request fails', async () => {
  api.get.mockImplementationOnce(() => throwError(() => new ApiError(500)));
  const { root } = await open(true);
  expect(root.querySelector('.roots-toolbar')).not.toBeNull();
  expect(root.querySelector('bx-alert')).not.toBeNull();
  expect(root.querySelectorAll('.roots-toolbar')).toHaveLength(1);
});
it('saves translated edits with the captured revision and keeps the parent', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Edit');
  value(root, '.entry-form input', 'News');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledWith('blog', {
    revision: 7,
    parentId: null,
    labels: { en: 'News', de: 'Blog' },
    target: blog.target,
    visible: true,
    newTab: false,
  });
});
it('keeps a conflicting draft and requires an explicit menu reload before the next save', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Edit');
  value(root, '.entry-form input', 'My draft');
  await settle(fixture);
  api.save.mockImplementationOnce(() => throwError(() => new ApiError(409)));
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.textContent).toContain('changed elsewhere');
  expect(root.querySelector<HTMLInputElement>('.entry-form input')?.value).toBe('My draft');
  state = { ...state, revision: 8 };
  button(root, 'Reload menu').click();
  await settle(fixture);
  expect(root.querySelector<HTMLInputElement>('.entry-form input')?.value).toBe('My draft');
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save).toHaveBeenLastCalledWith(
    'blog',
    expect.objectContaining({ revision: 8, labels: { en: 'My draft', de: 'Blog' } }),
  );
});
it.each([false, true])(
  'says only that the label is missing after a limited save (pagesMode=%s)',
  async pages => {
    state = { ...state, items: state.items.map(row => ({ ...row, labels: { en: 'Blog' } })) };
    const { root, fixture } = await open(pages);
    await rowAction(root, fixture, 'Edit');
    api.save.mockImplementationOnce(() => throwError(() => new ApiError(429, { retryAfter: 125 })));
    for (const label of ['New label', '']) {
      value(root, '.entry-form bx-tab:not([hidden]) input', label);
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(root.querySelector('bx-rate-limit-notice') !== null).toBe(label !== '');
    }
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-alert[tone=error]')).not.toBeNull();
  },
);
it('names the conflicting address when a save is rejected for a route collision', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Edit');
  value(root, '.entry-form input', 'Colliding');
  await settle(fixture);
  api.save.mockImplementationOnce(() =>
    throwError(
      () =>
        new ApiError(422, {
          pageRoute: 'route_collision',
          routeConflict: { path: 'newsletter/confirm', id: 'abc-123' },
        }),
    ),
  );
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.textContent).toContain(
    'The address /newsletter/confirm is reserved or already taken. Rename or remove that entry first.',
  );
});
it('moves a sibling through the same versioned API used for pointer drops', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Move down');
  expect(api.move).toHaveBeenCalledWith('blog', 7, null, null);
});
it('hides only wholly trashed subtrees and keeps the counted checkbox and address in sync', async () => {
  const entry = (
    id: string,
    parentId: string | null,
    sortOrder: number,
    contentTrashed: boolean,
  ): AdminNavigationEntry => ({
    ...blog,
    id,
    parentId,
    sortOrder,
    contentTrashed,
  });
  state = {
    ...state,
    items: [
      blog,
      entry('dead-root', null, 1, true),
      entry('dead-child', 'dead-root', 0, true),
      entry('retained-root', null, 2, true),
      entry('retained-branch', 'retained-root', 0, true),
      entry('live', 'retained-branch', 0, false),
      entry('dead-leaf', 'retained-root', 1, true),
    ],
  };
  const { root, fixture } = await open(true, true, '/?root=nav%3Amain&select=missing');
  const router = TestBed.inject(Router);
  jest.mocked(router.navigate).mockRestore();
  const checkbox = find<HTMLInputElement>(root, '.trash-filter input');
  const label = find<HTMLLabelElement>(root, '.trash-filter label');
  const rowIds = (): (string | null)[] =>
    [...root.querySelectorAll('.entry-row')].map(row => row.getAttribute('data-navigation-id'));
  const working = ['blog', 'retained-root', 'retained-branch', 'live'];
  expect(checkbox.checked).toBe(false);
  expect(checkbox.disabled).toBe(false);
  expect(checkbox.type).toBe('checkbox');
  expect(label.contains(checkbox)).toBe(true);
  expect(label.textContent?.trim()).toBe('Show trash (3)');
  const hint = find(root, '.trash-filter .hint');
  expect(checkbox.getAttribute('aria-describedby')).toBe(hint.id);
  expect(hint.textContent).toBe('Trashed parents with live descendants stay visible.');
  expect(rowIds()).toEqual(working);
  expect(root.querySelectorAll('.entry-row bx-badge')).toHaveLength(4);
  expect(find(root, '[data-navigation-id="retained-branch"] bx-badge').textContent?.trim()).toBe(
    'Trash',
  );
  checkbox.click();
  await settle(fixture);
  expect(checkbox.checked).toBe(true);
  expect(label.textContent?.trim()).toBe('Show trash');
  expect(router.parseUrl(router.url).queryParams).toEqual({
    root: 'nav:main',
    select: 'missing',
    trash: '1',
  });
  expect(rowIds()).toEqual(state.items.map(item => item.id));
  checkbox.click();
  await settle(fixture);
  expect(rowIds()).toEqual(working);
  expect(label.textContent?.trim()).toBe('Show trash (3)');
  expect(router.parseUrl(router.url).queryParams).toEqual({
    root: 'nav:main',
    select: 'missing',
  });
  // Address navigation (including browser history) drives the filter, too.
  await router.navigateByUrl('/?trash=1');
  await settle(fixture);
  expect(checkbox.checked).toBe(true);
  expect(rowIds()).toEqual(state.items.map(item => item.id));
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.save).not.toHaveBeenCalled();
  expect(api.move).not.toHaveBeenCalled();
  expect(api.remove).not.toHaveBeenCalled();
});
it.each(SUPPORTED_LOCALES)('names the trash control and its count in %s', async locale => {
  const labels = {
    en: 'Show trash',
    de: 'Papierkorb einblenden',
    pl: 'Pokaż kosz',
    fr: 'Afficher la corbeille',
    es: 'Mostrar papelera',
    nl: 'Prullenbak tonen',
    it: 'Mostra cestino',
  };
  state = { ...state, items: [{ ...blog, contentTrashed: true }] };
  const { root, fixture } = await open(true);
  await TestBed.inject(AdminLanguage).follow(locale);
  await settle(fixture);
  expect(find(root, '.trash-filter label').textContent?.trim()).toBe(`${labels[locale]} (1)`);
  expect(root.querySelectorAll('.entry-row')).toHaveLength(0);
  await TestBed.inject(Router).navigateByUrl('/?trash=1');
  await settle(fixture);
  expect(find(root, '.trash-filter label').textContent?.trim()).toBe(labels[locale]);
  expect(find<HTMLInputElement>(root, '.trash-filter input').checked).toBe(true);
  expect(root.querySelectorAll('.entry-row')).toHaveLength(1);
});
it.each(['menu', 'drag'] as const)(
  'moves against the visible siblings and keeps hidden trash entries behind their neighbour for a %s move',
  async method => {
    const hidden = (id: string, sortOrder: number): AdminNavigationEntry => ({
      ...blog,
      id,
      sortOrder,
      contentTrashed: true,
    });
    const contact = state.items[1];
    if (contact === undefined) throw new Error('Missing contact fixture');
    state = {
      ...state,
      items: [
        blog,
        hidden('before-contact', 1),
        { ...contact, sortOrder: 2 },
        hidden('after-contact', 3),
      ],
    };
    const { root, fixture } = await open(true);
    expect(root.querySelectorAll('.entry-row')).toHaveLength(2);
    if (method === 'menu') await rowAction(root, fixture, 'Move down');
    else {
      const source = fixture.debugElement.query(By.directive(CdkDrag));
      const drag = source.injector.get(CdkDrag);
      const target = find(root, '[data-navigation-id="contact"]');
      const bounds = jest
        .spyOn(target, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, 200, 40));
      source.triggerEventHandler('cdkDragStarted', { source: drag });
      source.triggerEventHandler('cdkDragMoved', {
        source: drag,
        event: { clientX: 100, clientY: 39 },
      });
      source.triggerEventHandler('cdkDragEnded', { source: drag });
      await settle(fixture);
      bounds.mockRestore();
    }
    expect(api.move).toHaveBeenCalledWith('blog', 7, null, 'after-contact', undefined, {
      routesRevision: '',
      confirmPaths: false,
    });
    expect(state.items.map(item => [item.id, item.sortOrder])).toEqual([
      ['blog', 0],
      ['before-contact', 1],
      ['contact', 2],
      ['after-contact', 3],
    ]);
  },
);
it('offers no move towards a neighbour that is hidden in the trash', async () => {
  state = {
    ...state,
    items: [blog, { ...blog, id: 'hidden', sortOrder: 1, contentTrashed: true }],
  };
  const { root, fixture } = await open(true);
  const row = find(root, '[data-navigation-id="blog"]');
  find<HTMLButtonElement>(row, 'bx-menu-button .trigger').click();
  await settle(fixture);
  const items = Array.from(row.querySelectorAll('[role="menuitem"]')).map(item =>
    item.textContent?.trim(),
  );
  expect(items).not.toContain('Move down');
  expect(items).not.toContain('Move up');
});
it('leads Structure rows with a labelled shared handle and keeps search/editing disabled', async () => {
  const { root, fixture } = await open();
  const row = find(root, '.entry-row');
  const handle = find<HTMLButtonElement>(row, 'bx-drag-handle button');
  expect(row.firstElementChild?.tagName).toBe('BX-DRAG-HANDLE');
  expect(handle.getAttribute('aria-label')).toBe('Drag Blog');
  expect(handle.tabIndex).toBe(-1);
  expect(handle.disabled).toBe(false);
  expect(
    fixture.debugElement.query(By.css('.entry-row bx-menu-button')).injector.get(MenuButton).icon(),
  ).toBe('more_vert');
  const drag = fixture.debugElement.query(By.directive(CdkDrag)).injector.get(CdkDrag);
  expect(drag.lockAxis).toBe('y');
  value(root, '.structure-toolbar input', 'Blog');
  await settle(fixture);
  expect(handle.disabled).toBe(true);
  expect(drag.disabled).toBe(true);
  value(root, '.structure-toolbar input', '');
  await settle(fixture);
  await rowAction(root, fixture, 'Edit');
  expect(handle.disabled).toBe(true);
  expect(drag.disabled).toBe(true);
  expect(row.getAttribute('data-row-state')).toBe('drop-target');
});
it('keeps the revision-checked reorder request when the shared handle drives CDK callbacks', async () => {
  const { root, fixture } = await open();
  const source = fixture.debugElement.query(By.directive(CdkDrag));
  const drag = source.injector.get(CdkDrag);
  const target = find(root, '[data-navigation-id="contact"]');
  const bounds = jest
    .spyOn(target, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 200, 40));
  const reset = jest.spyOn(drag, 'reset');
  source.triggerEventHandler('cdkDragStarted', { source: drag });
  source.triggerEventHandler('cdkDragMoved', {
    source: drag,
    event: { clientX: 100, clientY: 39 },
  });
  await settle(fixture);
  expect(target.querySelector('.drop-line.after')).not.toBeNull();
  source.triggerEventHandler('cdkDragEnded', { source: drag });
  await settle(fixture);
  expect(api.move).toHaveBeenCalledWith('blog', 7, null, null);
  expect(reset).toHaveBeenCalledTimes(1);
  expect(target.querySelector('.drop-line')).toBeNull();
  bounds.mockRestore();
});
it('does not remove anything before the explicit confirmation', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Delete');
  expect(api.remove).not.toHaveBeenCalled();
  expect(root.textContent).toContain('Child entries move up');
  button(root, 'Confirm').click();
  await settle(fixture);
  expect(api.remove).toHaveBeenCalledWith('blog', 7);
});

it('confirms a v4 group address change through the shared dialog and cancels without retrying or losing the form', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  state = {
    ...state,
    routesRevision: 'v4-routes',
    items: [
      {
        ...blog,
        target: { type: 'group', value: '' },
        address: { enabled: true, slugs: {}, mode: 'overview', depth: 'first_level' },
      },
    ],
  };
  const current: AdminNavigation = {
    ...state,
    revision: 8,
    routesRevision: 'renamed-v4-routes',
    items: state.items.map(row => ({ ...row, labels: { en: 'Renamed group', de: 'Blog' } })),
  };
  api.save.mockImplementation((_id, change) =>
    change.confirmPaths === true
      ? of(current)
      : throwError(
          () =>
            new ApiError(409, {
              code: 'paths_change',
              editor: {
                conflicts: [],
                paths: [
                  { locale: 'en', from: '/en/blog/references', to: '/en/renamed-group/references' },
                  { locale: 'de', from: '/de/blog/referenzen', to: null },
                ],
              },
            }),
        ),
  );
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit entry');
  value(root, '.entry-form bx-tab:not([hidden]) input', 'Renamed group');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  let dialog = root.querySelector('bx-page-path-confirmation dialog[open]');
  expect(dialog?.textContent).toContain('Change published URLs?');
  expect([...(dialog?.querySelectorAll('code') ?? [])].map(node => node.textContent)).toEqual([
    '/en/blog/references',
    '/en/renamed-group/references',
    '/de/blog/referenzen',
  ]);
  expect(dialog?.textContent).toContain('No longer available');
  expect(root.querySelectorAll('dialog[open]')).toHaveLength(1);
  expect(api.save).toHaveBeenCalledTimes(1);
  const refused = api.save.mock.calls[0];
  expect(refused).toEqual([
    blog.id,
    expect.objectContaining({
      revision: 7,
      labels: { en: 'Renamed group', de: 'Blog' },
      confirmPaths: false,
    }),
  ]);
  button(dialog ?? root, 'Cancel').click();
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(find<HTMLInputElement>(root, '.entry-form bx-tab:not([hidden]) input').value).toBe(
    'Renamed group',
  );
  expect(root.querySelector('bx-alert[tone=error]')).toBeNull();
  button(root, 'Save').click();
  await settle(fixture);
  dialog = root.querySelector('bx-page-path-confirmation dialog[open]');
  expect(dialog?.textContent).toContain('/en/renamed-group/references');
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[1]).toEqual(refused);
  button(dialog ?? root, 'Confirm').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledTimes(3);
  expect(api.save.mock.calls[2]).toEqual([refused?.[0], { ...refused?.[1], confirmPaths: true }]);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('.entry-form')).toBeNull();
  expect(root.querySelector('.entry-row')?.textContent).toContain('Renamed group');
  expect(root.textContent).toContain('Pages saved.');
});

it('opens a closed section once per click and keeps it open through a language switch', async () => {
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  const sections = (): HTMLDetailsElement[] =>
    Array.from(root.querySelectorAll<HTMLDetailsElement>('.entry-form details'));
  const position = (): HTMLDetailsElement => {
    const found = sections().find(item => item.textContent?.includes('Position in the structure'));
    if (found === undefined) throw new Error('Missing position section');
    return found;
  };
  expect(position().open).toBe(false);
  position().querySelector('summary')?.click();
  await settle(fixture);
  expect(position().open).toBe(true);
  button(root, 'Deutsch').click();
  await settle(fixture);
  expect(position().open).toBe(true);
});
it('edits the selected language without overwriting the English label', async () => {
  const { root, fixture } = await open();
  await rowAction(root, fixture, 'Edit');
  button(root, 'Deutsch').click();
  await settle(fixture);
  value(root, '.entry-form bx-tab:not([hidden]) input', 'News');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledWith(
    'blog',
    expect.objectContaining({ labels: { en: 'Blog', de: 'News' } }),
  );
});

it('shows a human-readable category target instead of an internal identifier', async () => {
  state = {
    ...state,
    categories: [
      {
        id: 'private-category-id',
        labels: { en: 'Stories' },
        paths: { en: '/en/blog/category/stories' },
      },
    ],
    items: [
      ...state.items,
      {
        ...blog,
        id: 'child',
        parentId: blog.id,
        depth: 1,
        labels: { en: 'Our stories' },
        target: { type: 'category', value: 'private-category-id' },
      },
    ],
  };
  const { root } = await open();
  expect(root.textContent).toContain('Blog category: Stories');
  expect(root.textContent).not.toContain('private-category-id');
});

it.each([
  { position: 'first', index: 0, moves: ['Move down'], single: false, middle: false },
  { position: 'middle', index: 1, moves: ['Move up', 'Move down'], single: false, middle: true },
  { position: 'last', index: 1, moves: ['Move up'], single: false, middle: false },
  { position: 'only', index: 0, moves: [], single: true, middle: false },
])(
  'keeps arrow navigation continuous for the $position sibling menu',
  async ({ index, moves, single, middle }) => {
    if (single) state = { ...state, items: [blog] };
    if (middle)
      state = {
        ...state,
        items: [...state.items, { ...blog, id: 'about', sortOrder: 2, labels: { en: 'About' } }],
      };
    const { root, fixture } = await open();
    const trigger = root.querySelectorAll<HTMLButtonElement>('.entry-row bx-menu-button .trigger')[
      index
    ];
    if (trigger === undefined) throw new Error('Missing sibling action menu');
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle(fixture);
    const focused = (): string => document.activeElement?.textContent?.trim() ?? '';
    const press = async (key: string): Promise<void> => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await settle(fixture);
    };
    expect(focused()).toBe('Edit');
    await press('ArrowDown');
    for (const move of moves) {
      expect(focused()).toBe(move);
      await press('ArrowDown');
    }
    expect(focused()).toBe('Delete');
    await press('ArrowDown');
    expect(focused()).toBe('Edit');
    await press('ArrowUp');
    expect(focused()).toBe('Delete');
    for (const move of [...moves].reverse()) {
      await press('ArrowUp');
      expect(focused()).toBe(move);
    }
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.move).not.toHaveBeenCalled();
  },
);

it('creates a Navigation root and loads its actual selected scope using its stable key', async () => {
  const { root, fixture } = await open();
  button(root, 'New root').click();
  await settle(fixture);
  const field = root.querySelector<HTMLInputElement>('.root-form input');
  if (field === null) throw new Error('Missing root label');
  field.value = 'Studio';
  field.dispatchEvent(new Event('input'));
  await settle(fixture);
  const next = {
    revision: 1,
    items: [
      ...catalog.items,
      {
        ...navigationRoot,
        key: 'nav:custom:studio',
        labels: { en: 'Studio' },
        sortOrder: 1,
        reserved: false,
      },
    ],
  };
  api.saveRoot.mockReturnValueOnce(of(next));
  api.roots.mockReturnValueOnce(of(next));
  const form = root.querySelector('.root-form');
  if (form === null) throw new Error('Missing root form');
  button(form, 'Save').click();
  await settle(fixture);
  expect(api.saveRoot).toHaveBeenCalledWith(null, 0, { en: 'Studio' });
  expect(api.get).toHaveBeenLastCalledWith('nav:custom:studio');
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
    [],
    expect.objectContaining({ queryParams: { root: 'nav:custom:studio' } }),
  );
});

it('offers no confirmation for a v4 root with its own page', async () => {
  managedState();
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  api.rootRemoval.mockReturnValueOnce(
    of({ key: 'nav:main', mode: 'clear', bound: true, entryCount: 1 }),
  );
  const { root, fixture } = await open(true);
  button(root, 'Clear root').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  expect(dialog?.textContent).toContain('A root that holds pages cannot be cleared');
  expect(dialog?.textContent).not.toContain('Entries to remove');
  expect(dialog?.textContent).not.toContain('Confirm');
  expect(dialog?.querySelector('input[type=checkbox]')).toBeNull();
});

it('names attached pages when clearing a v4 root is refused', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  api.rootRemoval.mockReturnValueOnce(
    of({ key: 'nav:main', mode: 'clear', bound: true, entryCount: 1 }),
  );
  api.removeRoot.mockReturnValueOnce(
    throwError(
      () =>
        new HttpErrorResponse({
          status: 409,
          error: { violations: [{ field: 'root', code: 'page_attached' }] },
        }),
    ),
  );
  const { root, fixture } = await open(true);
  button(root, 'Clear root').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (!dialog) throw new Error('Missing root preview');
  dialog.querySelector<HTMLInputElement>('input[type=checkbox]')?.click();
  await settle(fixture);
  button(dialog, 'Confirm').click();
  await settle(fixture);
  expect(dialog.textContent).toContain('A root that holds pages cannot be cleared');
  expect(dialog.textContent).not.toContain('Menu usage changed');
  expect(dialog.textContent).not.toContain('Confirm');
});

it.each([false, true])(
  'refreshes stale root effects and requires a new explicit confirmation (v4=%s)',
  async v4 => {
    TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: v4 }] });
    if (v4) {
      managedState();
      state = { ...state, pages: state.pages?.map(page => ({ ...page, ownerId: 'other-root' })) };
    }
    const preview = {
      key: 'nav:main',
      mode: 'clear',
      revision: 0,
      treeRevision: 3,
      usageRevision: 'a'.repeat(64),
      entryCount: 3,
      bound: true,
      initialized: true,
    };
    api.rootRemoval
      .mockReturnValueOnce(of(preview))
      .mockReturnValueOnce(
        of({ ...preview, treeRevision: 4, usageRevision: 'b'.repeat(64), entryCount: 4 }),
      );
    api.removeRoot.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'version_conflict' })),
    );
    const { root, fixture } = await open(v4);
    button(root, 'Clear root').click();
    await settle(fixture);
    let dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing root preview');
    expect(button(dialog, 'Confirm').disabled).toBe(true);
    expect(dialog.textContent?.includes('permanently loses its saved page selection')).toBe(!v4);
    expect(dialog.textContent?.includes('A root that holds pages cannot be cleared')).toBe(false);
    dialog.querySelector<HTMLInputElement>('input[type=checkbox]')?.click();
    await settle(fixture);
    button(dialog, 'Confirm').click();
    await settle(fixture);
    dialog = root.querySelector('dialog[open]');
    if (dialog === null) throw new Error('Missing refreshed root preview');
    expect(dialog.textContent).toContain('Entries to remove: 4');
    expect(button(dialog, 'Confirm').disabled).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(false);
    expect(api.removeRoot).toHaveBeenCalledTimes(1);
  },
);

function control(root: ParentNode, label: string): HTMLInputElement | HTMLSelectElement {
  const wrapper = Array.from(root.querySelectorAll('bx-form-field')).find(
    row => row.querySelector('label')?.textContent?.trim() === label,
  );
  const field = wrapper?.querySelector<HTMLInputElement | HTMLSelectElement>('input,select');
  if (!field) throw new Error('Missing control: ' + label);
  return field;
}
function choose(root: ParentNode, label: string, next: string): void {
  const field = control(root, label);
  field.value = next;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}
function managedState(): void {
  state = {
    ...state,
    routesRevision: 'catalog-version',
    pages: [
      {
        id: 'managed-page',
        ownerId: blog.id,
        kind: 'page',
        labels: blog.labels,
        slugs: { en: { slug: 'saved-page', automatic: false } },
        paths: { en: 'saved-page' },
        contentId: contentPost.id,
        members: [],
        published: false,
        listing: 'blog',
        version: 1,
      },
    ],
    items: [{ ...blog, target: { type: 'managed', value: 'managed-page' } }],
  };
}
it.each([false, true])(
  'marks every attached trash reference in both roots without the active Content list (Pages=%s)',
  async pages => {
    managedState();
    const original = state;
    const entries = [
      ...state.items,
      {
        ...blog,
        id: 'second',
        sortOrder: 1,
        labels: { en: 'Second reference' },
        target: { type: 'managed' as const, value: 'managed-page' },
      },
    ];
    api.roots.mockReturnValueOnce(
      of({
        ...catalog,
        items: [
          ...catalog.items,
          {
            ...navigationRoot,
            key: 'nav:footer',
            labels: { en: 'Footer' },
            sortOrder: 1,
            reserved: true,
          },
        ],
      }),
    );
    // All entries reference content absent from the active list, including entries outside the selection.
    api.get.mockImplementation(root =>
      of({
        ...original,
        items: entries.map(entry => ({
          ...entry,
          id: root === 'nav:footer' ? 'footer-' + entry.id : entry.id,
          contentTrashed: true,
        })),
        pages: original.pages?.map(page => ({ ...page, contentTrashed: true })),
      }),
    );
    contentApi.list.mockImplementation(query => of({ ...contentList(query), items: [], total: 0 }));
    const { root, fixture } = await open(pages, true, '/?trash=1');
    for (const rootKey of ['nav:main', 'nav:footer']) {
      if (rootKey === 'nav:footer') {
        const select = find<HTMLSelectElement>(root, '.root-selector select');
        select.value = rootKey;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await settle(fixture);
      }
      if (rootKey === 'nav:main') expect(api.get).toHaveBeenLastCalledWith();
      else expect(api.get).toHaveBeenLastCalledWith(rootKey);
      const rows = [...root.querySelectorAll('.entry-row')];
      expect(rows.map(row => row.querySelector('bx-badge')?.textContent?.trim())).toEqual([
        'Trash',
        'Trash',
      ]);
      expect(rows.map(row => row.getAttribute('data-navigation-id'))).toEqual(
        rootKey === 'nav:footer' ? ['footer-blog', 'footer-second'] : ['blog', 'second'],
      );
      expect(rows.map(row => row.querySelector('.select-entry')?.textContent?.trim())).toEqual([
        'Blog',
        'Second reference',
      ]);
      expect(root.textContent).not.toContain('Content unknown');
      expect(root.querySelectorAll('.entries.children')).toHaveLength(0);
    }
    expect(api.save).not.toHaveBeenCalled();
    expect(api.move).not.toHaveBeenCalled();
    expect(contentApi.list.mock.calls.every(([query]) => query.status !== 'trash')).toBe(true);
  },
);
it('retains the chosen content and unsaved draft through local pages, search, late results and retry', async () => {
  managedState();
  state = {
    ...state,
    pages: state.pages?.map(page => ({ ...page, contentId: null })),
  };
  const late = new Subject<ContentList>();
  const result = (query: ContentQuery): ContentList => ({
    ...contentList(query),
    items:
      query.page === 2 || query.search
        ? [{ ...contentPost, id: 'other', title: 'Other', languages: [] }]
        : [contentPost],
    pages: 3,
    total: 51,
  });
  let fail = false;
  contentApi.list.mockImplementation(query => {
    if (query.pageSize === 100) return of(contentList(query));
    if (query.search === 'late') return late;
    if (fail) return throwError(() => new ApiError(503));
    return of(result(query));
  });
  const { root, fixture } = await open(
    true,
    true,
    '/?root=nav%3Amain&select=blog&page=8&size=50&search=outer',
  );
  const router = TestBed.inject(Router);
  const url = router.url;
  const query = TestBed.inject(ActivatedRoute).snapshot.queryParams;
  const navigate = jest.spyOn(router, 'navigateByUrl');
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  value(root, '.entry-form input', 'Unsaved label');
  choose(root, 'Content source', 'existing');
  await settle(fixture);
  choose(root, 'Page content', 'content');
  await settle(fixture);
  const footer = (): HTMLElement => find(root, 'bx-pagination');
  const chosen = (): HTMLSelectElement => control(root, 'Page content') as HTMLSelectElement;
  const retained = (): void => {
    expect(chosen().value).toBe('content');
    expect(chosen().selectedOptions[0]?.textContent?.trim()).toBe('Original text title');
    expect(control(root, 'Label').value).toBe('Unsaved label');
  };
  expect(footer().textContent).toContain('1–25 of 51');
  expect(footer().querySelector('select, a')).toBeNull();
  expect(find(root, 'nav[aria-label="Content choices"]')).toBeDefined();
  retained();
  button(footer(), 'Next').click();
  await settle(fixture);
  retained();
  expect(chosen().options[0]?.value).toBe('content');
  expect(footer().textContent).toContain('26–50 of 51');
  const search = control(root, 'Search post titles or slugs');
  value(search.parentElement ?? root, 'input', 'late');
  fixture.detectChanges();
  expect(late.observed).toBe(true);
  expect(chosen().disabled).toBe(true);
  retained();
  expect(footer().querySelector('.range, nav')).toBeNull();
  value(search.parentElement ?? root, 'input', 'newest');
  await settle(fixture);
  expect(late.observed).toBe(false);
  choose(root, 'Page content', 'other');
  await settle(fixture);
  late.next(result({ search: '', page: 1, pageSize: 25 }));
  late.complete();
  await settle(fixture);
  expect(chosen().value).toBe('other');
  expect(Array.from(chosen().options).map(option => option.value)).toEqual(['other']);
  value(search.parentElement ?? root, 'input', '');
  await settle(fixture);
  choose(root, 'Page content', 'content');
  await settle(fixture);
  fail = true;
  button(footer(), 'Next').click();
  await settle(fixture);
  retained();
  expect(chosen().disabled).toBe(true);
  expect(footer().querySelector('.range, nav')).toBeNull();
  fail = false;
  button(root, 'Try again').click();
  await settle(fixture);
  retained();
  expect(chosen().disabled).toBe(false);
  button(footer(), 'Previous').click();
  await settle(fixture);
  retained();
  expect(Array.from(chosen().options).filter(option => option.value === 'content')).toHaveLength(1);
  expect(
    contentApi.list.mock.calls
      .filter(([request]) => request.pageSize !== 100)
      .map(([request]) => [request.page, request.search, request.pageSize]),
  ).toEqual([
    [1, '', 25],
    [2, '', 25],
    [1, 'late', 25],
    [1, 'newest', 25],
    [1, '', 25],
    [2, '', 25],
    [2, '', 25],
    [1, '', 25],
  ]);
  for (const mutation of [
    api.save,
    api.move,
    api.remove,
    api.saveRoot,
    api.reorderRoots,
    api.removeRoot,
  ]) {
    expect(mutation).not.toHaveBeenCalled();
  }
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith();
  expect(router.navigate).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  expect(router.url).toBe(url);
  expect(TestBed.inject(ActivatedRoute).snapshot.queryParams).toEqual(query);
  api.save.mockReturnValue(
    of({
      ...state,
      selectedId: blog.id,
      revision: 8,
      pages: state.pages?.map(page => ({ ...page, contentId: 'content' })),
    }),
  );
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.save.mock.calls[0]?.[0]).toBe(blog.id);
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({
    revision: 7,
    routesRevision: 'catalog-version',
    labels: { en: 'Unsaved label' },
    page: { contentMode: 'existing', contentId: 'content' },
  });
  expect(api.save.mock.calls[0]?.[1].content).toBeUndefined();
});

it('loads no chooser data without blog.read and forgets retained options when its context changes', async () => {
  contentRead.set(false);
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Content source', 'existing');
  await settle(fixture);
  expect(contentApi.list).not.toHaveBeenCalled();
  contentRead.set(true);
  await settle(fixture);
  choose(root, 'Page content', 'content');
  await settle(fixture);
  contentApi.list.mockImplementation(query => of({ ...contentList(query), items: [] }));
  accountId.set('another-operator');
  await settle(fixture);
  expect(control(root, 'Page content').textContent).not.toContain('Original text title');
  expect(control(root, 'Page content').value).toBe('');
  expect(api.save).not.toHaveBeenCalled();
});

it('labels content pagination in all seven admin catalogues', async () => {
  const loader = new AdminTranslationLoader();
  for (const locale of SUPPORTED_LOCALES) {
    const catalog = await loader.getTranslation(locale);
    const pages = (catalog['admin'] as { pages: { contentPagination: string } }).pages;
    expect(pages.contentPagination.trim().length).toBeGreaterThan(0);
  }
});
it.each(['mode', 'entry', 'root'])(
  'forgets a retained chooser option after changing %s',
  async context => {
    api.roots.mockReturnValueOnce(
      of({
        ...catalog,
        items: [
          ...catalog.items,
          {
            ...navigationRoot,
            key: 'nav:footer',
            labels: { en: 'Footer' },
          },
        ],
      }),
    );
    const { root, fixture } = await open(true);
    button(root, 'Add entry').click();
    await settle(fixture);
    choose(root, 'Content source', 'existing');
    await settle(fixture);
    choose(root, 'Page content', 'content');
    await settle(fixture);
    contentApi.list.mockImplementation(query => of({ ...contentList(query), items: [] }));
    if (context === 'mode') {
      choose(root, 'Content source', 'new');
      await settle(fixture);
    } else {
      button(find(root, '.inspector'), 'Cancel').click();
      await settle(fixture);
      button(find(root, 'dialog[open]'), 'Discard changes').click();
      await settle(fixture);
      if (context === 'root') {
        const select = find<HTMLSelectElement>(root, '.root-selector select');
        select.value = 'nav:footer';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await settle(fixture);
      }
      button(root, 'Add entry').click();
      await settle(fixture);
    }
    choose(root, 'Content source', 'existing');
    await settle(fixture);
    expect(control(root, 'Page content').textContent).not.toContain('Original text title');
    expect(control(root, 'Page content').value).toBe('');
    expect(api.save).not.toHaveBeenCalled();
  },
);
it.each(['', 'Our footer'])('saves a v4 existing page link with label %j', async label => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = { ...state, items: [] };
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Page type', 'link');
  await settle(fixture);
  expect(control(root, 'Destination').textContent).toContain('Blog');
  expect(root.textContent).toContain('Leave empty to use the page title');
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.textContent).toContain('Choose a destination.');
  expect(api.save).not.toHaveBeenCalled();
  choose(root, 'Destination', 'managed-page');
  if (label) value(root, '.entry-form bx-tab:not([hidden]) input', label);
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      kind: 'link',
      labels: label ? { en: label } : {},
      target: { type: 'managed', value: 'managed-page' },
    }),
  );
});

it.each(['disabled', 'unreadable'])('omits category links when Blog is %s', async mode => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  contentRead.set(mode !== 'unreadable');
  const { root, fixture } = await open(true);
  if (mode === 'disabled') TestBed.inject(ModuleState).adopt([]);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Page type', 'link');
  await settle(fixture);
  expect(control(root, 'Target type').textContent).not.toContain('Blog category');
});

it('shows the inherited category name and its public address in Structure', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = {
    ...state,
    items: [{ ...blog, labels: {}, target: { type: 'category', value: 'guides' } }],
    categories: [
      { id: 'guides', labels: { en: 'Guides' }, paths: { en: '/en/news/category/guides' } },
    ],
  };
  const { root } = await open(true);
  expect(root.textContent).toContain('Guides');
  expect(root.textContent).toContain('/en/news/category/guides');
});

it('saves a public category through the v4 destination picker without copying its name', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = {
    ...state,
    items: [],
    categories: [
      { id: 'guides', labels: { en: 'Guides' }, paths: { en: '/en/news/category/guides' } },
    ],
  };
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Page type', 'link');
  await settle(fixture);
  choose(root, 'Target type', 'category');
  await settle(fixture);
  expect(control(root, 'Destination').textContent).toContain('Guides');
  expect(root.textContent).toContain(
    'The link appears when the category has a public post in this language.',
  );
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.textContent).toContain('Choose a destination.');
  expect(api.save).not.toHaveBeenCalled();
  choose(root, 'Destination', 'guides');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({
    kind: 'link',
    labels: {},
    target: { type: 'category', value: 'guides' },
  });
});

it.each([
  { blogEnabled: false, visible: true, trashed: false, badge: 'Visible' },
  { blogEnabled: false, visible: false, trashed: false, badge: 'Hidden' },
  { blogEnabled: false, visible: true, trashed: true, badge: 'Trash' },
  { blogEnabled: true, visible: true, trashed: true, badge: 'Trash' },
])(
  'names the listing once and shows $badge with Blog enabled=$blogEnabled',
  async ({ blogEnabled, visible, trashed, badge }) => {
    TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
    managedState();
    state = {
      ...state,
      pages: blogEnabled
        ? state.pages?.map(page => ({ ...page, type: 'listing' as const, trashed }))
        : [],
      items: state.items.map(entry => ({
        ...entry,
        visible,
        listingOwner: true,
        listingTrashed: trashed,
      })),
    };
    const { root, fixture } = await open(true);
    if (!blogEnabled) TestBed.inject(ModuleState).adopt([]);
    await settle(fixture);
    const row = find(root, '.entry-row');
    expect(find(row, '.select-entry').textContent?.trim()).toBe('Blog');
    expect(find(row, '.metadata').textContent).toContain('Listing');
    expect(row.textContent?.match(/Listing/g)).toHaveLength(1);
    expect(find(row, 'bx-badge').textContent?.trim()).toBe(badge);
  },
);

it('shows only the current trashed destination and never offers it for selection', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = {
    ...state,
    pages: state.pages?.flatMap(page => [
      { ...page, trashed: true },
      { ...page, id: 'other', labels: { en: 'Other trash' }, trashed: true },
      { ...page, id: 'live', labels: { en: 'Live' } },
    ]),
    items: state.items.map(entry => ({ ...entry, id: 'footer-link', labels: {} })),
  };
  const { root, fixture } = await open(true);
  expect(root.querySelector('.entry-row')?.textContent).toContain('Blog');
  expect(root.querySelector('.entry-row .metadata')?.textContent?.trim()).not.toMatch(/·$/);
  await rowAction(root, fixture, 'Edit entry');
  const destination = control(root, 'Destination');
  expect(destination.value).toBe('managed-page');
  const current = find<HTMLOptionElement>(destination, 'option:checked');
  expect(current.disabled).toBe(true);
  expect(current.textContent?.trim()).toBe('Blog (in the trash)');
  expect(destination.textContent).not.toContain('Other trash');
  expect(find(root, '.entry-row bx-badge').textContent?.trim()).toBe('Trash');
  choose(root, 'Destination', 'live');
  await settle(fixture);
  expect(destination.textContent).not.toContain('Blog');
  expect(destination.value).toBe('live');
});

it('saves an owner visibility change without freezing the inherited page title', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = { ...state, items: state.items.map(entry => ({ ...entry, labels: {} })) };
  const { root, fixture } = await open(true);
  expect(root.querySelector('.entry-row')?.textContent).toContain('Blog');
  await rowAction(root, fixture, 'Edit entry');
  find<HTMLInputElement>(root, '.entry-form bx-checkbox input').click();
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({
    labels: {},
    target: { type: 'managed', value: 'managed-page' },
    visible: false,
  });
});
it('shows the inherited title and keeps it out of the v4 link overrides on edit', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = {
    ...state,
    items: state.items.map(entry => ({ ...entry, id: 'footer-link', labels: {} })),
  };
  const { root, fixture } = await open(true);
  expect(root.querySelector('.entry-row')?.textContent).toContain('Blog');
  await rowAction(root, fixture, 'Edit entry');
  expect(control(root, 'Page type').value).toBe('link');
  expect(control(root, 'Destination').value).toBe('managed-page');
  expect(
    root.querySelector<HTMLInputElement>('.entry-form bx-tab:not([hidden]) input')?.value,
  ).toBe('');
});

it('defaults a new Link to a stable existing Page reference without inventing a slug', async () => {
  managedState();
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Page type', 'link');
  await settle(fixture);
  expect(control(root, 'Target type').value).toBe('managed');
  expect(root.querySelector('bx-admin-blog-editor')).toBeNull();
  expect(root.querySelector('input[aria-label="Slug"]')).toBeNull();
  expect(control(root, 'Destination').textContent).toContain('Blog');
});
it('permits confirmed removal beside a clean Page inspector', async () => {
  managedState();
  state = {
    ...state,
    items: [...state.items, { ...blog, id: 'another', sortOrder: 1, labels: { en: 'Another' } }],
  };
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  button(root, 'Actions for Blog').click();
  await settle(fixture);
  expect(button(root, 'Delete').disabled).toBe(false);
  button(root, 'Delete').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (!dialog) throw new Error('A clean Page can open its removal confirmation.');
  expect(dialog.textContent).toContain('Content stays reusable in the library');
  expect(dialog.textContent).toContain('permanently loses its saved page selection');
});
it('shows each v4 server address once in its row and inspector without adding a language prefix', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  state = {
    ...state,
    pages: state.pages?.map(page => ({ ...page, paths: { en: '/en/saved-page' } })),
  };
  const { root, fixture } = await open(true);
  const row = root.querySelector('.entry-row');
  expect(row?.querySelector('.address code')?.textContent).toBe('/en/saved-page');
  expect(row?.querySelector('.metadata')?.textContent).not.toContain('/en/saved-page');
  await rowAction(root, fixture, 'Edit entry');
  expect(root.querySelector('.entry-form > .url-preview')?.textContent?.trim()).toBe(
    '/en/saved-page',
  );
  root.querySelector<HTMLElement>('.entry-form bx-accordion-item summary')?.click();
  await settle(fixture);
  expect(root.querySelector('.entry-form > .url-preview')?.textContent?.trim()).toBe(
    '/en/saved-page',
  );
  expect(root.querySelectorAll('.entry-form .url-preview')).toHaveLength(1);
});

it('names the missing parent address language in Structure without losing the edited label', async () => {
  TestBed.configureTestingModule({ providers: [{ provide: CONTENT_MODEL_V4, useValue: true }] });
  managedState();
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit entry');
  value(root, '.entry-form bx-tab:not([hidden]) input', 'Retained label');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'translations.de.slug', code: 'parent_language' }],
        }),
    ),
  );
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.querySelector('bx-alert[tone=error]')?.textContent).toContain(
    'The parent group needs an address in Deutsch before this page can use that language.',
  );
  expect(
    root.querySelector<HTMLInputElement>('.entry-form bx-tab:not([hidden]) input')?.value,
  ).toBe('Retained label');
  expect(api.save).toHaveBeenCalledTimes(1);
});

it('holds no content editor: a saved Page links to its content and shows its state and address in the tree', async () => {
  managedState();
  // a post placed below a listing is a Page of the tree; the server filters by kind (issue 1796)
  contentApi.list.mockImplementation(query =>
    of({
      ...contentList(query),
      items:
        query.kind === 'page'
          ? []
          : [{ ...contentPost, kind: 'post' as const, publicationState: 'published' as const }],
    }),
  );
  const { root, fixture } = await open(true);
  expect(root.querySelector('bx-admin-blog-editor')).toBeNull();
  const row = root.querySelector('.entry-row');
  expect(row?.querySelector('bx-badge')?.textContent).toContain('Published');
  expect(row?.querySelector('.address')?.textContent).toContain('/en/saved-page');
  await rowAction(root, fixture, 'Edit');
  expect(root.querySelector('bx-admin-blog-editor')).toBeNull();
  expect(root.querySelector('a[href="/admin/content/content"]')?.textContent).toContain(
    'Edit content',
  );
});
it('loads the content states of every page of the content list, not only the first hundred', async () => {
  managedState();
  const item = (page: number): typeof contentPost => ({ ...contentPost, id: `content-${page}` });
  contentApi.list.mockClear();
  contentApi.list.mockImplementation(query =>
    of({
      items: [item(query.page ?? 1)],
      page: query.page ?? 1,
      pages: 3,
      total: 3,
      pageSize: 100,
      routesRevision: '',
    }),
  );
  await open(true);
  expect(contentApi.list.mock.calls.map(call => (call[0] as { page?: number }).page)).toEqual(
    expect.arrayContaining([undefined, 2, 3]),
  );
  expect(contentApi.list.mock.calls.every(([query]) => query.pageSize === 100)).toBe(true);
});
it('stops loading content states at a hard page bound when the server echoes a wrong page number', async () => {
  managedState();
  contentApi.list.mockClear();
  contentApi.list.mockImplementation(() =>
    of({
      items: [contentPost],
      page: 1,
      pages: 1_000_000,
      total: 1,
      pageSize: 100,
      routesRevision: '',
    }),
  );
  await open(true);
  // the echo says page 1 of a million every time: the local counter ends it at 50 requests
  expect(contentApi.list.mock.calls.length).toBeLessThanOrEqual(60);
  expect(contentApi.list.mock.calls.length).toBeGreaterThanOrEqual(50);
  expect(contentApi.list.mock.calls.every(([query]) => query.pageSize === 100)).toBe(true);
});
it('turns the address on when a Page becomes a Group and saves the Group settings', async () => {
  managedState();
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  choose(root, 'Page type', 'group');
  await settle(fixture);
  const useName = Array.from(root.querySelectorAll<HTMLInputElement>('bx-checkbox input')).find(
    input => input.closest('bx-checkbox')?.textContent?.includes('Use name in the address'),
  );
  expect(useName?.checked).toBe(true);
  choose(root, 'What the address shows', 'overview');
  await settle(fixture);
  choose(root, 'Subpages in the overview', 'all_levels');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  const change = api.save.mock.calls.at(-1)?.[1];
  expect(change?.kind).toBe('group');
  expect(change?.address).toMatchObject({ enabled: true, mode: 'overview', depth: 'all_levels' });
  expect(change?.content).toBeUndefined();
});
it('starts a new Page with a draft titled after its name, and disables the form while saving', async () => {
  managedState();
  const delayed = new Subject<AdminNavigation>();
  api.save.mockImplementation(() => delayed);
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  value(root, '.entry-form input', 'Fresh page');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  const call = api.save.mock.calls.at(-1);
  expect(call?.[0]).toBeNull();
  expect(call?.[1].page?.contentMode).toBe('new');
  expect(call?.[1].content?.translations.map(row => [row.locale, row.title])).toEqual([
    ['en', 'Fresh page'],
  ]);
  expect(call?.[1].content?.status).toBe('draft');
  expect(control(root, 'Label').disabled).toBe(true);
  delayed.next({ ...state, selectedId: blog.id });
  delayed.complete();
  await settle(fixture);
  expect(control(root, 'Label').disabled).toBe(false);
});
it('keeps an invalid URL preview from destroying the editable name or causing a resource exception', async () => {
  managedState();
  api.previewPage.mockImplementationOnce(() => throwError(() => new ApiError(422)));
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  expect(root.textContent).toContain('Enter a valid, available URL segment.');
  value(root, '.entry-form input', 'Preserved despite preview error');
  await settle(fixture);
  expect(control(root, 'Label').value).toBe('Preserved despite preview error');
});
it('requests no menu roots or menu data without menu administration; Content is its own area', async () => {
  menuAllowed = false;
  const { root } = await open(true);
  expect(api.roots).not.toHaveBeenCalled();
  expect(api.get).not.toHaveBeenCalled();
  expect(root.querySelector('bx-admin-blog')).toBeNull();
});

it.each(['page', 'group', 'link'])(
  'requires an accurate saved-membership warning before switching a listing to %s',
  async kind => {
    managedState();
    state = {
      ...state,
      selectedId: blog.id,
      pages: state.pages?.map(page => ({
        ...page,
        kind: 'listing',
        contentId: null,
        members: ['member-a', 'member-b'],
      })),
    };
    const { root, fixture } = await open(true);
    await rowAction(root, fixture, 'Edit');
    root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
    await settle(fixture);
    choose(root, 'Page type', kind);
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    if (!dialog) throw new Error('Missing saved-membership confirmation');
    expect(dialog.textContent).toContain('saved listing selection removed by this type change');
    expect(dialog.textContent).toContain(
      'Switching the type back does not restore removed selections',
    );
    button(dialog, 'Cancel').click();
    await settle(fixture);
    expect(control(root, 'Page type').value).toBe('listing');
    expect(api.save).not.toHaveBeenCalled();
    choose(root, 'Page type', kind);
    await settle(fixture);
    const confirmed = root.querySelector('dialog[open]');
    if (!confirmed) throw new Error('Missing saved-membership confirmation');
    button(confirmed, 'Confirm').click();
    await settle(fixture);
    expect(control(root, 'Page type').value).toBe(kind);
    expect(api.save).not.toHaveBeenCalled();
    if (kind === 'page') return;
    if (kind === 'link') choose(root, 'Destination', 'managed-page');
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save.mock.calls.at(-1)?.[1]).toEqual(
      expect.objectContaining({ kind, confirmMembershipRemoval: true }),
    );
  },
);

it('clears destructive confirmation when switching back to the saved listing kind', async () => {
  managedState();
  state = {
    ...state,
    selectedId: blog.id,
    pages: state.pages?.map(page => ({
      ...page,
      kind: 'listing',
      contentId: null,
      members: ['retained-member'],
    })),
  };
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  choose(root, 'Page type', 'group');
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (!dialog) throw new Error('Missing saved-membership confirmation');
  button(dialog, 'Confirm').click();
  await settle(fixture);
  choose(root, 'Page type', 'listing');
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls.at(-1)?.[1]).toEqual(
    expect.objectContaining({
      kind: 'listing',
      confirmMembershipRemoval: false,
    }),
  );
  expect(api.save.mock.calls.at(-1)?.[1].page?.members).toEqual(['retained-member']);
});

it.each(['listing', 'group', 'link'])('warns when converting a member Page to %s', async kind => {
  managedState();
  const selected = state.pages?.[0];
  if (!selected) throw new Error('Missing Page');
  state = {
    ...state,
    pages: [
      selected,
      {
        ...selected,
        id: 'listing',
        ownerId: 'listing-owner',
        kind: 'listing',
        contentId: null,
        members: [selected.id],
      },
    ],
  };
  const { root, fixture } = await open(true);
  await rowAction(root, fixture, 'Edit');
  root.querySelector<HTMLElement>('bx-accordion-item summary')?.click();
  await settle(fixture);
  choose(root, 'Page type', kind);
  await settle(fixture);
  const dialog = root.querySelector('dialog[open]');
  if (!dialog) throw new Error('Missing incoming-membership warning');
  expect(dialog.textContent).toContain('saved listing selection removed by this type change');
  button(dialog, 'Cancel').click();
  await settle(fixture);
  expect(control(root, 'Page type').value).toBe('page');
  expect(api.save).not.toHaveBeenCalled();
});

it('saves a picked document as a link and refuses a trashed selection', async () => {
  const id = '019abaaa-0000-7000-8000-000000000001';
  const file = {
    id,
    kind: 'document',
    status: 'ready',
    title: { en: 'Price list' },
    releaseState: 'public',
    publicUrl: '/media/list.pdf',
  } as MediaAsset;
  const get = jest.fn(() => of(file));
  TestBed.configureTestingModule({
    providers: [
      { provide: CONTENT_MODEL_V4, useValue: true },
      { provide: MediaAdminApi, useValue: { get } },
    ],
  });
  TestBed.overrideComponent(MediaPicker, {
    set: { imports: [SearchField], template: '<bx-search-field label="Search documents" />' },
  });
  managedState();
  state = { ...state, items: [] };
  const { root, fixture } = await open(true);
  button(root, 'Add entry').click();
  await settle(fixture);
  choose(root, 'Page type', 'link');
  await settle(fixture);
  choose(root, 'Target type', 'link');
  await settle(fixture);
  value(root, '.entry-form bx-tab:not([hidden]) input', 'Download');
  button(root, 'Choose a document').click();
  await settle(fixture);
  const picker = fixture.debugElement.query(By.directive(MediaPicker)).injector.get(MediaPicker);
  expect(picker.kind()).toBe('document');
  value(root, 'bx-media-picker input', 'Price');
  const search = root.querySelector<HTMLFormElement>('bx-media-picker form');
  if (!search) throw new Error('Missing document search');
  const submitted = jest.fn();
  search.addEventListener('submit', submitted);
  search.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await settle(fixture);
  expect(submitted).toHaveBeenCalledTimes(1);
  expect(api.save).not.toHaveBeenCalled();
  picker.selected.emit({ ...file, trashed: true });
  await settle(fixture);
  expect(control(root, 'Address').value).toBe('');
  picker.selected.emit(file);
  picker.open.set(false);
  await settle(fixture);
  expect(control(root, 'Address').value).toBe('Price list');
  expect(root.querySelector('.document-link')?.textContent).toContain('Price list');
  expect(root.querySelector('.document-link bx-alert')).toBeNull();
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, { violations: [{ field: 'target.value', code: 'document_not_public' }] }),
    ),
  );
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls[0]?.[1].target).toEqual({ type: 'link', value: `media:${id}` });
  expect(root.querySelector('.document-link')?.closest('bx-form-field')?.textContent).toContain(
    'You cannot add “Price list”. Restore it in Media or choose another document.',
  );
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(api.save.mock.calls[1]?.[1].target.value).toBe(`media:${id}`);
});

it('warns about a saved menu document in the trash before editing', async () => {
  const id = '019abaaa-0000-7000-8000-000000000001';
  const get = jest.fn(() =>
    of({ id, kind: 'document', title: { en: 'Old offer' }, trashed: true }),
  );
  TestBed.configureTestingModule({ providers: [{ provide: MediaAdminApi, useValue: { get } }] });
  state = { ...state, items: [{ ...blog, target: { type: 'link', value: `media:${id}` } }] };
  const { root, fixture } = await open();
  expect(root.querySelector('.metadata')?.textContent).toContain('Old offer (in Trash)');
  await rowAction(root, fixture, 'Edit');
  expect(root.querySelector('.document-link bx-alert')?.textContent).toContain('Old offer');
  expect(root.textContent).toContain('“Old offer” is in Trash.');
  expect(control(root, 'Address').value).toBe('Old offer (in Trash)');
  expect(root.textContent).not.toContain('media:');
  expect(api.save).not.toHaveBeenCalled();
});

it('opens the first language of the site in an English administration (issue 3053)', () =>
  onGermanSite(async () => {
    const { root, fixture } = await open(true);
    button(root, 'Add entry').click();
    await settle(fixture);
    expect(languageTabs(find(root, '.entry-form'))).toEqual({
      names: ['Deutsch', 'English'],
      open: 'Deutsch',
    });
  }));
