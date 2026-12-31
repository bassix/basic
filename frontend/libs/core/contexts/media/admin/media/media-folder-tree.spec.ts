import { CdkDrag } from '@angular/cdk/drag-drop';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MediaAdminApi, type MediaFolder, type MediaFolderPage, type MediaQuery } from '@basic/api';
import { of, Subject, throwError } from 'rxjs';

import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { MediaFolderTree } from './media-folder-tree';
import { MediaPreferences } from './media-preferences';

const folder = (id: string, parentId: string | null = null): MediaFolder => ({
  id,
  parentId,
  name: id,
  version: 1,
  revision: 1,
  createdAt: '',
  breadcrumbs: [{ id, name: id }],
});
const result = (items: readonly MediaFolder[], page = 1, pages = 1): MediaFolderPage => ({
  items,
  page,
  pages,
  total: pages > 1 ? (pages - 1) * 20 + items.length : items.length,
  revision: 1,
});
const api = { folders: jest.fn() };
let fixture: ComponentFixture<MediaFolderTree>;
let host: HTMLElement;
function row(name: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>('[role=treeitem]')].find(
    row => row.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`Missing folder tree item ${name}`);
  return found;
}
async function key(name: string, key: string): Promise<void> {
  row(name).focus();
  row(name).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  await settle(fixture);
}
async function render(): Promise<void> {
  TestBed.configureTestingModule({
    imports: [MediaFolderTree],
    providers: [provideCoreTexts(), { provide: MediaAdminApi, useValue: api }],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaFolderTree);
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
}
describe('bounded Media folder tree', () => {
  beforeEach(() => {
    document.defaultView?.localStorage.clear();
    api.folders.mockReset();
    api.folders.mockImplementation((q: MediaQuery) =>
      of(
        result(
          q.folder === 'root'
            ? [folder('Studio'), folder('Archive')]
            : q.folder === 'Studio'
              ? [folder('Campaign', 'Studio')]
              : q.folder === 'Campaign'
                ? [folder('Finals', 'Campaign')]
                : [],
        ),
      ),
    );
  });
  it('reserves the first column for capable trees, including root and metadata-less breadcrumbs', async () => {
    await render();
    fixture.componentRef.setInput('draggable', true);
    fixture.componentRef.setInput('selectedId', 'Studio');
    fixture.componentRef.setInput('current', {
      ...folder('Missing'),
      breadcrumbs: [
        { id: 'Ancestor', name: 'Ancestor' },
        { id: 'Missing', name: 'Missing' },
      ],
    });
    await settle(fixture);
    expect(row('Files').firstElementChild?.className).toBe('handle-spacer');
    const studio = row('Studio');
    expect(studio.getAttribute('data-row-state')).toBe('selected');
    const handle = studio.querySelector<HTMLButtonElement>('bx-drag-handle button');
    expect([...studio.children].map(node => node.tagName)).toEqual([
      'BX-DRAG-HANDLE',
      'BUTTON',
      'BUTTON',
    ]);
    expect(handle?.getAttribute('aria-label')).toBe('Drag Studio');
    expect(handle?.tabIndex).toBe(-1);
    expect(handle?.disabled).toBe(false);
    await useLanguage('de');
    await settle(fixture);
    expect(handle?.getAttribute('aria-label')).toBe('Studio ziehen');
    expect(
      row('Ancestor').querySelector<HTMLButtonElement>('bx-drag-handle button')?.disabled,
    ).toBe(true);
    const drags = fixture.debugElement.queryAll(By.directive(CdkDrag));
    const ancestor = drags.find(node => node.nativeElement === row('Ancestor'));
    expect(ancestor?.injector.get(CdkDrag).disabled).toBe(true);
    fixture.componentRef.setInput('busy', true);
    await settle(fixture);
    expect(studio.firstElementChild?.querySelector('button')).toBe(handle);
    expect(handle?.disabled).toBe(true);
    expect(
      [...host.querySelectorAll<HTMLButtonElement>('bx-drag-handle button')].every(
        button => button.disabled,
      ),
    ).toBe(true);
    expect(drags.find(node => node.nativeElement === studio)?.injector.get(CdkDrag).disabled).toBe(
      true,
    );
    fixture.componentRef.setInput('draggable', false);
    await settle(fixture);
    expect(host.querySelectorAll('bx-drag-handle, .handle-spacer')).toHaveLength(0);
  });
  it('expands three actual levels without navigation and retains a second expanded branch', async () => {
    await render();
    const requested = jest.fn();
    fixture.componentInstance.requested.subscribe(requested);
    await key('Studio', 'ArrowRight');
    expect(row('Studio').getAttribute('aria-expanded')).toBe('true');
    await key('Campaign', 'ArrowRight');
    expect(row('Finals').getAttribute('aria-level')).toBe('4');
    await key('Archive', 'ArrowRight');
    expect(host.textContent).toContain('No subfolders');
    expect(requested).not.toHaveBeenCalled();
    await key('Studio', 'ArrowLeft');
    expect(host.textContent).not.toContain('Finals');
    expect(row('Archive').getAttribute('aria-expanded')).toBeNull();
    await key('Studio', 'ArrowRight');
    expect(row('Campaign').getAttribute('aria-expanded')).toBe('true');
    expect(row('Finals').getAttribute('aria-label')).toBe('Finals');
    await key('Finals', 'Enter');
    expect(requested).toHaveBeenCalledWith('Finals');
    expect(api.folders).toHaveBeenCalledTimes(4);
    expect(
      api.folders.mock.calls.every(([q]: [MediaQuery]) => q.scope === 'folder' && q.limit === 20),
    ).toBe(true);
  });
  it.each([
    { move: 'none', fail: false },
    { move: 'outside', fail: false },
    { move: 'row', fail: false },
    { move: 'footer', fail: false },
    { move: 'none', fail: true },
  ])(
    'restores focus after a structural refresh unless the operator moved elsewhere (%j)',
    async ({ move, fail }) => {
      await render();
      document.body.append(host);
      await key('Studio', 'ArrowRight');
      row('Studio').focus();
      const pending = new Subject<MediaFolderPage>();
      const childPending = new Subject<MediaFolderPage>();
      api.folders.mockImplementation((q: MediaQuery) =>
        q.folder === 'root' ? pending : childPending,
      );
      fixture.componentRef.setInput('revision', 2);
      await settle(fixture);
      const other = document.createElement('button');
      document.body.append(other);
      if (fail) pending.error(new Error('offline'));
      else {
        pending.next(result([folder('Archive'), folder('Studio')], 1, 2));
        pending.complete();
      }
      await settle(fixture);
      const target =
        move === 'outside'
          ? other
          : move === 'row'
            ? row('Archive')
            : move === 'footer'
              ? host.querySelector<HTMLSelectElement>('[data-branch="root"] select')
              : null;
      if (move !== 'none' && !target) throw new Error(`Missing ${move} focus target`);
      target?.focus();
      childPending.next(result([folder('Campaign', 'Studio')]));
      childPending.complete();
      await settle(fixture);
      expect(document.activeElement).toBe(target ?? row(fail ? 'Files' : 'Studio'));
      host.remove();
      other.remove();
    },
  );
  it('keeps arrow/Home/End focus within the visible tree and goes to a parent on Left', async () => {
    await render();
    await key('Studio', 'ArrowRight');
    await key('Campaign', 'ArrowLeft');
    expect(document.activeElement).toBe(row('Studio'));
    await key('Studio', 'End');
    expect(document.activeElement).toBe(row('Archive'));
    await key('Archive', 'Home');
    expect(document.activeElement).toBe(row('Files'));
  });
  it('isolates named row menus, shares the roving Tab stop and restores Escape to the opener', async () => {
    await render();
    fixture.componentRef.setInput('permissions', ['media.update', 'media.delete']);
    await settle(fixture);
    const requested = jest.fn();
    const action = jest.fn();
    fixture.componentInstance.requested.subscribe(requested);
    fixture.componentInstance.actionRequested.subscribe(action);
    expect(row('Files').querySelector('bx-menu-button')).toBeNull();
    await key('Studio', 'ArrowRight');
    const trigger = row('Campaign').querySelector<HTMLButtonElement>('bx-menu-button .trigger');
    if (!trigger) throw new Error('Missing row menu');
    row('Campaign').focus();
    await settle(fixture);
    expect(trigger.tabIndex).toBe(0);
    expect(
      row('Studio').querySelector<HTMLButtonElement>('bx-menu-button .trigger')?.tabIndex,
    ).toBe(-1);
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle(fixture);
    const items = row('Campaign').querySelectorAll<HTMLButtonElement>('[role=menuitem]');
    expect(document.activeElement).toBe(items[0]);
    items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(items[2]);
    items[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    await settle(fixture);
    items[1]?.click();
    await settle(fixture);
    expect(action).toHaveBeenCalledWith({ id: 'Campaign', action: 'rename' });
    expect(requested).not.toHaveBeenCalled();
    expect(row('Campaign').getAttribute('aria-expanded')).toBe('false');
    await key('Campaign', 'ArrowDown');
    expect(document.activeElement).toBe(row('Archive'));
  });
  it('excludes synthetic rows and shows Delete alone without drag or update permission', async () => {
    api.folders.mockReturnValue(of(result([folder('Studio')], 1, 2)));
    await render();
    fixture.componentRef.setInput('permissions', ['media.delete']);
    await settle(fixture);
    expect(host.querySelectorAll('bx-menu-button')).toHaveLength(1);
    expect(
      [...host.querySelectorAll('[role=menuitem]')].map(item => item.textContent?.trim()),
    ).toEqual(['Delete folder']);
    expect(host.querySelectorAll('bx-drag-handle')).toHaveLength(0);
    const pending = new Subject<MediaFolderPage>();
    api.folders.mockReturnValue(pending);
    fixture.componentRef.setInput('revision', 1);
    await settle(fixture);
    expect(host.textContent).toContain('Loading folders');
    expect(host.querySelectorAll('bx-menu-button')).toHaveLength(0);
    pending.error(new Error('offline'));
    await settle(fixture);
    expect(host.querySelectorAll('bx-menu-button')).toHaveLength(0);
  });
  it('pages only the requested branch, retains footer focus and exposes real errors/retry', async () => {
    api.folders.mockImplementation((q: MediaQuery) =>
      q.folder === 'root' ? of(result([folder('Studio')], 1, 2)) : of(result([])),
    );
    await render();
    const next = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent?.trim() === 'Next',
    );
    api.folders.mockReturnValueOnce(throwError(() => new Error('offline')));
    next?.focus();
    next?.click();
    await settle(fixture);
    expect(api.folders).toHaveBeenLastCalledWith({
      folder: 'root',
      scope: 'folder',
      page: 2,
      limit: 20,
    });
    expect(host.querySelector('bx-pagination .range')).toBeNull();
    expect(host.querySelector('bx-pagination nav')).toBeNull();
    expect(host.textContent).toContain('could not be loaded');
    api.folders.mockReturnValueOnce(of({ ...result([folder('Restored')], 2, 2), total: 21 }));
    [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent?.trim() === 'Retry')
      ?.click();
    await settle(fixture);
    expect(row('Restored').getAttribute('aria-label')).toBe('Restored');
    expect(api.folders).toHaveBeenLastCalledWith({
      folder: 'root',
      scope: 'folder',
      page: 2,
      limit: 20,
    });
  });
  it('invalidates collapsed child pages after a folder mutation without fetching the inventory', async () => {
    await render();
    await key('Studio', 'ArrowRight');
    await key('Studio', 'ArrowLeft');
    api.folders.mockImplementation((q: MediaQuery) =>
      of(result(q.folder === 'root' ? [folder('Studio')] : [folder('Revised', 'Studio')])),
    );
    fixture.componentRef.setInput('revision', 1);
    await settle(fixture);
    expect(host.textContent).not.toContain('Revised');
    await key('Studio', 'ArrowRight');
    expect(row('Revised').getAttribute('aria-level')).toBe('3');
    expect(host.textContent).not.toContain('Campaign');
    expect(api.folders).toHaveBeenLastCalledWith({
      folder: 'Studio',
      scope: 'folder',
      page: 1,
      limit: 20,
    });
  });
  it('ignores an older branch response after a real revision refresh', async () => {
    const old = new Subject<MediaFolderPage>();
    api.folders.mockReturnValueOnce(old);
    await render();
    expect(host.textContent).toContain('Loading');
    api.folders.mockReturnValueOnce(of(result([folder('Current')])));
    fixture.componentRef.setInput('revision', 1);
    await settle(fixture);
    old.next(result([folder('Obsolete')]));
    old.complete();
    await settle(fixture);
    expect(row('Current').getAttribute('aria-label')).toBe('Current');
    expect(host.textContent).not.toContain('Obsolete');
  });
});

it.each([0, 1, 20, 30, 101])(
  'uses server total %s for the branch footer threshold',
  async total => {
    api.folders.mockReturnValue(
      of({ ...result(total ? [folder('Studio')] : []), total, pages: Math.ceil(total / 96) }),
    );
    await render();
    TestBed.inject(MediaPreferences).writeFolderPageSize('one', 96);
    fixture.componentRef.setInput('userId', 'one');
    await settle(fixture);
    expect(host.querySelectorAll('bx-pagination')).toHaveLength(total > 20 ? 1 : 0);
    if (total > 20) {
      expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('96');
      expect(host.querySelector('bx-pagination .range')?.textContent).toContain(String(total));
      expect(host.querySelectorAll('bx-pagination nav')).toHaveLength(total > 96 ? 1 : 0);
    }
  },
);

it('resets every branch on shared size changes, preserves the selected path and fences old collapsed reads', async () => {
  document.defaultView?.localStorage.clear();
  api.folders.mockImplementation((q: MediaQuery) =>
    of({
      ...result(q.folder === 'root' ? [folder('Studio'), folder('Archive')] : [folder('Campaign')]),
      total: 101,
      page: q.page ?? 1,
      pages: Math.ceil(101 / (q.limit ?? 20)),
    }),
  );
  await render();
  const preferences = TestBed.inject(MediaPreferences);
  fixture.componentRef.setInput('userId', 'one');
  fixture.componentRef.setInput('selectedId', 'Campaign');
  fixture.componentRef.setInput('current', {
    ...folder('Campaign'),
    breadcrumbs: [
      { id: 'Studio', name: 'Studio' },
      { id: 'Campaign', name: 'Campaign' },
    ],
  });
  await settle(fixture);
  await key('Archive', 'ArrowRight');
  const next = host.querySelector<HTMLButtonElement>('[data-branch="Studio"] li:last-child button');
  next?.click();
  await settle(fixture);
  expect(api.folders).toHaveBeenLastCalledWith(
    expect.objectContaining({ folder: 'Studio', page: 2 }),
  );
  const stale = new Subject<MediaFolderPage>();
  api.folders.mockReturnValueOnce(stale);
  host.querySelector<HTMLButtonElement>('[data-branch="Studio"] li:last-child button')?.click();
  await settle(fixture);
  await key('Archive', 'ArrowLeft');
  api.folders.mockImplementation((q: MediaQuery) =>
    of({
      ...result(q.folder === 'root' ? [folder('Studio'), folder('Archive')] : []),
      total: 101,
      page: q.page ?? 1,
      pages: Math.ceil(101 / (q.limit ?? 20)),
    }),
  );
  const size = host.querySelector<HTMLSelectElement>('[data-branch="root"] select');
  size?.focus();
  preferences.writeFolderPageSize('one', 48);
  api.folders.mockClear();
  await settle(fixture);
  expect(document.activeElement).toBe(size);
  expect(row('Studio').getAttribute('aria-expanded')).toBe('true');
  expect(row('Campaign').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('[data-branch="Studio"] .range')?.textContent).toContain('1–48 of 101');
  expect(api.folders.mock.calls.map(([q]: [MediaQuery]) => [q.folder, q.page, q.limit])).toEqual([
    ['root', 1, 48],
    ['Studio', 1, 48],
  ]);
  stale.next(result([folder('Obsolete')]));
  stale.complete();
  await settle(fixture);
  expect(host.textContent).not.toContain('Obsolete');
  await key('Archive', 'ArrowRight');
  expect(api.folders).toHaveBeenLastCalledWith(
    expect.objectContaining({ folder: 'Archive', page: 1, limit: 48 }),
  );
  const pending = new Subject<MediaFolderPage>();
  api.folders.mockReturnValueOnce(pending);
  fixture.componentRef.setInput('revision', 2);
  await settle(fixture);
  fixture.componentRef.setInput('userId', 'two');
  await settle(fixture);
  pending.next(result([folder('Foreign')]));
  pending.complete();
  await settle(fixture);
  expect(host.textContent).not.toContain('Foreign');
  expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 20 }));
});

