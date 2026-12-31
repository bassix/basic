import { CdkDrag } from '@angular/cdk/drag-drop';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import {
  ApiError,
  HttpMediaAdminApi,
  MeApi,
  MediaAdminApi,
  type MediaFolderDelete,
  type MediaFolderDeletion,
  type MediaFolderPage,
  type MediaQuery,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { type Pagination, ToastService } from '@basic/components';
import { AdminSession, adminAuthInterceptor } from '@basic/contexts/accounts/admin/auth';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { MediaFolders } from './media-folders';
import { MediaPreferences } from './media-preferences';

const folder = {
  id: 'folder',
  name: 'Campaign',
  parentId: null,
  version: 2,
  revision: 7,
  createdAt: '',
  breadcrumbs: [{ id: 'folder', name: 'Campaign' }],
};
const api = {
  folders: jest.fn(),
  folder: jest.fn(),
  createFolder: jest.fn(),
  renameFolder: jest.fn(),
  folderDeletionPreview: jest.fn(),
  removeFolder: jest.fn<Observable<MediaFolderDeletion | void>, [string, MediaFolderDelete]>(),
  moveFolder: jest.fn(),
};
let fixture: ComponentFixture<MediaFolders>;
let host: HTMLElement;
function button(text: string): HTMLButtonElement {
  const found = [
    ...host.querySelectorAll<HTMLButtonElement>('dialog[open] button'),
    ...host.querySelectorAll<HTMLButtonElement>('button'),
  ].find(button => button.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button ${text}`);
  found.closest('bx-menu-button')?.querySelector<HTMLButtonElement>('.trigger')?.click();
  return found;
}
const emptyPreview = {
  folderCount: 1,
  assetCount: 0,
  usedCount: 0,
  trashedCount: 0,
  contentRevision: 'a'.repeat(64),
};
async function render(tree = false): Promise<void> {
  if (!api.folderDeletionPreview.getMockImplementation())
    api.folderDeletionPreview.mockReturnValue(of(emptyPreview));
  TestBed.configureTestingModule({
    imports: [MediaFolders],
    providers: [provideCoreTexts(), { provide: MediaAdminApi, useValue: api }],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaFolders);
  fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
  fixture.componentRef.setInput('tree', tree);
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
}
async function name(value: string): Promise<void> {
  const field = host.querySelector<HTMLInputElement>('dialog input');
  if (!field) throw new Error('Missing folder name');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
}
describe('media folders', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    for (const method of Object.values(api)) method.mockReset();
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
    api.folder.mockReturnValue(of(folder));
    api.createFolder.mockReturnValue(of(folder));
    api.renameFolder.mockReturnValue(of(folder));
    api.folderDeletionPreview.mockReturnValue(of(emptyPreview));
  });
  it('keeps a full long flat-folder label as text in its navigation button in a picker', async () => {
    const name = 'W'.repeat(60);
    api.folders.mockReturnValue(of({ items: [{ ...folder, name }], total: 1, page: 1, pages: 1 }));
    await render();
    fixture.componentRef.setInput('manage', false);
    fixture.componentRef.setInput('controlled', true);
    await settle(fixture);
    const requested = jest.fn();
    fixture.componentInstance.requested.subscribe(requested);
    const label = host.querySelector('.folder-result .folder-label');
    const control = label?.closest('button');

    expect(label?.textContent).toBe(name);
    expect(control?.textContent?.trim()).toBe(name);
    expect(host.querySelector('.folders bx-menu-button')).toBeNull();
    control?.click();
    await settle(fixture);
    expect(requested).toHaveBeenCalledWith(folder.id);
  });
  it.each([
    { manage: false, permissions: FAKE_ADMIN.permissions },
    { manage: true, permissions: ['media.read'] },
    { manage: true, permissions: ['media.read', 'media.delete'] },
  ])('omits handle columns in destination/picker or read-only trees (%j)', async inputs => {
    await render(true);
    fixture.componentRef.setInput('manage', inputs.manage);
    fixture.componentRef.setInput('permissions', inputs.permissions);
    await settle(fixture);
    expect(host.querySelectorAll('bx-drag-handle, .handle-spacer')).toHaveLength(0);
    expect(
      fixture.debugElement
        .queryAll(By.directive(CdkDrag))
        .every(node => node.injector.get(CdkDrag).disabled),
    ).toBe(true);
  });
  it('passes a handle drop through the revision request and reserves its column until server confirmation', async () => {
    const pending = new Subject<typeof folder>();
    api.moveFolder.mockReturnValue(pending);
    await render(true);
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    const rows = fixture.debugElement.queryAll(By.directive(CdkDrag));
    const source = rows.find(node => node.attributes['data-folder-id'] === folder.id);
    const root = host.querySelector<HTMLElement>('[data-folder-id="root"]');
    if (!source || !root) throw new Error('Missing drag rows');
    const bounds = jest
      .spyOn(root, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 200, 44));
    const previous = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [root],
    });
    try {
      const drag = source.injector.get(CdkDrag);
      const reset = jest.spyOn(drag, 'reset');
      const sourceRow = source.nativeElement as HTMLElement;
      const handle = sourceRow.querySelector<HTMLButtonElement>('bx-drag-handle button');
      if (!handle) throw new Error('Missing shared handle');
      source.triggerEventHandler('cdkDragMoved', {
        source: drag,
        pointerPosition: { x: 100, y: 22 },
      });
      fixture.detectChanges();
      expect(root.getAttribute('data-row-state')).toBe('drop-target');
      source.triggerEventHandler('cdkDragEnded', { source: drag });
      await settle(fixture);
      expect(reset).toHaveBeenCalledTimes(1);
      expect(api.moveFolder).toHaveBeenCalledWith(folder.id, {
        revision: 7,
        targetId: null,
        position: 'inside',
      });
      expect(changed).not.toHaveBeenCalled();
      expect(handle.disabled).toBe(true);
      expect(sourceRow.firstElementChild?.querySelector('button')).toBe(handle);
      expect(host.querySelectorAll('.handle-spacer')).toHaveLength(1);
      expect(drag.disabled).toBe(true);
      pending.next({ ...folder, revision: 8 });
      pending.complete();
      await settle(fixture);
      // The confirmed revision starts a fresh branch read during the preceding render.
      await settle(fixture);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(host.querySelector<HTMLButtonElement>('bx-drag-handle button')?.disabled).toBe(false);
    } finally {
      bounds.mockRestore();
      if (previous) Object.defineProperty(document, 'elementsFromPoint', previous);
      else Reflect.deleteProperty(document, 'elementsFromPoint');
    }
  });
  it('keeps expanded branches mounted while bounded global search shows actual parent context', async () => {
    const child = {
      ...folder,
      id: 'summer',
      parentId: folder.id,
      name: 'Summer',
      breadcrumbs: [...folder.breadcrumbs, { id: 'summer', name: 'Summer' }],
    };
    api.folders.mockImplementation((query: MediaQuery) =>
      of({
        items: query.scope === 'all' || query.folder === folder.id ? [child] : [folder],
        total: 1,
        page: 1,
        pages: 1,
      }),
    );
    await render(true);
    host.querySelector<HTMLButtonElement>('[aria-label="Expand Campaign"]')?.click();
    await settle(fixture);
    const tree = host.querySelector('bx-media-folder-tree');
    expect(
      tree?.querySelector('[aria-label="Campaign"][role=treeitem]')?.getAttribute('aria-expanded'),
    ).toBe('true');
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('Missing folder search');
    search.value = 'Summer';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('.folders .folder-path')?.textContent).toContain('Files / Campaign');
    expect(api.folders).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: 'all', q: 'Summer', limit: 20 }),
    );
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('bx-media-folder-tree')).toBe(tree);
    expect(
      tree?.querySelector('[aria-label="Campaign"][role=treeitem]')?.getAttribute('aria-expanded'),
    ).toBe('true');
    expect(tree?.textContent).toContain('Summer');
  });
  it('explains an empty folder search and clears it back to the preserved tree', async () => {
    api.folders.mockImplementation((query: MediaQuery) =>
      of({ items: query.q ? [] : [folder], total: query.q ? 0 : 1, page: 1, pages: 1 }),
    );
    await render(true);
    const tree = host.querySelector('bx-media-folder-tree');
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('Missing folder search');
    search.value = 'not found';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('[role=status]')?.textContent).toBe('No folders match this search.');
    button('Clear search').click();
    await settle(fixture);
    expect(search.value).toBe('');
    expect(host.querySelector('bx-media-folder-tree')).toBe(tree);
    expect(tree?.parentElement?.hidden).toBe(false);
    expect(tree?.textContent).toContain('Campaign');
  });
  it('keeps a newer search while controlled navigation commits and clears it on unrelated navigation', async () => {
    await render(true);
    fixture.componentRef.setInput('controlled', true);
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('Missing folder search');
    await settle(fixture);
    button('Campaign').click();
    search.value = 'Summer';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    fixture.componentRef.setInput('folderId', folder.id);
    await settle(fixture);
    expect(search.value).toBe('Summer');
    expect(api.folders).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'all', q: 'Summer' }),
    );
    fixture.componentRef.setInput('folderId', null);
    await settle(fixture);
    expect(search.value).toBe('');
  });
  it('creates a folder in the current destination and keeps explicit navigation scope', async () => {
    await render();
    button('Campaign').click();
    await settle(fixture);
    button('Create folder').click();
    await settle(fixture);
    await name('Summer');
    button('Save').click();
    await settle(fixture);
    expect(api.createFolder).toHaveBeenCalledWith('Summer', folder.id);
    expect(api.folders).toHaveBeenCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'folder' }),
    );
    expect(host.querySelector('.breadcrumbs')?.textContent).toContain('Campaign');
    expect(TestBed.inject(ToastService).toasts()).toEqual([
      expect.objectContaining({ message: 'Folder created.', snackbar: true }),
    ]);
    expect(host.textContent).not.toContain('Image details saved.');
  });
  it('reports folder renaming without image feedback', async () => {
    await render();
    button('Rename folder').click();
    await settle(fixture);
    await name('Summer');
    button('Save').click();
    await settle(fixture);
    expect(api.renameFolder).toHaveBeenCalledWith(folder.id, 2, 'Summer');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Folder renamed.');
  });
  it('keeps the destination after a stale move, reloads its revision and waits for server confirmation', async () => {
    const target = {
      ...folder,
      id: 'archive',
      name: 'Archive',
      breadcrumbs: [{ id: 'archive', name: 'Archive' }],
    };
    const pending = new Subject<typeof folder>();
    api.folder.mockImplementation((id: string) => of(id === target.id ? target : folder));
    api.folders.mockReturnValue(
      of({ items: [folder, target], total: 2, page: 1, pages: 1, revision: 7 }),
    );
    api.moveFolder
      .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })))
      .mockReturnValue(pending);
    await render(true);
    fixture.componentRef.setInput('folderId', folder.id);
    await settle(fixture);
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    await fixture.componentInstance.folderAction('move');
    await settle(fixture);
    host.querySelector<HTMLButtonElement>('dialog[open] button[aria-label="Archive"]')?.click();
    await settle(fixture);
    const position = host.querySelector<HTMLSelectElement>('dialog[open] select');
    if (!position) throw new Error('Missing move position');
    position.value = 'before';
    position.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    button('Move').click();
    await settle(fixture);
    expect(api.moveFolder).toHaveBeenLastCalledWith(folder.id, {
      revision: 7,
      targetId: target.id,
      position: 'before',
    });
    expect(host.querySelector('dialog[open] bx-alert')).not.toBeNull();
    expect(changed).not.toHaveBeenCalled();
    api.folder.mockImplementation((id: string) =>
      of(id === target.id ? { ...target, revision: 8 } : { ...folder, revision: 8 }),
    );
    button('Reload latest version').click();
    await settle(fixture);
    expect(position.value).toBe('before');
    expect(host.querySelector('dialog[open] .folder-path')?.textContent).toContain('Archive');
    changed.mockClear();
    button('Move').click();
    await settle(fixture);
    expect(api.moveFolder).toHaveBeenLastCalledWith(folder.id, {
      revision: 8,
      targetId: target.id,
      position: 'before',
    });
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    expect(changed).not.toHaveBeenCalled();
    pending.next({ ...folder, revision: 9 });
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.folderId()).toBe(folder.id);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Folder moved.');
  });
  it('refreshes the tree and reports a pending move after selection changes', async () => {
    const pending = new Subject<typeof folder>();
    api.moveFolder.mockReturnValue(pending);
    await render(true);
    fixture.componentRef.setInput('folderId', folder.id);
    await settle(fixture);
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    await fixture.componentInstance.folderAction('move');
    await settle(fixture);
    button('Move').click();
    await settle(fixture);
    expect(api.moveFolder).toHaveBeenCalledWith(folder.id, {
      revision: 7,
      targetId: null,
      position: 'inside',
    });
    fixture.componentRef.setInput('folderId', null);
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(pending.observed).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    api.folders.mockClear();
    pending.next({ ...folder, revision: 8 });
    pending.complete();
    await settle(fixture);
    expect(api.folders).toHaveBeenCalled();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Folder moved.');
    expect(fixture.componentInstance.folderId()).toBeNull();
    expect(host.querySelector('dialog[open]')).toBeNull();
  });
  it('reports empty folder deletion', async () => {
    api.removeFolder.mockReturnValue(of(undefined));
    await render();
    button('Delete folder').click();
    await settle(fixture);
    button('Delete folder').click();
    await settle(fixture);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Folder deleted.');
  });
  it('names folder action targets and shows each action once when search returns the current folder', async () => {
    await render();
    expect(host.querySelector('bx-menu-button .label')?.textContent).toBe('Actions for Campaign');
    button('Campaign').click();
    await settle(fixture);
    const search = host.querySelector<HTMLInputElement>('input[type="search"]');
    if (!search) throw new Error('Missing folder search');
    search.value = 'Campaign';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    expect(api.folders).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'Campaign', scope: 'all' }),
    );
    expect(host.querySelectorAll('bx-menu-button[icon=more_vert]')).toHaveLength(1);
    expect(
      [...host.querySelectorAll('[role=menuitem]')].map(item => item.textContent?.trim()),
    ).toEqual(['Move folder…', 'Rename folder', 'Delete folder']);
    expect(host.querySelector('[role="group"][aria-label="Campaign"]')).toBeNull();
    await fixture.componentInstance.folderAction('rename');
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Rename folder');
  });
  it('preserves the new name on sibling conflict and uses the expected version', async () => {
    api.renameFolder.mockReturnValue(
      throwError(() => new ApiError(409, { code: 'name_conflict' })),
    );
    await render();
    button('Rename folder').click();
    await settle(fixture);
    await name('Taken');
    button('Save').click();
    await settle(fixture);
    expect(api.renameFolder).toHaveBeenCalledWith(folder.id, 2, 'Taken');
    expect(host.querySelector<HTMLInputElement>('dialog input')?.value).toBe('Taken');
    expect(host.textContent).toContain('A folder with this name already exists here.');
  });
  it('says only what is wrong with the name after a limited save', async () => {
    api.renameFolder.mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 125 })));
    await render();
    button('Rename folder').click();
    await settle(fixture);
    await name('New name');
    button('Save').click();
    await settle(fixture);
    expect(host.querySelectorAll('dialog[open] bx-alert')).toHaveLength(1);
    expect(host.querySelector('dialog[open] bx-rate-limit-notice')).not.toBeNull();
    await name('');
    button('Save').click();
    await settle(fixture);
    expect(api.renameFolder).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll('dialog[open] bx-alert')).toHaveLength(1);
    expect(host.querySelector('dialog[open] bx-rate-limit-notice')).toBeNull();
  });
  it('explains invalid names without sending a request', async () => {
    await render();
    button('Create folder').click();
    await settle(fixture);
    await name(' '.repeat(3));
    button('Save').click();
    await settle(fixture);
    expect(api.createFolder).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Enter a folder name with 1–100 characters.');
  });
  it('loads recursive counts before enabling one danger confirmation and shows permitted usages', async () => {
    await render();
    const pending = new Subject<
      typeof emptyPreview & {
        assets?: { id: string; items: { id: string; label: string; href: string }[] }[];
      }
    >();
    api.folderDeletionPreview.mockReturnValueOnce(pending);
    api.removeFolder.mockReturnValueOnce(
      of({
        folderCount: 3,
        assetCount: 48,
        usedCount: 5,
        trashedCount: 1,
      }),
    );
    button('Delete folder').click();
    await settle(fixture);
    expect(button('Delete folder').disabled).toBe(true);
    expect(host.querySelector('dialog[open] [role=status]')?.textContent).toBe(
      'Counting folder contents…',
    );
    expect(host.querySelector('dialog[open] .cancel-folder-delete button')).toBe(
      document.activeElement,
    );
    pending.next({
      ...emptyPreview,
      folderCount: 3,
      assetCount: 48,
      usedCount: 5,
      trashedCount: 1,
      assets: [
        { id: 'file', items: [{ id: 'post', label: 'Published post', href: '/admin/blog/post' }] },
      ],
    });
    pending.complete();
    await settle(fixture);
    const dialog = host.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('3 folders are removed.');
    expect(dialog?.textContent).toContain('48 files move to the trash.');
    expect(dialog?.textContent).toContain('5 of them are used in content');
    expect(dialog?.textContent).toContain('1 file of this folder is already in the trash');
    expect(dialog?.querySelector('.usages a')?.getAttribute('href')).toBe('/admin/blog/post');
    expect(dialog?.querySelector('.usages a span')?.textContent).toBe('Published post');
    expect(dialog?.querySelectorAll('.usages a bx-icon')).toHaveLength(2);
    expect(button('Delete folder').disabled).toBe(false);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    button('Delete folder').click();
    await settle(fixture);
    expect(api.removeFolder).toHaveBeenLastCalledWith(folder.id, {
      version: 2,
      recursive: true,
      confirm: true,
      contentRevision: 'a'.repeat(64),
    });
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Folder "Campaign" deleted: 3 folders removed, 48 files moved to the trash.',
    );
  });
  it('reads dialog numbers first and prompts only when confirming, with a single retry', async () => {
    TestBed.configureTestingModule({
      imports: [MediaFolders],
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        provideHttpClient(withInterceptors([adminAuthInterceptor])),
        provideHttpClientTesting(),
        { provide: MediaAdminApi, useClass: HttpMediaAdminApi },
        { provide: AdminSession, useValue: { generation: () => 0 } },
        { provide: MeApi, useValue: { confirmPassword: () => of(undefined) } },
      ],
    });
    await useLanguage();
    fixture = TestBed.createComponent(MediaFolders);
    fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
    host = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    const prompt = TestBed.inject(PasswordConfirmation);
    const requestPrompt = jest.spyOn(prompt, 'request');
    const tick = async (): Promise<void> => {
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
    };
    fixture.detectChanges();
    http
      .expectOne(request => request.url === '/api/admin/media-folders')
      .flush({
        items: [folder],
        total: 1,
        page: 1,
        pages: 1,
      });
    await tick();
    button('Delete folder').click();
    fixture.detectChanges();
    const preview = http.expectOne('/api/admin/media-folders/folder/deletion-preview?version=2');
    expect(preview.request.method).toBe('GET');
    expect(prompt.open()).toBe(false);
    preview.flush({ ...emptyPreview, assetCount: 4 });
    await tick();
    expect(host.querySelector('dialog[open]')?.textContent).toContain('4 files move to the trash.');
    expect(requestPrompt).not.toHaveBeenCalled();
    button('Delete folder').click();
    fixture.detectChanges();
    const isDeletion = (request: { url: string; method: string }): boolean =>
      request.url === '/api/admin/media-folders/folder' && request.method === 'DELETE';
    http
      .expectOne(isDeletion)
      .flush({ code: 'password_confirmation_required' }, { status: 403, statusText: 'Forbidden' });
    await tick();
    expect(prompt.open()).toBe(true);
    expect(requestPrompt).toHaveBeenCalledTimes(1);
    prompt.password.set('synthetic password');
    await prompt.confirm();
    await Promise.resolve();
    http
      .expectOne(isDeletion)
      .flush({ folderCount: 1, assetCount: 4, usedCount: 0, trashedCount: 0 });
    await tick();
    expect(prompt.open()).toBe(false);
    expect(requestPrompt).toHaveBeenCalledTimes(1);
    expect(host.querySelector('dialog[open]')).toBeNull();
    http
      .match(request => request.method === 'GET')
      .forEach(request =>
        request.flush({
          items: [],
          total: 0,
          page: 1,
          pages: 1,
        }),
      );
    await tick();
    http.verify();
  });
  it('closes a stale confirmation, reports conflict and reloads the tree without retrying the write', async () => {
    api.removeFolder.mockReturnValue(
      throwError(() => new ApiError(409, { code: 'version_conflict' })),
    );
    await render();
    button('Delete folder').click();
    await settle(fixture);
    api.folders.mockClear();
    button('Delete folder').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.textContent).toContain('changed');
    expect(api.folders).toHaveBeenCalledTimes(1);
    expect(api.folderDeletionPreview).toHaveBeenCalledTimes(1);
    expect(api.removeFolder).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });
  it('explains a vanished selected folder and closes the disabled deletion before reloading the tree', async () => {
    await render(true);
    fixture.componentRef.setInput('folderId', folder.id);
    await settle(fixture);
    api.folderDeletionPreview.mockReturnValueOnce(throwError(() => new ApiError(404)));
    await fixture.componentInstance.folderAction('delete', folder.id);
    await settle(fixture);
    const dialog = host.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('This folder no longer exists.');
    expect(dialog?.textContent).not.toContain('Images could not be loaded');
    expect(button('Delete folder').disabled).toBe(true);
    expect(dialog?.textContent).not.toContain('Reload latest version');
    expect(
      [...(dialog?.querySelectorAll<HTMLButtonElement>('[dialog-actions] button') ?? [])]
        .filter(action => !action.disabled)
        .map(action => action.textContent?.trim()),
    ).toEqual(['Reload folders']);
    api.folders.mockClear();
    api.folder.mockClear();
    api.folders.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 1 }));
    button('Reload folders').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(api.folders).toHaveBeenCalled();
    expect(host.querySelector(`[data-folder-id="${folder.id}"]`)).toBeNull();
    expect(fixture.componentInstance.folderId()).toBeNull();
    expect(api.folder).not.toHaveBeenCalled();
    expect(api.folderDeletionPreview).toHaveBeenCalledTimes(1);
    expect(api.removeFolder).not.toHaveBeenCalled();
  });
  it('shows an error and leaves Delete disabled when loading counts fails', async () => {
    await render();
    api.folderDeletionPreview.mockReturnValueOnce(throwError(() => new ApiError(503)));
    button('Delete folder').click();
    await settle(fixture);
    expect(button('Delete folder').disabled).toBe(true);
    expect(host.querySelector('dialog[open] bx-alert')).not.toBeNull();
    button('Cancel').click();
    await settle(fixture);
    expect(api.folderDeletionPreview).toHaveBeenCalledTimes(1);
    expect(api.removeFolder).not.toHaveBeenCalled();
  });
});

describe('folder-local dispatch', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    for (const method of Object.values(api)) method.mockReset();
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
    api.folder.mockImplementation((id: string) => of({ ...folder, id }));
  });
  it.each([null, 'archive'])(
    'navigates from a selected descendant to the surviving parent %s after deleting its ancestor',
    async parentId => {
      const ancestor = { ...folder, parentId };
      const child = {
        ...folder,
        id: 'child',
        name: 'Child',
        parentId: ancestor.id,
        breadcrumbs: [...ancestor.breadcrumbs, { id: 'child', name: 'Child' }],
      };
      const pending = new Subject<MediaFolderDeletion>();
      api.folders.mockReturnValue(of({ items: [ancestor], total: 1, page: 1, pages: 1 }));
      api.folder.mockImplementation((id: string) =>
        of(id === child.id ? child : { ...folder, id }),
      );
      api.removeFolder.mockReturnValue(pending);
      await render(true);
      fixture.componentRef.setInput('folderId', child.id);
      await settle(fixture);
      await fixture.componentInstance.folderAction('delete', ancestor.id);
      await settle(fixture);
      button('Delete folder').click();
      await settle(fixture);
      expect(fixture.componentInstance.folderId()).toBe(child.id);
      api.folder.mockClear();
      pending.next({ ...emptyPreview, folderCount: 2 });
      pending.complete();
      await settle(fixture);
      expect(fixture.componentInstance.folderId()).toBe(parentId);
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(api.folder).not.toHaveBeenCalledWith(child.id);
      if (parentId !== null) expect(api.folder).toHaveBeenCalledWith(parentId);
    },
  );
  it('renames an unselected row using its loaded version and preserves selection on cancellation and rejection', async () => {
    await render(true);
    fixture.componentRef.setInput('folderId', 'selected');
    await settle(fixture);
    const row = host.querySelector<HTMLElement>('[data-folder-id="folder"]');
    const trigger = row?.querySelector<HTMLButtonElement>('bx-menu-button .trigger');
    if (!row || !trigger) throw new Error('Missing folder action');
    trigger.focus();
    trigger.click();
    row.querySelectorAll<HTMLButtonElement>('[role=menuitem]')[1]?.click();
    await settle(fixture);
    expect(host.querySelector<HTMLInputElement>('dialog[open] input')?.value).toBe(folder.name);
    expect(api.folder).toHaveBeenCalledTimes(1); // Only the selected folder, no per-row prefetch.
    host
      .querySelector<HTMLButtonElement>(
        'dialog[open] .close button, dialog[open] bx-icon-button button',
      )
      ?.click();
    await settle(fixture);
    expect(document.activeElement).toBe(trigger);
    expect(api.renameFolder).not.toHaveBeenCalled();
    expect(fixture.componentInstance.folderId()).toBe('selected');
    expect(host.querySelector('[data-folder-id="folder"]')).toBe(row);
    await fixture.componentInstance.folderAction('rename', folder.id);
    await settle(fixture);
    await name('Retained input');
    api.renameFolder.mockReturnValue(
      throwError(() => new ApiError(409, { code: 'version_conflict' })),
    );
    button('Save').click();
    await settle(fixture);
    expect(api.renameFolder).toHaveBeenLastCalledWith(folder.id, folder.version, 'Retained input');
    expect(host.querySelector('[data-folder-id="folder"]')).toBe(row);
    api.folder.mockReturnValue(of({ ...folder, version: 8 }));
    button('Reload latest version').click();
    await settle(fixture);
    expect(host.querySelector<HTMLInputElement>('dialog[open] input')?.value).toBe(
      'Retained input',
    );
    expect(api.renameFolder).toHaveBeenCalledTimes(1);
    button('Save').click();
    await settle(fixture);
    expect(api.renameFolder).toHaveBeenLastCalledWith(folder.id, 8, 'Retained input');
  });
  it('exposes only Delete for a delete-only role, excludes pickers and rechecks authorization at confirmation', async () => {
    await render(true);
    fixture.componentRef.setInput('permissions', ['media.read', 'media.delete']);
    await settle(fixture);
    expect(
      [...host.querySelectorAll('[role=menuitem]')].map(row => row.textContent?.trim()),
    ).toEqual(['Delete folder']);
    expect(host.querySelector('[role=menuitem]')?.classList.contains('delete-folder')).toBe(true);
    await fixture.componentInstance.folderAction('rename', folder.id);
    expect(host.querySelector('dialog[open]')).toBeNull();
    await fixture.componentInstance.folderAction('delete', folder.id);
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    expect(api.folderDeletionPreview).toHaveBeenLastCalledWith(folder.id, 2);
    api.removeFolder.mockClear();
    fixture.componentRef.setInput('permissions', ['media.read']);
    button('Delete folder').click();
    await settle(fixture);
    expect(api.removeFolder).not.toHaveBeenCalled();
    expect(host.querySelector('dialog[open]')).toBeNull();
    fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
    fixture.componentRef.setInput('manage', false);
    await settle(fixture);
    expect(host.querySelectorAll('bx-menu-button')).toHaveLength(0);
    await fixture.componentInstance.folderAction('delete', folder.id);
    expect(api.removeFolder).not.toHaveBeenCalled();
  });
  it('resolves missing metadata with one GET and retains a failed resolution until explicit Reload succeeds', async () => {
    await render(true);
    api.folder.mockReturnValue(throwError(() => new ApiError(503, {})));
    await fixture.componentInstance.folderAction('move', 'missing');
    await settle(fixture);
    expect(host.querySelector('bx-alert')?.textContent).toContain('Folders could not be loaded.');
    await settle(fixture);
    expect(api.folder).toHaveBeenCalledWith('missing');
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('bx-alert')?.textContent).toContain('Reload latest version');
    button('Reload latest version').click();
    await settle(fixture);
    expect(host.querySelector('bx-alert')?.textContent).toContain('Reload latest version');
    api.folder.mockReturnValue(of({ ...folder, id: 'missing', revision: 19 }));
    button('Reload latest version').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Campaign');
    api.moveFolder.mockReturnValue(throwError(() => new ApiError(403, {})));
    button('Move').click();
    await settle(fixture);
    expect(api.moveFolder).toHaveBeenLastCalledWith('missing', {
      revision: 19,
      targetId: null,
      position: 'inside',
    });
    expect(host.querySelector('[data-folder-id="folder"]')?.textContent).toContain('Campaign');
  });
  it.each(['permissions', 'manage', 'userId', 'folderId', 'destroy', 'supersede', 'create'])(
    'ignores metadata after %s changes',
    async change => {
      await render(true);
      const pending = new Subject<typeof folder>();
      api.folder.mockImplementation((id: string) =>
        id === 'missing' ? pending : of({ ...folder, id }),
      );
      const action = fixture.componentInstance.folderAction('rename', 'missing');
      if (change === 'permissions') fixture.componentRef.setInput('permissions', ['media.read']);
      if (change === 'manage') fixture.componentRef.setInput('manage', false);
      if (change === 'userId') fixture.componentRef.setInput('userId', 'another-account');
      if (change === 'folderId') fixture.componentRef.setInput('folderId', 'another-folder');
      if (change === 'destroy') fixture.destroy();
      if (change === 'supersede') await fixture.componentInstance.folderAction('delete', folder.id);
      if (change === 'create') button('Create folder').click();
      if (change !== 'destroy') await settle(fixture);
      expect(pending.observed).toBe(false);
      pending.next({ ...folder, id: 'missing' });
      pending.complete();
      await action;
      if (change !== 'destroy') {
        await settle(fixture);
        expect(host.querySelector('dialog[open]')?.textContent ?? '').not.toContain(
          'Rename folder',
        );
      }
      expect(api.renameFolder).not.toHaveBeenCalled();
      expect(api.removeFolder).not.toHaveBeenCalled();
    },
  );
  it('does not take focus for a late metadata read after the operator moves elsewhere', async () => {
    await render(true);
    const pending = new Subject<typeof folder>();
    api.folder.mockReturnValue(pending);
    const trigger = host.querySelector<HTMLButtonElement>('bx-menu-button .trigger');
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    trigger?.focus();
    const action = fixture.componentInstance.folderAction('rename', 'missing');
    search?.focus();
    pending.next({ ...folder, id: 'missing' });
    pending.complete();
    await action;
    await settle(fixture);
    expect(document.activeElement).toBe(search);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(api.renameFolder).not.toHaveBeenCalled();
  });
  it('renders hostile folder names as text and refuses root and a second mutation while busy', async () => {
    const hostile = { ...folder, name: '<img src=x onerror=alert(1)>' };
    api.folders.mockReturnValue(of({ items: [hostile], total: 1, page: 1, pages: 1 }));
    await render(true);
    expect(host.querySelector('bx-menu-button .label')?.textContent).toBe(
      `Actions for ${hostile.name}`,
    );
    expect(host.querySelector('img')).toBeNull();
    await fixture.componentInstance.folderAction('rename', 'root');
    expect(api.folder).not.toHaveBeenCalled();
    await fixture.componentInstance.folderAction('rename', folder.id);
    await settle(fixture);
    const pending = new Subject<typeof folder>();
    api.renameFolder.mockReturnValue(pending);
    const save = button('Save');
    save.click();
    await settle(fixture);
    await fixture.componentInstance.folderAction('delete', folder.id);
    save.click();
    expect(api.renameFolder).toHaveBeenCalledTimes(1);
    expect(api.removeFolder).not.toHaveBeenCalled();
    pending.next(hostile);
    pending.complete();
    await settle(fixture);
  });
  it.each(['rename', 'delete'] as const)(
    'restores focus by folder identity after %s refreshes the tree',
    async action => {
      await render(true);
      const trigger = host.querySelector<HTMLButtonElement>(
        '[data-folder-id="folder"] bx-menu-button .trigger',
      );
      if (!trigger) throw new Error('Missing menu opener');
      trigger.focus();
      await fixture.componentInstance.folderAction(action, folder.id);
      await settle(fixture);
      const page = {
        items: action === 'rename' ? [{ ...folder, name: 'Renamed' }] : [],
        total: action === 'rename' ? 1 : 0,
        page: 1,
        pages: 1,
      };
      api.folders.mockReturnValue(of(page));
      api.renameFolder.mockReturnValue(of({ ...folder, name: 'Renamed' }));
      api.removeFolder.mockReturnValue(of(undefined));
      button(action === 'rename' ? 'Save' : 'Delete folder').click();
      await settle(fixture);
      await settle(fixture);
      const expected = host.querySelector(
        `[data-folder-id="${action === 'rename' ? folder.id : 'root'}"]`,
      );
      expect(document.activeElement).toBe(expected);
    },
  );
  it('keeps focus outside when the operator leaves a pending rename', async () => {
    await render(true);
    host.querySelector<HTMLButtonElement>('bx-menu-button .trigger')?.focus();
    await fixture.componentInstance.folderAction('rename', folder.id);
    await settle(fixture);
    const pending = new Subject<typeof folder>();
    api.renameFolder.mockReturnValue(pending);
    button('Save').click();
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    search?.focus();
    pending.next(folder);
    pending.complete();
    await settle(fixture);
    await settle(fixture);
    expect(document.activeElement).toBe(search);
  });
  it('retains search and uses its visible control when deletion removes the search opener', async () => {
    await render(true);
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('Missing search');
    search.value = 'Campaign';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    host.querySelector<HTMLButtonElement>('.folders bx-menu-button .trigger')?.focus();
    await fixture.componentInstance.folderAction('delete', folder.id);
    await settle(fixture);
    api.folders.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 1 }));
    api.removeFolder.mockReturnValue(of(undefined));
    button('Delete folder').click();
    await settle(fixture);
    await settle(fixture);
    expect(search.value).toBe('Campaign');
    expect(document.activeElement).toBe(search);
  });
});

it('ignores current-folder actions without permission or in a destination picker', async () => {
  await render();
  fixture.componentRef.setInput('folderId', folder.id);
  fixture.componentRef.setInput('permissions', ['media.read']);
  await settle(fixture);
  for (const action of ['move', 'rename', 'delete'] as const)
    await fixture.componentInstance.folderAction(action);
  await settle(fixture);
  expect(host.querySelector('dialog[open]')).toBeNull();
  fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
  fixture.componentRef.setInput('manage', false);
  await settle(fixture);
  await fixture.componentInstance.folderAction('rename');
  await settle(fixture);
  expect(host.querySelector('dialog[open]')).toBeNull();
});

describe('local folder size and page transitions', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    document.defaultView?.localStorage.clear();
    for (const method of Object.values(api)) method.mockReset();
    api.folder.mockReturnValue(of(folder));
    api.folders.mockImplementation((q: MediaQuery) =>
      of({
        items: [folder],
        total: 101,
        page: q.page ?? 1,
        pages: Math.ceil(101 / (q.limit ?? 20)),
      }),
    );
  });
  it('shares the size with a mounted move tree and destinations, resets to one and restores late identities', async () => {
    document.defaultView?.localStorage.setItem('bx_admin_list_page_size:media-folders:one', '48');
    await render();
    const first = host.querySelector<HTMLSelectElement>('bx-pagination select');
    if (!first) throw new Error('Missing folder size');
    first.value = '24';
    first.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(
      document.defaultView?.localStorage.getItem('bx_admin_list_page_size:media-folders:one'),
    ).toBe('48');
    fixture.componentRef.setInput('userId', 'one');
    fixture.componentRef.setInput('paginationLayout', 'stacked');
    await settle(fixture);
    expect(first.value).toBe('48');
    expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 48, page: 1 }));
    await fixture.componentInstance.folderAction('move', folder.id);
    await settle(fixture);
    const destination = host.querySelector<HTMLSelectElement>('dialog[open] bx-pagination select');
    expect(destination?.value).toBe('48');
    const dialogFooter = fixture.debugElement.query(By.css('dialog[open] bx-pagination'))
      .componentInstance as Pagination;
    expect(dialogFooter.layout()).toBe('measured');
    host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button')?.click();
    await settle(fixture);
    expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 48 }));
    first.focus();
    first.value = '96';
    first.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(first.value).toBe('96');
    expect(document.activeElement).toBe(first);
    expect(destination?.value).toBe('96');
    expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 96 }));
    fixture.componentRef.setInput('userId', 'two');
    await settle(fixture);
    expect(first.value).toBe('20');
    expect(TestBed.inject(MediaPreferences).readFolderPageSize('one')).toBe(96);
    expect(TestBed.inject(MediaPreferences).readPageSize('one')).toBe(20);
  });
  it.each(['size', 'account', 'parent', 'search', 'revision'])(
    'fences a pending collection on %s and hides stale range/navigation while loading',
    async change => {
      await render();
      const old = new Subject<MediaFolderPage>();
      api.folders.mockReturnValueOnce(old);
      host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button')?.click();
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
      expect(host.querySelector('bx-pagination .range')).toBeNull();
      expect(host.querySelector('bx-pagination nav')).toBeNull();
      if (change === 'account') fixture.componentRef.setInput('userId', 'two');
      if (change === 'parent') fixture.componentRef.setInput('folderId', 'other');
      if (change === 'size') {
        // Another mounted folder context changes the shared preference while this page loads.
        fixture.componentRef.setInput('userId', 'one');
        TestBed.inject(MediaPreferences).writeFolderPageSize('one', 48);
      }
      if (change === 'search') {
        const search = host.querySelector<HTMLInputElement>('input[type=search]');
        if (!search) throw new Error('Missing search');
        search.value = 'Current';
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (change === 'revision') {
        api.folders.mockReturnValue(of({ items: [folder], total: 101, page: 2, pages: 6 }));
        await fixture.componentInstance.folderAction('rename', folder.id);
        fixture.detectChanges();
        await new Promise(resolve => setTimeout(resolve));
        fixture.detectChanges();
        api.renameFolder.mockReturnValue(of(folder));
        api.folderDeletionPreview.mockReturnValue(of(emptyPreview));
        button('Save').click();
      }
      await settle(fixture);
      old.next({
        items: [{ ...folder, name: 'Obsolete' }],
        total: 21,
        page: 2,
        pages: 2,
        revision: 1,
      });
      old.complete();
      await settle(fixture);
      expect(host.textContent).not.toContain('Obsolete');
    },
  );
  it('hides stale totals after failure and retries once without taking unrelated focus', async () => {
    await render();
    api.folders.mockReturnValueOnce(throwError(() => new Error('offline')));
    const next = host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
    next?.focus();
    next?.click();
    await settle(fixture);
    expect(host.querySelector('bx-pagination .range')).toBeNull();
    expect(host.querySelector('bx-pagination nav')).toBeNull();
    expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.disabled).toBe(true);
    expect(host.textContent).toContain('Folders could not be loaded.');
    const search = host.querySelector<HTMLInputElement>('input[type=search]');
    search?.focus();
    button('Retry').click();
    await settle(fixture);
    expect(document.activeElement).toBe(search);
    expect(host.querySelector('bx-pagination .range')?.textContent).toContain('21–40 of 101');
    expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  });
  it('recovers a disappearing last page once and keeps the control for one page above twenty', async () => {
    api.folders
      .mockReturnValueOnce(of({ items: [folder], total: 30, page: 1, pages: 2 }))
      .mockReturnValueOnce(of({ items: [], total: 30, page: 2, pages: 2 }));
    await render();
    host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button')?.click();
    await settle(fixture);
    await fixture.componentInstance.folderAction('delete', folder.id);
    await settle(fixture);
    api.removeFolder.mockReturnValue(of(undefined));
    api.folders.mockImplementation((q: MediaQuery) =>
      of({
        items: q.page === 2 ? [] : [folder],
        total: 20,
        page: q.page ?? 1,
        pages: 1,
      }),
    );
    api.folders.mockClear();
    button('Delete folder').click();
    await settle(fixture);
    expect(api.folders.mock.calls.map(([q]: [MediaQuery]) => q.page)).toEqual([2, 1]);
    expect(host.querySelector('bx-pagination')).toBeNull();
    expect(host.querySelectorAll('.folders > li')).toHaveLength(1);
  });
});