it.each([
  { first: 'root', kept: false },
  { first: 'Studio', kept: false },
  { first: 'root', kept: true },
  { first: 'Studio', kept: true },
])(
  'refocuses the nested page size once the reloaded tree has rendered its footer (%j)',
  async ({ first, kept }) => {
    api.folders.mockReset();
    document.defaultView?.localStorage.clear();
    const studio = { ...result([folder('Campaign', 'Studio')]), total: 61, pages: 4 };
    api.folders.mockImplementation((q: MediaQuery) =>
      of(q.folder === 'root' ? result([folder('Studio')]) : studio),
    );
    await render();
    document.body.append(host);
    // Without a selected path the Studio row, its footer and the select vanish while root reloads.
    if (kept)
      fixture.componentRef.setInput('current', {
        ...folder('Campaign', 'Studio'),
        breadcrumbs: [
          { id: 'Studio', name: 'Studio' },
          { id: 'Campaign', name: 'Campaign' },
        ],
      });
    else await key('Studio', 'ArrowRight');
    await settle(fixture);
    const size = host.querySelector<HTMLSelectElement>('[data-branch="Studio"] select');
    if (!size) throw new Error('Missing nested branch page size');
    const pending = {
      root: new Subject<MediaFolderPage>(),
      Studio: new Subject<MediaFolderPage>(),
    };
    api.folders.mockImplementation(
      (q: MediaQuery) => pending[q.folder === 'root' ? 'root' : 'Studio'],
    );
    size.focus();
    size.value = '48';
    size.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(size.isConnected).toBe(kept);
    if (kept) {
      expect(size.disabled).toBe(true);
      // Simulate the browser dropping focus from the disabled select: JSDOM keeps it.
      size.disabled = false;
      size.blur();
      size.disabled = true;
    }
    expect(document.activeElement).toBe(document.body);
    const replies = {
      root: result([folder('Studio')]),
      Studio: { ...result([folder('Campaign', 'Studio')]), total: 61, pages: 2 },
    };
    for (const id of first === 'root'
      ? (['root', 'Studio'] as const)
      : (['Studio', 'root'] as const)) {
      pending[id].next(replies[id]);
      pending[id].complete();
      await settle(fixture);
    }
    const select = host.querySelector<HTMLSelectElement>('[data-branch="Studio"] select');
    expect(select === size).toBe(kept);
    expect(select?.value).toBe('48');
    expect(document.activeElement).toBe(select);
    host.remove();
  },
);

it('recovers a vanished branch page once', async () => {
  api.folders.mockReset();
  document.defaultView?.localStorage.clear();
  api.folders
    .mockReturnValueOnce(of({ ...result([folder('Studio')]), total: 61, pages: 4 }))
    .mockReturnValueOnce(of({ ...result([]), page: 2, total: 1, pages: 1 }))
    .mockReturnValue(of(result([folder('Remaining')])));
  await render();
  const next = host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
  next?.focus();
  next?.click();
  await settle(fixture);
  expect(document.activeElement).toBe(row('Remaining'));
  expect(api.folders.mock.calls.map(([q]: [MediaQuery]) => q.page)).toEqual([1, 2, 1]);
  expect(row('Remaining').getAttribute('aria-label')).toBe('Remaining');
  expect(host.querySelector('bx-pagination')).toBeNull();
});

it.each([false, true])(
  'restores the same branch page control without taking another footer focus (outside=%s)',
  async outside => {
    api.folders.mockReset();
    api.folders.mockImplementation((q: MediaQuery) =>
      of({
        ...result(q.folder === 'root' ? [folder('Studio')] : [folder('Campaign')]),
        total: 101,
        page: q.page ?? 1,
        pages: 6,
      }),
    );
    await render();
    await key('Studio', 'ArrowRight');
    const next = host.querySelector<HTMLButtonElement>(
      '[data-branch="Studio"] li:last-child button',
    );
    const other = host.querySelector<HTMLSelectElement>('[data-branch="root"] select');
    const pending = new Subject<MediaFolderPage>();
    api.folders.mockReturnValueOnce(pending);
    next?.focus();
    next?.click();
    await settle(fixture);
    if (outside) other?.focus();
    pending.next({ ...result([folder('Second')]), total: 101, page: 2, pages: 6 });
    pending.complete();
    await settle(fixture);
    expect(document.activeElement).toBe(
      outside ? other : host.querySelector('[data-branch="Studio"] li:last-child button'),
    );
    expect(api.folders).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'Studio', page: 2, limit: 20 }),
    );
  },
);
