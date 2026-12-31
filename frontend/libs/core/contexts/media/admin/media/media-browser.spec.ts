import { BreakpointObserver } from '@angular/cdk/layout';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import {
  ApiError,
  MediaAdminApi,
  type MediaAsset,
  type MediaBulkEntry,
  type MediaBulkItemsResult,
  type MediaFolder,
  type MediaPage,
  type MediaQuery,
  SiteApi,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_MEDIA } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { BehaviorSubject, of, ReplaySubject, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import {
  activeFilters,
  find,
  perceived,
  plainText,
  removeFilter,
  tabTo,
} from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { IMAGE_WORDS, useLanguage } from '../../../../testing/texts';

import { MediaBrowser } from './media-browser';
import { MediaPreferences } from './media-preferences';
import { MediaUpload } from './media-upload';
import { MediaUploadQueue } from './media-upload-queue';
import { MediaViewer } from './media-viewer';

const api = {
  trashCount: jest.fn(() => of(0)),
  trash: jest.fn(),
  restore: jest.fn(),
  list: jest.fn(),
  get: jest.fn(),
  upload: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
  folders: jest.fn(),
  folder: jest.fn(),
  bulkItems: jest.fn<
    ReturnType<MediaAdminApi['bulkItems']>,
    Parameters<MediaAdminApi['bulkItems']>
  >(),
  usages: jest.fn(),
};
const RELOAD = 'reload';
let fixture: ComponentFixture<MediaBrowser>;
let host: HTMLElement;
const viewport = new BehaviorSubject({ matches: false, breakpoints: {} });
function button(text: string, within: ParentNode = host): HTMLButtonElement {
  const found = [...within.querySelectorAll<HTMLButtonElement>('button')].find(
    item => item.textContent?.trim() === text,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}
async function renderPending(): Promise<void> {
  fixture.detectChanges();
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
}
async function render(
  permissions: readonly string[] = FAKE_ADMIN.permissions,
  choosing = false,
  userId = '',
  pending = false,
): Promise<void> {
  TestBed.configureTestingModule({
    imports: [MediaBrowser],
    providers: [
      provideTransloco({
        config: {
          availableLangs: [...SUPPORTED_LOCALES],
          defaultLang: 'en',
          reRenderOnLangChange: true,
        },
        loader: AdminTranslationLoader,
      }),
      provideRouter([]),
      { provide: BreakpointObserver, useValue: { observe: () => viewport } },
      { provide: MediaAdminApi, useValue: api },
      { provide: AdminSession, useValue: { me: () => null } },
      { provide: SiteApi, useValue: { get: () => of({ defaultLocale: 'en' }) } },
    ],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaBrowser);
  fixture.componentRef.setInput('permissions', permissions);
  fixture.componentRef.setInput('choosing', choosing);
  fixture.componentRef.setInput('userId', userId);
  host = fixture.nativeElement as HTMLElement;
  if (pending) await renderPending();
  else await settle(fixture);
}
function useTimers(): void {
  // Simulate RxJS intervals while settle and Angular render scheduling stay real.
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask', 'requestAnimationFrame'] });
}
async function select(label: string, value: string): Promise<void> {
  const field =
    host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`) ??
    [...host.querySelectorAll<HTMLSelectElement>('select')].find(item =>
      (item.closest('bx-form-field') ?? item.closest('label'))?.textContent?.includes(label),
    );
  if (!field) throw new Error('Missing search control');
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
  await jest.advanceTimersByTimeAsync(220);
  await settle(fixture);
}
function bulkResult(...results: MediaBulkEntry[]): ReturnType<MediaAdminApi['bulkItems']> {
  const count = (status: MediaBulkEntry['status']): number =>
    results.filter(row => row.status === status).length;
  return of({
    results,
    summary: { ok: count('ok'), unchanged: count('unchanged'), failed: count('failed') },
  });
}
describe('shared media browser', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    document.defaultView?.localStorage.clear();
    viewport.next({ matches: false, breakpoints: {} });
    for (const method of Object.values(api)) method.mockReset();
    api.trashCount.mockReturnValue(of(0));
    api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 }));
    api.folders.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 0 }));
    api.usages.mockReturnValue(of({ items: [], revision: 'a'.repeat(64) }));
  });
  afterEach(() => jest.useRealTimers());
  it('switches atomically to all-folder trash with a count, provenance and only lifecycle actions', async () => {
    useTimers();
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    api.trashCount.mockReturnValue(of(21));
    api.list.mockImplementation((query: MediaQuery) =>
      of({
        items: query.trashed
          ? [
              {
                ...first,
                trashed: true,
                variants: [],
                originalUrl: null,
                folderId: 'nested',
                folderPath: [
                  { id: 'parent', name: 'Campaign' },
                  { id: 'nested', name: 'Autumn' },
                ],
              },
              {
                ...first,
                id: 'root-trash',
                trashed: true,
                variants: [],
                folderId: null,
                formerFolderName: '<Removed folder>',
              },
            ]
          : FAKE_MEDIA,
        total: 2,
        page: query.page ?? 1,
        pages: 1,
      }),
    );
    await render();
    expect(host.textContent).toContain('Trash (21)');
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    const requests = api.list.mock.calls.length;
    await select('Library view', 'trash');
    expect(api.list.mock.calls.slice(requests)).toEqual([
      [
        expect.objectContaining({
          trashed: true,
          scope: 'all',
          folder: 'root',
          page: 1,
        }),
      ],
    ]);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    expect(host.querySelector('.folder-path')?.textContent).toContain('Campaign / Autumn');
    expect(host.querySelector('[data-media-id="root-trash"] .folder-path')).toBeNull();
    expect(host.querySelector('[data-media-id="root-trash"]')?.textContent).toContain(
      'Was in: <Removed folder>',
    );
    expect(host.querySelector('[data-media-id="root-trash"] removed')).toBeNull();
    expect(host.querySelector('bx-media-upload')).toBeNull();
    expect(host.querySelector('bx-media-navigator')).toBeNull();
    host.querySelector<HTMLInputElement>('bx-list-select-all input')?.click();
    await settle(fixture);
    expect(
      [...host.querySelectorAll('bx-list-toolbar .action button')].map(row =>
        row.textContent?.trim(),
      ),
    ).toEqual(['Restore', 'Delete permanently']);
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    await select('Library view', 'normal');
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ trashed: false, page: 1 }));
    expect(host.querySelector('bx-media-upload')).not.toBeNull();
  });

  it.each(['nested', 'parent', 'root'])(
    'returns from Trash to %s with the normal filters, sort and display mode',
    async surviving => {
      useTimers();
      const folder = {
        id: 'nested',
        parentId: 'parent',
        name: 'Autumn',
        version: 1,
        revision: 1,
        createdAt: '',
        breadcrumbs: [
          { id: 'parent', name: 'Campaign' },
          { id: 'nested', name: 'Autumn' },
        ],
      };
      api.folder.mockReturnValue(of(folder));
      await render();
      const query: MediaQuery = {
        q: 'mountain',
        folder: 'nested',
        scope: 'subtree',
        sort: 'name',
        order: 'asc',
        released: false,
        page: 1,
        limit: 24,
      };
      fixture.componentRef.setInput('query', query);
      fixture.componentInstance.queryChanged.subscribe(value =>
        fixture.componentRef.setInput('query', value),
      );
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      button('List').click();
      await settle(fixture);
      await select('Library view', 'trash');
      button('Grid').click();
      await settle(fixture);
      const search = host.querySelector<HTMLInputElement>('.search input');
      if (!search) throw new Error('Missing search');
      search.value = 'trash search';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      api.folder.mockImplementation((id: string) =>
        id === surviving ? of({ ...folder, id }) : throwError(() => new ApiError(404)),
      );
      await select('Library view', 'normal');
      expect(api.list).toHaveBeenLastCalledWith({ ...query, folder: surviving, trashed: false });
      expect(button('List').getAttribute('aria-pressed')).toBe('true');
      expect(search.value).toBe('mountain');
    },
  );

  it('names the removed folder and root destination in a single restore confirmation', async () => {
    useTimers();
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: [{ ...item, trashed: true, folderId: null, formerFolderName: '<Gone>' }],
        total: 1,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    await select('Library view', 'trash');
    button('Restore', host.querySelector('.asset') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'returns to the root because its folder ("<Gone>") no longer exists',
    );
    expect(host.querySelector('dialog[open] gone')).toBeNull();
    expect(api.restore).not.toHaveBeenCalled();
  });

  it('names single-file usages, cancels without a mutation, then sends the captured version and usage revision', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    api.usages.mockReturnValue(
      of({
        items: [{ id: 'page', type: 'page', label: 'Permitted page', href: '/admin/pages/page' }],
        revision: 'b'.repeat(64),
      }),
    );
    api.trash.mockReturnValue(of({ id: item.id, version: item.version + 1, trashed: true }));
    await render();
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing tile');
    button('Move to trash', tile).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open] .usages')?.textContent).toContain('Permitted page');
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'Move "Brand banner" to trash?',
    );
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Used in');
    expect(host.querySelector('dialog[open]')?.textContent).not.toContain('1 files');
    expect(host.querySelector('dialog[open]')?.textContent).not.toContain('In a bulk action');
    expect(host.querySelector('dialog[open] .names')?.textContent).toContain('Brand banner');
    button('Cancel', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(api.trash).not.toHaveBeenCalled();
    button('Move to trash', tile).click();
    await settle(fixture);
    button('Confirm', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(api.trash).toHaveBeenCalledWith(item.id, {
      version: item.version,
      confirm: true,
      usageRevision: 'b'.repeat(64),
    });
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.bulkItems).not.toHaveBeenCalled();
  });

  it('keeps bulk trash changed, unchanged and named in-use results distinct', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    const unchanged = { ...item, id: 'already' };
    const used = { ...item, id: 'used', title: { en: 'Used canary' } };
    api.list.mockReturnValue(of({ items: [item, unchanged, used], total: 3, page: 1, pages: 1 }));
    api.bulkItems.mockReturnValue(
      bulkResult(
        { id: item.id, status: 'ok' },
        { id: unchanged.id, status: 'unchanged' },
        { id: used.id, status: 'failed', code: 'in_use' },
      ),
    );
    await render();
    for (const checkbox of host.querySelectorAll<HTMLInputElement>('.asset input'))
      checkbox.click();
    await settle(fixture);
    button('Move to trash', host.querySelector('bx-list-toolbar .bulk') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Move 3 files to the trash?');
    button('Confirm', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'trash',
      items: [
        { id: item.id, version: item.version },
        { id: unchanged.id, version: unchanged.version },
        { id: used.id, version: used.version },
      ],
    });
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      '1 done, 1 unchanged, 1 failed.',
    );
    expect(host.querySelector('dialog[open] .failures')?.textContent).toContain('Used canary');
    expect(host.querySelector('dialog[open] .failures')?.textContent).toContain('Still in use.');
    expect(api.usages).not.toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>('dialog[open] bx-icon-button button')?.click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('bx-list-select-all input'));
  });

  it.each(['restore', 'delete'] as const)(
    'confirms bulk %s only in trash and recovers the empty last page',
    async action => {
      useTimers();
      const item = { ...FAKE_MEDIA[0], trashed: true } as MediaAsset;
      let changed = false;
      api.list.mockImplementation((query: MediaQuery) =>
        of({
          items: query.page === 2 && changed ? [] : [item],
          total: changed ? 20 : 21,
          page: query.page ?? 1,
          pages: changed ? 1 : 2,
        }),
      );
      api.bulkItems.mockImplementation(request => {
        changed = true;
        return bulkResult(...request.items.map(row => ({ id: row.id, status: 'ok' as const })));
      });
      await render();
      await select('Library view', 'trash');
      const next = host.querySelector<HTMLButtonElement>(
        '.collection bx-pagination li:last-child button',
      );
      next?.click();
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ trashed: true, page: 2 }),
      );
      host.querySelector<HTMLInputElement>('.asset input')?.click();
      await settle(fixture);
      const label = action === 'restore' ? 'Restore' : 'Delete permanently';
      button(label, host.querySelector('bx-list-toolbar .bulk') ?? host).click();
      await settle(fixture);
      if (action === 'delete')
        expect(host.querySelector('dialog[open]')?.textContent).toContain('This cannot be undone.');
      button('Cancel', host.querySelector('dialog[open]') ?? host).click();
      await settle(fixture);
      expect(api.bulkItems).not.toHaveBeenCalled();
      button(label, host.querySelector('bx-list-toolbar .bulk') ?? host).click();
      await settle(fixture);
      button('Confirm', host.querySelector('dialog[open]') ?? host).click();
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(api.bulkItems).toHaveBeenCalledWith({
        action,
        items: [{ id: item.id, version: item.version }],
      });
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ trashed: true, page: 1 }),
      );
    },
  );

  it('uses the single restore route and ignores its late result after leaving trash', async () => {
    useTimers();
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    const item = { ...first, trashed: true };
    api.list.mockImplementation((query: MediaQuery) =>
      of({
        items: query.trashed ? [item] : FAKE_MEDIA,
        total: query.trashed ? 1 : 2,
        page: 1,
        pages: 1,
      }),
    );
    const pending = new Subject<{ id: string; version: number; trashed: boolean }>();
    api.restore.mockReturnValue(pending);
    await render();
    await select('Library view', 'trash');
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing tile');
    button('Restore', tile).click();
    await settle(fixture);
    button('Confirm', host.querySelector('dialog[open]') ?? host).click();
    await renderPending();
    expect(api.restore).toHaveBeenCalledWith(item.id, item.version);
    await select('Library view', 'normal');
    const requests = api.list.mock.calls.length;
    const feedback = jest.spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open');
    pending.next({ id: item.id, version: item.version + 1, trashed: false });
    pending.complete();
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(requests);
    expect(feedback).not.toHaveBeenCalled();
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
  });

  it('confirms permanent deletion of one trash row without including other selected rows', async () => {
    useTimers();
    const first = FAKE_MEDIA[0],
      second = FAKE_MEDIA[1];
    if (!first || !second) throw new Error('Missing fixture');
    const items = [
      { ...first, trashed: true },
      { ...second, trashed: true },
    ];
    api.list.mockReturnValue(of({ items, total: 2, page: 1, pages: 1 }));
    api.remove.mockReturnValue(of(undefined));
    await render();
    await select('Library view', 'trash');
    for (const input of host.querySelectorAll<HTMLInputElement>('.asset input')) input.click();
    await settle(fixture);
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing tile');
    button('Delete permanently', tile).click();
    await settle(fixture);
    expect(
      [...host.querySelectorAll('dialog[open] .names li')].map(row => row.textContent?.trim()),
    ).toEqual(['Brand banner']);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('This cannot be undone.');
    button('Confirm', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(api.remove).toHaveBeenCalledWith(first.id, {
      version: first.version,
      confirm: true,
      usageRevision: 'a'.repeat(64),
    });
    expect(api.bulkItems).not.toHaveBeenCalled();
  });

  it('cancels a pending single confirmation on an account change and refuses choosing-mode lifecycle actions', async () => {
    const pending = new Subject<unknown>();
    api.usages.mockReturnValue(pending);
    await render();
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing tile');
    button('Move to trash', tile).click();
    await renderPending();
    fixture.componentRef.setInput('userId', 'another');
    await renderPending();
    pending.next({ items: [], revision: 'a'.repeat(64) });
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    fixture.componentRef.setInput('choosing', true);
    fixture.componentRef.setInput('query', { trashed: true, page: 1, limit: 20 });
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ trashed: false }));
    expect(host.textContent).not.toContain('Delete permanently');
    expect(host.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(host.querySelector('bx-select [value="trash"]')).toBeNull();
    expect(api.trash).not.toHaveBeenCalled();
    expect(api.restore).not.toHaveBeenCalled();
  });

  it('opens the trash viewer with previews, read-only metadata and lifecycle actions', async () => {
    useTimers();
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    const item = { ...first, trashed: true, originalUrl: null };
    api.list.mockReturnValue(of({ items: [item], total: 1, page: 1, pages: 1 }));
    api.get.mockReturnValue(of(item));
    await render();
    await select('Library view', 'trash');
    button('Show details', host.querySelector('.asset') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('bx-media-viewer .viewer-image')?.getAttribute('src')).toBe(
      item.variants[0]?.url,
    );
    const detail = host.querySelector('bx-media-viewer bx-media-detail');
    expect(detail?.textContent).toContain('Restore');
    expect(detail?.textContent).toContain('Delete permanently');
    expect(detail?.textContent).not.toContain('Release preview');
    expect(detail?.querySelector<HTMLInputElement>('input')?.disabled).toBe(true);
    expect(detail?.querySelector('button[type=submit]')).toBeNull();
  });

  it('gates single and bulk trash actions with media.delete and clears a pending restore on permission loss', async () => {
    useTimers();
    const item = { ...FAKE_MEDIA[0], trashed: true } as MediaAsset;
    api.list.mockReturnValue(of({ items: [item], total: 1, page: 1, pages: 1 }));
    await render(['media.read']);
    await select('Library view', 'trash');
    expect(
      [...host.querySelectorAll('.asset .actions bx-button')].map(row => row.textContent?.trim()),
    ).toEqual(['Show details']);
    expect(host.querySelector('bx-list-toolbar[data-bulk], .asset input')).toBeNull();
    fixture.componentRef.setInput('permissions', ['media.read', 'media.delete']);
    await settle(fixture);
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing tile');
    button('Restore', tile).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    fixture.componentRef.setInput('permissions', ['media.read']);
    await settle(fixture);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(api.restore).not.toHaveBeenCalled();
  });

  it('shares folder sizing between navigator, upload and asset-move destinations for the current account', async () => {
    api.folders.mockImplementation((q: MediaQuery) =>
      of({
        items: [],
        total: 101,
        page: q.page ?? 1,
        pages: Math.ceil(101 / (q.limit ?? 20)),
      }),
    );
    await render(FAKE_ADMIN.permissions, false, 'one');
    button('Change destination').click();
    await settle(fixture);
    const uploadSize = host.querySelector<HTMLSelectElement>('dialog[open] bx-pagination select');
    if (!uploadSize) throw new Error('Missing upload folder size');
    uploadSize.value = '48';
    uploadSize.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(TestBed.inject(MediaPreferences).readFolderPageSize('one')).toBe(48);
    expect(
      host.querySelector<HTMLSelectElement>('bx-media-navigator bx-pagination select')?.value,
    ).toBe('48');
    button('Use this folder').click();
    await settle(fixture);
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Move images').click();
    await settle(fixture);
    const moveSize = host.querySelector<HTMLSelectElement>('dialog[open] bx-pagination select');
    expect(moveSize?.value).toBe('48');
    if (!moveSize) throw new Error('Missing move folder size');
    moveSize.value = '96';
    moveSize.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(
      host.querySelector<HTMLSelectElement>('bx-media-navigator bx-pagination select')?.value,
    ).toBe('96');
    expect(TestBed.inject(MediaPreferences).readPageSize('one')).toBe(20);
    fixture.componentRef.setInput('userId', 'two');
    await settle(fixture);
    expect(
      host.querySelector<HTMLSelectElement>('bx-media-navigator bx-pagination select')?.value,
    ).toBe('20');
  });
  it.each([0, 1, 20, 21, 101, 201])(
    'uses the authorized total %s, including zero and one page',
    async total => {
      useTimers();
      const pending = new Subject<MediaPage>();
      api.list.mockReturnValue(pending);
      await render(['media.read'], false, '', true);
      const footer = host.querySelector('bx-pagination');
      const size = footer?.querySelector<HTMLSelectElement>('select');
      if (!size) throw new Error('Missing library page-size control');
      expect(size.labels?.[0]?.querySelector('span')?.textContent?.trim()).toBe('Items per page');
      expect(size.value).toBe('20');
      expect(size.disabled).toBe(true);
      expect(footer?.querySelector('.range')).toBeNull();
      expect(footer?.querySelector('nav')).toBeNull();
      pending.next({
        items: total ? FAKE_MEDIA.slice(0, 1) : [],
        total,
        page: 1,
        pages: Math.ceil(total / 20),
      });
      await renderPending();
      expect(host.querySelector('bx-pagination')).toBe(footer);
      expect(footer?.querySelector('select')).toBe(size);
      expect(size.disabled).toBe(false);
      expect(footer?.querySelector('.range')?.textContent?.trim()).toBe(
        total === 0 ? '0–0 of 0' : `1–${Math.min(total, 20)} of ${total}`,
      );
      expect(footer?.querySelector('nav') !== null).toBe(total > 20);
      expect(
        [...host.querySelectorAll<HTMLOptionElement>('bx-pagination option')].map(
          option => option.value,
        ),
      ).toEqual(['20', '24', '48', '96']);
      expect(host.querySelectorAll('bx-pagination [role=status]')).toHaveLength(1);
      expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }));
    },
  );

  it.each([500, 429])(
    'keeps selection but blocks stale actions during reload and explicit retry after %s',
    async status => {
      useTimers();
      await render();
      const checkbox = host.querySelector<HTMLInputElement>('.asset input');
      if (!checkbox) throw new Error('Missing selection');
      checkbox.click();
      await renderPending();
      const bar = (): Element | null => host.querySelector('bx-list-toolbar .bulk');
      const actions = (): HTMLButtonElement[] => [
        ...(bar()?.querySelectorAll<HTMLButtonElement>('.action button') ?? []),
      ];
      expect(actions()).toHaveLength(4);
      const pageSelection = (): HTMLInputElement | null =>
        host.querySelector<HTMLInputElement>('bx-list-select-all input');
      const pending = new Subject<MediaPage>();
      api.list.mockReturnValue(pending);
      const footer = host.querySelector('bx-pagination');
      fixture.debugElement
        .query(By.directive(MediaUpload))
        .triggerEventHandler('accepted', undefined);
      await renderPending();
      expect(checkbox.disabled).toBe(true);
      expect(host.querySelector('.gallery')?.hasAttribute('inert')).toBe(true);
      expect(pageSelection()?.disabled).toBe(true);
      for (const control of actions()) {
        expect(control.disabled).toBe(true);
        control.click();
      }
      expect(bar()?.querySelector('.count')?.textContent?.trim()).toBe('1 selected');
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(api.bulkItems).not.toHaveBeenCalled();
      expect(footer?.querySelector('.range')).toBeNull();
      expect(footer?.querySelector('nav')).toBeNull();
      pending.error(new ApiError(status, {}));
      await renderPending();
      await jest.advanceTimersByTimeAsync(6000);
      await renderPending();
      expect(api.list).toHaveBeenCalledTimes(2); // Neither 500 nor 429 is retried automatically.
      expect(host.querySelector('bx-error-state')).not.toBeNull();
      expect(host.querySelector('bx-empty-state')).toBeNull();
      expect(host.querySelector('.asset')).toBeNull();
      // The filters are in reach above the error, and the selection waits for the files.
      expect(bar()).toBeNull();
      expect(footer?.querySelector('.range')).toBeNull();
      const retry = new Subject<MediaPage>();
      api.list.mockReturnValue(retry);
      button('Retry').click();
      await renderPending();
      expect(api.list).toHaveBeenCalledTimes(3);
      expect(footer?.querySelector('.range')).toBeNull();
      retry.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
      await renderPending();
      expect(host.querySelector('bx-pagination')).toBe(footer);
      expect(host.querySelector<HTMLInputElement>('.asset input')?.checked).toBe(true);
      expect(host.querySelector('.gallery')?.hasAttribute('inert')).toBe(false);
      expect(pageSelection()?.disabled).toBe(false);
      expect(actions().map(control => control.disabled)).toEqual([false, false, false, false]);
      expect(footer?.querySelector('.range')?.textContent?.trim()).toBe('1–2 of 2');
    },
  );

  it.each([false, true])(
    'adopts an empty result only after reload or explicit retry succeeds (choosing=%s)',
    async choosing => {
      useTimers();
      const empty: MediaPage = { items: [], total: 0, page: 1, pages: 0 };
      api.list.mockReturnValue(of(empty));
      await render(FAKE_ADMIN.permissions, choosing);
      const footer = host.querySelector('bx-pagination');
      expect(host.querySelector('bx-empty-state')).not.toBeNull();
      expect(footer?.querySelector('.range')?.textContent?.trim()).toBe('0–0 of 0');

      const pending = new Subject<MediaPage>();
      api.list.mockReturnValue(pending);
      fixture.debugElement
        .query(By.directive(MediaUpload))
        .triggerEventHandler('accepted', undefined);
      await renderPending();
      expect(host.querySelector('.collection bx-skeleton')).not.toBeNull();
      expect(host.querySelector('bx-empty-state')).toBeNull();
      expect(footer?.querySelector('.range')).toBeNull();
      expect(footer?.querySelector('nav')).toBeNull();

      pending.error(new ApiError(500, {}));
      await renderPending();
      await jest.advanceTimersByTimeAsync(6000);
      await renderPending();
      expect(api.list).toHaveBeenCalledTimes(2);
      expect(host.querySelector('bx-error-state')).not.toBeNull();
      expect(host.querySelector('bx-empty-state')).toBeNull();
      expect(footer?.querySelector('.range')).toBeNull();

      const retry = new Subject<MediaPage>();
      api.list.mockReturnValue(retry);
      button('Retry').click();
      await renderPending();
      expect(api.list).toHaveBeenCalledTimes(3);
      expect(host.querySelector('.collection bx-skeleton')).not.toBeNull();
      expect(host.querySelector('bx-error-state')).toBeNull();
      expect(host.querySelector('bx-empty-state')).toBeNull();
      expect(footer?.querySelector('.range')).toBeNull();
      expect(footer?.querySelector('nav')).toBeNull();

      retry.next(empty);
      await renderPending();
      expect(host.querySelector('bx-pagination')).toBe(footer);
      expect(host.querySelector('bx-empty-state')).not.toBeNull();
      expect(host.querySelector('.collection bx-skeleton')).toBeNull();
      expect(host.querySelector('bx-error-state')).toBeNull();
      expect(footer?.querySelector('.range')?.textContent?.trim()).toBe('0–0 of 0');
    },
  );

  it('drops matching-selection results when the search changes during collection', async () => {
    useTimers();
    api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 21, page: 1, pages: 2 }));
    await render();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await renderPending();
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    button('Select all 21 in this view').click();
    await renderPending();
    const search = host.querySelector<HTMLInputElement>('.search input');
    if (!search) throw new Error('Missing search');
    search.value = 'different';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await renderPending();
    pending.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    pending.complete();
    await renderPending();
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    // The old files stay in sight until the answer to the new search, out of reach.
    expect(host.querySelector('.asset')?.closest('[inert]')).not.toBeNull();
    expect(host.querySelector('bx-pagination .range')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('does not restore matching selection collected before a permission change', async () => {
    api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 21, page: 1, pages: 2 }));
    await render();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValueOnce(pending);
    button('Select all 21 in this view').click();
    await renderPending();
    fixture.componentRef.setInput('permissions', ['media.read']);
    await renderPending();
    pending.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('bx-list-toolbar[data-bulk], .asset input')).toBeNull();
    fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
    await settle(fixture);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    expect(api.bulkItems).not.toHaveBeenCalled();
  });
  it('takes the files off the screen the moment a permission changes and asks again, with the same view', async () => {
    await render();
    expect(host.querySelector('.asset')).not.toBeNull();
    const pending = new Subject<MediaPage>();
    api.list.mockClear().mockReturnValueOnce(pending);
    fixture.componentRef.setInput('permissions', ['media.read']);
    fixture.detectChanges();
    expect(host.querySelector('.asset')).toBeNull();
    await renderPending();
    expect(host.querySelector('.asset')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(1);
    pending.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('.asset')).not.toBeNull();
  });
  it('retains size focus and one range announcement, while a background reload leaves focus alone', async () => {
    useTimers();
    await render(['media.read', 'media.upload']);
    const size = host.querySelector<HTMLSelectElement>('bx-pagination select');
    if (!size) throw new Error('Missing size selector');
    size.focus();
    size.value = '48';
    size.dispatchEvent(new Event('change', { bubbles: true }));
    await renderPending();
    expect(host.querySelector('bx-pagination .range')).toBeNull();
    expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('48');
    await jest.advanceTimersByTimeAsync(220);
    await renderPending();
    expect(document.activeElement).toBe(size);
    expect(host.querySelectorAll('bx-pagination [role=status]')).toHaveLength(1);
    const search = host.querySelector<HTMLInputElement>('.search input');
    search?.focus();
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    fixture.debugElement
      .query(By.directive(MediaUpload))
      .triggerEventHandler('accepted', undefined);
    await renderPending();
    pending.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    await renderPending();
    expect(document.activeElement).toBe(search);
    expect(host.querySelectorAll('bx-pagination [role=status]')).toHaveLength(1);
  });

  it('does not disclose rows or the footer when the server revokes authorization', async () => {
    api.list.mockReturnValue(throwError(() => new ApiError(403, {})));
    await render(['media.read']);
    expect(host.querySelector('.asset')).toBeNull();
    expect(host.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(host.querySelector('bx-pagination')).toBeNull();
    expect(host.querySelector('bx-alert')?.textContent).toContain(
      'You do not have access to media.',
    );
  });

  it('removes rows, counts and footer immediately when read permission is lost, ignoring pending results', async () => {
    const pending = new Subject<MediaPage>();
    await render();
    api.list.mockReturnValue(pending);
    fixture.debugElement
      .query(By.directive(MediaUpload))
      .triggerEventHandler('accepted', undefined);
    await renderPending();
    fixture.componentRef.setInput('permissions', []);
    await renderPending();
    pending.next({ items: FAKE_MEDIA, total: 201, page: 1, pages: 11 });
    await renderPending();
    expect(host.querySelector('.asset')).toBeNull();
    expect(host.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(host.querySelector('bx-pagination')).toBeNull();
    expect(host.textContent).not.toContain('201');
    expect(host.textContent).not.toContain(FAKE_MEDIA[0]?.filename);
  });

  it.each([false, true])(
    'resets the page, retains filters and remembers size, clearing library selection (choosing=%s)',
    async choosing => {
      useTimers();
      const [first, second] = FAKE_MEDIA;
      if (!first || !second) throw new Error('Missing fixtures');
      const oldRows = [
        { ...first, version: 11 },
        { ...second, version: 37 },
      ];
      const newRows = [
        { ...first, version: 12 },
        { ...second, id: 'resized-row', version: 4 },
      ];
      api.list.mockImplementation((query: MediaQuery) =>
        of({
          items: query.limit === 48 ? newRows : oldRows,
          total: 101,
          page: query.page ?? 1,
          pages: Math.ceil(101 / (query.limit ?? 20)),
        }),
      );
      await render(FAKE_ADMIN.permissions, choosing);
      fixture.componentRef.setInput('userId', 'size-operator');
      fixture.componentRef.setInput('query', {
        q: 'mountain',
        folder: 'campaign',
        scope: 'subtree',
        sort: 'name',
        order: 'asc',
        released: false,
        page: 3,
        limit: 24,
      });
      api.folder.mockReturnValue(of({ name: 'Campaign', breadcrumbs: [] }));
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      const changed = jest.fn();
      fixture.componentInstance.queryChanged.subscribe(changed);
      if (!choosing) {
        for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
        await settle(fixture);
      }
      api.list.mockClear();
      await select('Items per page', '48');
      const expected = {
        q: 'mountain',
        folder: 'campaign',
        scope: 'subtree',
        sort: 'name',
        order: 'asc',
        released: false,
        page: 1,
        limit: 48,
        ...(choosing ? { kind: 'image', trashed: false } : {}),
      };
      expect(changed).toHaveBeenLastCalledWith(expected);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(api.list).toHaveBeenCalledTimes(1);
      expect(api.list).toHaveBeenLastCalledWith(expected);
      expect(TestBed.inject(MediaPreferences).readPageSize('size-operator')).toBe(48);
      if (!choosing) {
        expect(
          [...host.querySelectorAll<HTMLInputElement>('.asset input')].map(box => box.checked),
        ).toEqual([false, false]);
        expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          '0 selected',
        );
        api.bulkItems.mockImplementation(({ items }) =>
          bulkResult(...items.map(({ id }) => ({ id, status: 'unchanged' as const }))),
        );
        const release = async (): Promise<void> => {
          button('Release').click();
          await settle(fixture);
          const dialog = host.querySelector<HTMLElement>('dialog[open]');
          if (!dialog) throw new Error('Missing release confirmation');
          button('Release', dialog).click();
          await settle(fixture);
          await jest.advanceTimersByTimeAsync(220);
          await settle(fixture);
        };
        button('Release').click();
        await settle(fixture);
        expect(host.querySelector('dialog[open]')).toBeNull();
        expect(api.bulkItems).not.toHaveBeenCalled();
        const pageOnly = host.querySelector<HTMLInputElement>('bx-list-select-all input');
        if (!pageOnly) throw new Error('Missing page selection');
        pageOnly.click();
        await settle(fixture);
        await release();
        expect(api.bulkItems).toHaveBeenLastCalledWith({
          action: 'release',
          items: newRows.map(({ id, version }) => ({ id, version })),
        });
        host.querySelector<HTMLInputElement>('.asset input')?.click();
        await settle(fixture);
        expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          '1 selected',
        );
        const search = host.querySelector<HTMLInputElement>('.search input');
        if (!search) throw new Error('Missing search');
        search.value = 'changed context';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await settle(fixture);
        await jest.advanceTimersByTimeAsync(220);
        await settle(fixture);
        expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          '0 selected',
        );
        expect(api.list).toHaveBeenLastCalledWith(
          expect.objectContaining({
            q: 'changed context',
            page: 1,
            limit: 48,
          }),
        );
      }
      button('List').click();
      await settle(fixture);
      expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('48');
      fixture.destroy();
      fixture = TestBed.createComponent(MediaBrowser);
      fixture.componentRef.setInput('permissions', ['media.read']);
      fixture.componentRef.setInput('userId', 'size-operator');
      fixture.componentRef.setInput('choosing', choosing);
      host = fixture.nativeElement as HTMLElement;
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('48');
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 48, page: 1 }));
    },
  );
  it('keeps a standalone browser local and restores sizes when identity resolves or changes', async () => {
    useTimers();
    document.defaultView?.localStorage.setItem('bx_media_page_size:first', '48');
    document.defaultView?.localStorage.setItem('bx_media_page_size:second', '96');
    api.list.mockImplementation((query: MediaQuery) =>
      of({
        items: FAKE_MEDIA,
        total: 201,
        page: query.page ?? 1,
        pages: Math.ceil(201 / (query.limit ?? 20)),
      }),
    );
    await render(['media.read'], false, 'first');
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 48 }));
    expect(host.querySelector('bx-pagination a')).toBeNull();
    const next = host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
    if (!next) throw new Error('Missing local page');
    next.click();
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 48 }));
    await select('Release status', 'unreleased');
    for (const [userId, limit] of [
      ['', 20],
      ['second', 96],
    ] as const) {
      fixture.componentRef.setInput('userId', userId);
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, limit, released: false }),
      );
    }
    expect(TestBed.inject(MediaPreferences).readPageSize('first')).toBe(48);
    expect(TestBed.inject(MediaPreferences).readPageSize('second')).toBe(96);
    expect(document.defaultView?.localStorage.getItem('bx_media_page_size:')).toBeNull();
  });
  it.each([false, true])(
    'routes dock selection through the picker (multiple=%s)',
    async multiple => {
      const item = FAKE_MEDIA[0];
      if (!item) throw new Error('Missing fixture');
      await render(FAKE_ADMIN.permissions, true);
      fixture.componentRef.setInput('multiple', multiple);
      const chosen = jest.fn();
      const toggled = jest.fn();
      fixture.componentInstance.chosen.subscribe(chosen);
      fixture.componentInstance.toggled.subscribe(toggled);
      await settle(fixture);
      const upload = fixture.debugElement.query(By.directive(MediaUpload))
        .componentInstance as MediaUpload;
      expect(upload.mode()).toBe(multiple ? 'pickMany' : 'pick');
      expect(host.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
      upload.selected.emit(item);
      expect(multiple ? toggled : chosen).toHaveBeenCalledWith(item);
      expect(multiple ? chosen : toggled).not.toHaveBeenCalled();
      upload.selected.emit({ ...item, trashed: true });
      expect(multiple ? toggled : chosen).toHaveBeenCalledTimes(1);
      expect(host.querySelector('bx-media-viewer')).toBeNull();
      if (multiple) {
        fixture.componentRef.setInput('picked', [item]);
        await settle(fixture);
        expect(host.querySelector<HTMLInputElement>('.asset .actions input')?.checked).toBe(true);
        expect(upload.picked()).toEqual([item]);
      }
    },
  );
  it('uses fact badges without a ready label and opens a completed upload outside the shown page', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    await render();
    expect(host.querySelector('.asset .facts')?.textContent).not.toContain('Ready');
    expect(host.querySelector('.asset .facts bx-badge[icon="folder"]')).not.toBeNull();
    const uploaded = { ...item, id: 'new-upload' };
    fixture.debugElement.query(By.css('bx-media-upload')).triggerEventHandler('opened', uploaded);
    await settle(fixture);
    expect(host.querySelector('bx-media-viewer')).not.toBeNull();
    const viewer = fixture.debugElement.query(By.directive(MediaViewer))
      .componentInstance as MediaViewer;
    expect(viewer.context()).toMatchObject({
      assetId: uploaded.id,
      inspect: true,
      page: { total: 1 },
    });
    const details = host.querySelector('.detail-entry button');
    expect(details?.getAttribute('aria-expanded')).toBeNull();
    expect(details?.getAttribute('aria-label')).toContain('Show details: ');
  });
  it('says in the place of the picture that a file is not ready, so its facts never change their lines', async () => {
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing fixture');
    const states = ['ready', 'processing', 'failed'] as const;
    api.list.mockReturnValue(
      of({
        items: states.map(status => ({ ...image, id: status, status })),
        total: 3,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    const tiles = states.map(id => find(host, `[data-media-id="${id}"]`));
    expect(tiles.map(tile => plainText(find(tile, '.preview')))).toEqual([
      '',
      'Processing image',
      'Processing failed',
    ]);
    const [ready, ...others] = tiles.map(tile => plainText(find(tile, '.details')));
    expect(others).toEqual([ready, ready]);
  });
  it('offers only permitted actions on the named current folder', async () => {
    const folder = {
      id: 'f',
      name: 'Campaign',
      parentId: null,
      version: 1,
      revision: 1,
      breadcrumbs: [{ id: 'f', name: 'Campaign' }],
    };
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
    api.folder.mockReturnValue(of(folder));
    await render(['media.read', 'media.update']);
    expect(host.querySelector('.context-row bx-menu-button')).toBeNull();
    button('Campaign').click();
    await settle(fixture);
    const menu = host.querySelector('.context-row bx-menu-button');
    expect(menu?.textContent).toContain('Folder actions');
    expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
    button('Rename folder', menu ?? host).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Rename folder');
    fixture.componentRef.setInput('permissions', ['media.read']);
    await settle(fixture);
    expect(host.querySelector('.context-row bx-menu-button')).toBeNull();
  });
  it('shows a document as a page icon with its type instead of a preview image', async () => {
    const [image] = FAKE_MEDIA;
    if (!image) throw new Error('Missing fixture');
    const document = {
      ...image,
      kind: 'document' as const,
      variants: [],
      width: 0,
      height: 0,
      mime: 'application/pdf',
      filename: 'catalogue.pdf',
    };
    api.list.mockReturnValue(of({ items: [document], total: 1, page: 1, pages: 1 }));
    await render();
    const tile = host.querySelector('.asset .preview bx-media-document-tile');
    expect(tile?.textContent?.trim()).toBe('PDF');
    expect(host.querySelector('.asset .preview img')).toBeNull();
    const selection = host.querySelector<HTMLInputElement>('.asset .actions input');
    expect(selection?.disabled).toBe(false);
    selection?.click();
    await settle(fixture);
    expect(selection?.checked).toBe(true);
  });
  it('disables document and processing tiles in an image picker while allowing ready images', async () => {
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing fixture');
    const document = { ...image, id: 'document', kind: 'document' as const };
    const processing = { ...image, id: 'processing', status: 'processing' as const };
    api.list.mockReturnValue(
      of({ items: [document, processing, image], total: 3, page: 1, pages: 1 }),
    );
    await render(['media.read'], true);
    const chosen = jest.fn();
    fixture.componentInstance.chosen.subscribe(chosen);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.use-image button')];
    expect(buttons.map(item => item.disabled)).toEqual([true, true, false]);
    for (const button of buttons) button.click();
    expect(chosen.mock.calls).toEqual([[image]]);
  });
  it('lets a document picker take ready documents and no images', async () => {
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing fixture');
    const document = { ...image, id: 'document', kind: 'document' as const };
    const processing = { ...document, id: 'processing', status: 'processing' as const };
    api.list.mockReturnValue(
      of({ items: [document, processing, image], total: 3, page: 1, pages: 1 }),
    );
    useTimers();
    await render(['media.read'], true);
    fixture.componentRef.setInput('choosingKind', 'document');
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    const chosen = jest.fn();
    fixture.componentInstance.chosen.subscribe(chosen);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.use-image button')];
    expect(buttons.map(item => item.textContent?.trim())).toEqual(Array(3).fill('Use document'));
    expect(buttons.map(item => item.disabled)).toEqual([false, true, true]);
    for (const button of buttons) button.click();
    expect(chosen.mock.calls).toEqual([[document]]);
  });
  it.each([
    [
      'image',
      'Search images',
      'All images',
      'No images yet',
      'No matching images',
      'Upload images',
    ],
    [
      'document',
      'Search documents',
      'All documents',
      'No documents yet',
      'No matching documents',
      'Upload documents',
    ],
  ])(
    'asks the server for one kind in a picker of a %s and speaks of it',
    async (kind, searchLabel, all, empty, noMatches, upload) => {
      useTimers();
      api.list.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 0 }));
      await render(FAKE_ADMIN.permissions, true);
      fixture.componentRef.setInput('choosingKind', kind);
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind }));
      const heading = (): string | undefined =>
        find(host, 'bx-empty-state [role="heading"]').textContent?.trim();
      expect(heading()).toBe(empty);
      expect(host.textContent).toContain(all);
      expect(host.textContent).toContain(upload);
      expect(host.textContent).not.toContain('All Media');

      expect(find(host, '.search label').textContent?.trim()).toBe(searchLabel);
      const field = find<HTMLInputElement>(host, '.search input');
      field.value = 'nothing';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind, q: 'nothing' }));
      expect(heading()).toBe(noMatches);

      await select('Release status', 'released');
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind, released: true }));
      expect(heading()).toBe(noMatches);
    },
  );
  it.each(SUPPORTED_LOCALES)('speaks of documents in a document picker in %s', async locale => {
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing fixture');
    const files = (['protected', 'public'] as const).map(releaseState => ({
      ...image,
      id: releaseState,
      kind: 'document' as const,
      variants: [],
      title: {},
      filename: `${releaseState}.pdf`,
      releaseState,
    }));
    api.list.mockReturnValue(of({ items: files, total: 2, page: 1, pages: 1 }));
    await render(FAKE_ADMIN.permissions, true);
    fixture.componentRef.setInput('choosingKind', 'document');
    await useLanguage(locale);
    await settle(fixture);
    expect(host.querySelectorAll('.asset')).toHaveLength(2);
    expect(perceived(host)).not.toMatch(IMAGE_WORDS[locale]);
    // without the right to release, a hint explains the state
    fixture.componentRef.setInput('permissions', ['media.read']);
    await settle(fixture);
    expect(host.querySelector('.asset')).not.toBeNull();
    expect(perceived(host)).not.toMatch(IMAGE_WORDS[locale]);
  });
  it.each([
    ['es', ['No publicados', 'Publicados'], ['No publicado', 'Publicado']],
    ['it', ['Non rilasciati', 'Rilasciati'], ['Non rilasciato', 'Rilasciato']],
  ] as const)(
    'gives the release status the form of a document in %s',
    async (locale, options, badges) => {
      const image = FAKE_MEDIA[0];
      if (!image) throw new Error('Missing fixture');
      const document = { ...image, kind: 'document' as const, variants: [] };
      api.list.mockReturnValue(
        of({
          items: [
            { ...document, id: 'one', releaseState: 'protected' },
            { ...document, id: 'two', releaseState: 'public' },
          ],
          total: 2,
          page: 1,
          pages: 1,
        }),
      );
      await render(['media.read'], true);
      fixture.componentRef.setInput('choosingKind', 'document');
      await useLanguage(locale);
      await settle(fixture);
      const texts = (selector: string): string[] =>
        [...host.querySelectorAll(selector)].map(node => node.textContent?.trim() ?? '');
      expect(texts('option')).toEqual(expect.arrayContaining([...options]));
      expect(texts('.asset bx-badge')).toEqual(expect.arrayContaining([...badges]));
      expect(perceived(host)).toContain(`«${badges[0]}»`);
    },
  );
  it.each([false, true])(
    'says that the folder failed when the upload folder cannot be loaded (choosing=%s)',
    async choosing => {
      const folder = {
        id: 'campaign',
        parentId: null,
        name: 'Campaign',
        version: 1,
        createdAt: '',
        breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
      };
      api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
      api.folder.mockReturnValue(of(folder));
      await render(FAKE_ADMIN.permissions, choosing);
      fixture.componentRef.setInput('choosingKind', 'document');
      await settle(fixture);
      api.folder.mockReturnValue(throwError(() => new ApiError(500)));
      button('Campaign').click();
      await settle(fixture);
      const alert = [...host.querySelectorAll('bx-alert')].find(
        node => node.closest('dialog') === null && node.parentElement?.closest('bx-alert') === null,
      );
      expect(host.querySelector('bx-media-upload')).toBeNull();
      expect(perceived(host)).toContain('Folders could not be loaded.');
      expect(perceived(host)).not.toMatch(/(Images|Documents) could not be loaded/);
      expect(alert).toBeDefined();
      api.folder.mockReturnValue(of(folder));
      for (const retry of [...host.querySelectorAll<HTMLButtonElement>('bx-alert button')])
        retry.click();
      await settle(fixture);
      expect(host.querySelector('.upload-context')?.textContent).toContain('Campaign');
      expect(host.querySelector('bx-media-upload')).not.toBeNull();
    },
  );
  it('lists both kinds in the library', async () => {
    await render();
    expect(api.list).toHaveBeenCalled();
    for (const [query] of api.list.mock.calls as [MediaQuery][]) expect(query.kind).toBeUndefined();
    expect(host.textContent).toContain('All Media');
  });
  it('does not load media or mutation controls without permission', async () => {
    await render([]);
    expect(api.list).not.toHaveBeenCalled();
    expect(host.textContent).toContain('You do not have access to media.');
    expect(host.querySelector('input[type=file]')).toBeNull();
    expect(host.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(api.bulkItems).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'places asset headings below the page or picker title (choosing=%s)',
    async choosing => {
      await render(['media.read'], choosing);
      const headings = host.querySelectorAll('.asset h2, .asset h3');
      expect(headings).toHaveLength(FAKE_MEDIA.length);
      expect([...headings].map(heading => heading.tagName)).toEqual(
        FAKE_MEDIA.map(() => (choosing ? 'H3' : 'H2')),
      );
    },
  );
  it.each([false, true])(
    'places the empty state heading below the page or picker title (choosing=%s)',
    async choosing => {
      api.list.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 0 }));
      await render(['media.read'], choosing);
      expect(
        host.querySelector('bx-empty-state [role="heading"]')?.getAttribute('aria-level'),
      ).toBe(choosing ? '3' : '2');
      expect(host.querySelector('bx-list-select-all')).toBeNull();
    },
  );
  it.each([false, true])(
    'places the load error heading below the page or picker title (choosing=%s)',
    async choosing => {
      useTimers();
      const unavailable = jest.fn(() => new ApiError(503, {}));
      api.list.mockReturnValue(throwError(unavailable));
      await render(['media.read'], choosing, '', true);
      // Keep the real unavailable retry, but advance its RxJS timer instead of waiting a wall-clock second.
      await jest.advanceTimersByTimeAsync(1000);
      await settle(fixture);
      expect(unavailable).toHaveBeenCalledTimes(2);
      expect(
        host.querySelector('bx-error-state [role="heading"]')?.getAttribute('aria-level'),
      ).toBe(choosing ? '3' : '2');
    },
  );
  it('distinguishes clearing the search text from the no-results recovery action', async () => {
    useTimers();
    api.list.mockImplementation((query: { q?: string }) =>
      of({ items: query.q ? [] : FAKE_MEDIA, total: query.q ? 0 : 2, page: 1, pages: 1 }),
    );
    await render(['media.read']);
    document.body.append(host);
    const search = host.querySelector<HTMLInputElement>('.search input');
    if (!search) throw new Error('Missing image search');
    for (const action of ['recovery', 'field']) {
      search.value = 'no matching image';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(host.querySelector('bx-empty-state')?.textContent).toContain('No matching images');
      const clearText = host.querySelector<HTMLButtonElement>(
        '.search button[aria-label="Clear search text"]',
      );
      if (!clearText) throw new Error('Missing clear search text button');
      const emptyState = host.querySelector('bx-empty-state');
      if (!emptyState) throw new Error('Missing no-results state');
      const recovery = button('Clear search', emptyState);
      expect(recovery.getAttribute('aria-label')).toBeNull();
      expect(
        [...host.querySelectorAll('button')].filter(
          item => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === 'Clear search',
        ),
      ).toEqual([recovery]);
      (action === 'recovery' ? recovery : clearText).click();
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      expect(search.value).toBe('');
      expect(host.querySelectorAll('.asset')).toHaveLength(FAKE_MEDIA.length);
      expect(host.querySelector('bx-empty-state')).toBeNull();
      if (action === 'field') expect(document.activeElement).toBe(search);
    }
    host.remove();
  });
  it('always passes folder and scope explicitly, and shares sorting and view controls with the picker', async () => {
    useTimers();
    await render(['media.read'], true);
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all' }),
    );
    await select('Search scope', 'all');
    await select('Sort by', 'name');
    await select('Sort direction', 'asc');
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all', sort: 'name', order: 'asc' }),
    );
    const requests = api.list.mock.calls.length;
    const filenames = [...host.querySelectorAll('.asset .filename')].map(row => row.textContent);
    const facts = [...host.querySelectorAll('.asset .facts')].map(row => row.textContent);
    expect(filenames).toContain('brand-banner.webp');
    for (const view of ['List', 'Grid']) {
      button(view).click();
      fixture.detectChanges();
      expect(host.querySelector('.gallery')?.classList.contains('list')).toBe(view === 'List');
      expect([...host.querySelectorAll('.asset .filename')].map(row => row.textContent)).toEqual(
        filenames,
      );
      expect([...host.querySelectorAll('.asset .facts')].map(row => row.textContent)).toEqual(
        facts,
      );
    }
    expect(api.list).toHaveBeenCalledTimes(requests);
  });
  it('separates global browsing from the explicitly chosen physical upload destination', async () => {
    const folder = {
      id: 'campaign',
      parentId: null,
      name: 'Campaign',
      version: 1,
      createdAt: '',
      breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
    };
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
    api.folder.mockReturnValue(of(folder));
    api.upload.mockReturnValue(new Subject());
    await render();
    button('Campaign').click();
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'folder' }),
    );
    expect(host.querySelector('.upload-context')?.textContent).toContain('Campaign');
    button('All Media').click();
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all' }),
    );
    expect(host.querySelector('.upload-context')?.textContent).toContain('Files');
    button('Change destination').click();
    await settle(fixture);
    button('Campaign', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    const close = host.querySelector<HTMLButtonElement>('dialog[open] header button');
    if (!close) throw new Error('Missing close action');
    close.click();
    await settle(fixture);
    expect(host.querySelector('.upload-context')?.textContent).toContain('Files');
    button('Change destination').click();
    await settle(fixture);
    button('Campaign', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    button('Use this folder', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('.context-heading')?.textContent).toContain('All Media');
    const input = host.querySelector<HTMLInputElement>('bx-media-upload input[type=file]');
    if (!input) throw new Error('Missing upload input');
    const file = new File(['fixture'], 'upload.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(api.upload).toHaveBeenCalledWith(file, folder.id, expect.objectContaining({}));
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all' }),
    );
  });
  it('keeps both the folder navigator and collection unchanged when dirty navigation is cancelled', async () => {
    useTimers();
    const folder = {
      id: 'campaign',
      parentId: null,
      name: 'Campaign',
      version: 1,
      createdAt: '',
      breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
    };
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
    api.folder.mockReturnValue(of(folder));
    await render();
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    button('Show details', host.querySelector('.asset') ?? host).click();
    await settle(fixture);
    const input = host.querySelector<HTMLInputElement>('bx-media-detail input');
    if (!input) throw new Error('Missing title');
    input.value = 'Keep this draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    button('Campaign').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    button('Cancel', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(input.value).toBe('Keep this draft');
    expect(host.querySelector('.context-heading')?.textContent).toContain('All Media');
    expect(host.querySelector('bx-media-folder-tree [aria-selected=true]')).toBeNull();
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all' }),
    );
    button('Campaign').click();
    await settle(fixture);
    button('Discard changes', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('bx-media-detail')).toBeNull();
    expect(host.querySelector('.context-heading')?.textContent).toContain('Campaign');
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'folder' }),
    );
  });
  it('publishes folder labels with rows after reload, sorting, search and scope changes', async () => {
    useTimers();
    const folder = (id: string, name: string): MediaFolder => ({
      id,
      name,
      parentId: null,
      breadcrumbs: [],
      version: 1,
      revision: 1,
      createdAt: '',
    });
    const lake = folder('hidden-a', 'Hidden lake');
    const forest = folder('hidden-b', 'Hidden forest');
    const folders = [lake, forest];
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    const items = [
      { ...first, id: 'a', folderId: lake.id, folderPath: [{ id: lake.id, name: lake.name }] },
      {
        ...first,
        id: 'b',
        folderId: forest.id,
        folderPath: [{ id: forest.id, name: forest.name }],
      },
      { ...first, id: 'root', folderId: null },
    ];
    api.list.mockReturnValue(of({ items, total: 3, page: 1, pages: 1 }));
    await render(['media.read']);
    expect(api.folder).not.toHaveBeenCalled();
    const expectLabels = (): void => {
      expect(
        [...host.querySelectorAll('.asset .folder-path')].map(row => row.textContent?.trim()),
      ).toEqual(['Folder: Hidden lake', 'Folder: Hidden forest', 'Folder: Files']);
    };
    expectLabels();
    // Labels come from the same bounded page; no per-folder request cascade.
    expect(api.folder).not.toHaveBeenCalled();
    api.folder.mockImplementation((id: string) => of(folders.find(folder => folder.id === id)));
    await select('Sort by', 'name');
    await select('Sort direction', 'asc');
    expectLabels();
    button('List').click();
    await select('Search scope', 'all');
    const search = host.querySelector<HTMLInputElement>('.search input');
    if (!search) throw new Error('Missing image search');
    search.value = 'lake';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expectLabels();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'lake', scope: 'all' }));
    const requests = api.list.mock.calls.length;
    fixture.debugElement.query(By.css('bx-media-folders')).triggerEventHandler('changed');
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(requests + 1);
    expectLabels();
    fixture.destroy();
    TestBed.resetTestingModule();
    await render(['media.read']);
    expectLabels();
  });
  it('keeps moved assets visible inside their folder and in all-folder name searches (#783)', async () => {
    useTimers();
    const moved: MediaAsset = { ...FAKE_MEDIA[1] } as MediaAsset;
    const folder = {
      id: 'destination',
      name: 'Destination',
      parentId: null,
      breadcrumbs: [],
      version: 1,
      revision: 1,
    };
    api.folders.mockReturnValue(of({ items: [folder], page: 1, pages: 1, total: 1 }));
    api.folder.mockReturnValue(of(folder));
    api.list.mockImplementation((query: { folder: string; scope: string; q?: string }) =>
      of({
        items:
          query.folder === folder.id || (query.scope === 'all' && query.q === 'colour')
            ? [moved]
            : [],
        page: 1,
        pages: 1,
        total: 1,
      }),
    );
    await render();
    button('Destination').click();
    await settle(fixture);
    expect(host.querySelectorAll('.asset')).toHaveLength(1);
    button('Files').click();
    await settle(fixture);
    const search =
      host.querySelector<HTMLInputElement>('bx-media-browser .search input') ??
      host.querySelector<HTMLInputElement>('.search input');
    if (!search) throw new Error('Missing image search');
    search.value = 'colour';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await select('Search scope', 'all');
    expect(host.querySelectorAll('.asset')).toHaveLength(1);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: 'root', scope: 'all', q: 'colour' }),
    );
  });
  it('offers the actions through one, the page, refreshed matches, all and clear with the focus kept', async () => {
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    const matches = [
      ...FAKE_MEDIA,
      ...Array.from({ length: 19 }, (_, index) => ({ ...first, id: `extra-${index}` })),
    ];
    await render();
    const count = (): string | undefined =>
      host.querySelector('bx-list-toolbar .count')?.textContent?.trim();
    const page = host.querySelector<HTMLInputElement>('bx-list-select-all input');
    expect(host.querySelector('bx-list-toolbar .bulk')).toBeNull();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    expect(count()).toBe('1 selected');
    expect(page?.indeterminate).toBe(true);
    expect(
      [...host.querySelectorAll('bx-list-toolbar .action button')].map(row =>
        row.textContent?.trim(),
      ),
    ).toEqual(['Release', 'Move images', 'Assign names', 'Move to trash']);
    page?.click();
    await settle(fixture);
    expect(count()).toBe('2 selected');
    api.list.mockImplementation((query: { limit?: number }) =>
      of({
        items: query.limit === 96 ? matches : FAKE_MEDIA,
        total: matches.length,
        page: 1,
        pages: Math.ceil(matches.length / (query.limit ?? 20)),
      }),
    );
    fixture.componentInstance[RELOAD]();
    await settle(fixture);
    const all = button('Select all 21 in this view');
    all.focus();
    all.click();
    await settle(fixture);
    expect(count()).toBe('21 selected');
    expect(host.querySelector('[data-action="matching"]')).toBeNull();
    expect(document.activeElement).toBe(page);
    const requests = api.list.mock.calls.length;
    const clear = host.querySelector<HTMLButtonElement>('bx-list-toolbar .clear button');
    clear?.focus();
    clear?.click();
    await settle(fixture);
    expect(document.activeElement).toBe(page);
    expect(page?.checked).toBe(false);
    expect(host.querySelector('bx-list-toolbar .bulk')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(requests);
    expect(api.bulkItems).not.toHaveBeenCalled();
  });

  it.each([
    ['media.read'],
    ['media.read', 'media.publish'],
    ['media.read', 'media.update'],
    ['media.read', 'media.delete'],
  ])('offers only the actions of the account for %j', async (...permissions) => {
    const records = JSON.stringify(FAKE_MEDIA);
    await render(permissions);
    const labels = [
      ...(permissions.includes('media.publish') ? ['Release'] : []),
      ...(permissions.includes('media.update') ? ['Move images', 'Assign names'] : []),
      ...(permissions.includes('media.delete') ? ['Move to trash'] : []),
    ];
    const box = host.querySelector<HTMLInputElement>('.asset input');
    // Without an action there is nothing to select for.
    expect(box === null).toBe(labels.length === 0);
    box?.click();
    await settle(fixture);
    expect(
      [...host.querySelectorAll('bx-list-toolbar .action button')].map(item =>
        item.textContent?.trim(),
      ),
    ).toEqual(labels);
    expect(host.querySelector('bx-list-toolbar .count')?.textContent).toBe(
      labels.length === 0 ? undefined : '1 selected',
    );
    expect(host.querySelector('dialog[open]')).toBeNull();
    host.querySelector<HTMLButtonElement>('bx-list-toolbar .clear button')?.click();
    await settle(fixture);
    expect(api.bulkItems).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
    expect(JSON.stringify(FAKE_MEDIA)).toBe(records);
  });

  it('cannot dispatch bulk actions while matching selection is busy', async () => {
    api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 21, page: 1, pages: 2 }));
    await render();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    const pending = new Subject<unknown>();
    api.list.mockReturnValue(pending);
    button('Select all 21 in this view').focus();
    button('Select all 21 in this view').click();
    await settle(fixture);
    expect(document.activeElement).toBe(host.querySelector('bx-list-select-all input'));
    const records = JSON.stringify(FAKE_MEDIA);
    for (const control of host.querySelectorAll<HTMLButtonElement>(
      '.bulk > .clear button, .bulk .action button',
    )) {
      expect(control.disabled).toBe(true);
      control.click();
    }
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(api.bulkItems).not.toHaveBeenCalled();
    expect(JSON.stringify(FAKE_MEDIA)).toBe(records);
    pending.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    pending.complete();
    await settle(fixture);
  });

  it('selects ranges with shift-click and can select and clear the whole page by keyboard change', async () => {
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: Array.from({ length: 4 }, (_, n) => ({ ...first, id: String(n) })),
        total: 4,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    const boxes = host.querySelectorAll<HTMLInputElement>('.asset input[type=checkbox]');
    boxes[0]?.click();
    await settle(fixture);
    boxes[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await settle(fixture);
    expect([...boxes].map(box => box.checked)).toEqual([true, true, true, false]);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '3 selected',
    );
    const all = host.querySelector<HTMLInputElement>('bx-list-select-all input');
    all?.click();
    await settle(fixture);
    expect([...boxes].map(box => box.checked)).toEqual([true, true, true, true]);
    all?.click();
    await settle(fixture);
    expect([...boxes].every(box => !box.checked)).toBe(true);
  });
  it('selects with Ctrl or Cmd click on the tile, extends with Shift+arrow and clears with the button', async () => {
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: Array.from({ length: 4 }, (_, n) => ({ ...first, id: String(n), version: n + 1 })),
        total: 4,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    const tiles = host.querySelectorAll<HTMLButtonElement>('.asset .view-image');
    tiles[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    await settle(fixture);
    tiles[3]?.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    await settle(fixture);
    const boxes = host.querySelectorAll<HTMLInputElement>('.asset input[type=checkbox]');
    expect([...boxes].map(box => box.checked)).toEqual([false, true, false, true]);
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    boxes[0]?.focus();
    boxes[0]?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true }),
    );
    await settle(fixture);
    expect([...boxes].map(box => box.checked)).toEqual([true, true, false, true]);
    host.querySelector<HTMLButtonElement>('bx-list-toolbar .clear button')?.click();
    await settle(fixture);
    expect([...boxes].every(box => !box.checked)).toBe(true);
  });
  it.each([true, false])(
    'leaves Ctrl+A to the browser without a bulk action (reader: %s)',
    async reader => {
      await render(reader ? ['media.read'] : undefined);
      const press = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'a',
        ctrlKey: true,
      });
      host.querySelector('.asset button')?.dispatchEvent(press);
      await settle(fixture);
      expect(press.defaultPrevented).toBe(!reader);
      expect(host.querySelector('bx-list-toolbar .bulk') === null).toBe(reader);
    },
  );
  it('selects every matching image across pages up to the bulk limit', async () => {
    const first = FAKE_MEDIA[0];
    if (!first) throw new Error('Missing fixture');
    const rows = (from: number, count: number): MediaAsset[] =>
      Array.from({ length: count }, (_, n) => ({ ...first, id: `id-${from + n}` }));
    api.list.mockImplementation((query: { page?: number; limit?: number }) =>
      of(
        (query.limit ?? 20) === 96
          ? {
              items: rows(((query.page ?? 1) - 1) * 96, 96),
              total: 250,
              page: query.page,
              pages: 3,
            }
          : { items: rows(0, 20), total: 250, page: 1, pages: 13 },
      ),
    );
    await render();
    const feedback = jest.spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open');
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Select all 250 in this view').click();
    await settle(fixture);
    // The reason stays with the number, not only for the seconds of a message.
    const limit = 'A bulk action covers at most 200 images. The first 200 are selected.';
    expect(host.querySelector('bx-list-toolbar .count')?.textContent).toBe(limit);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toBe(limit);
    expect(feedback).not.toHaveBeenCalled();
    api.bulkItems.mockReturnValue(bulkResult());
    button('Release').click();
    await settle(fixture);
    button('Release', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'release',
      items: Array.from({ length: 200 }, (_, n) => ({ id: `id-${n}`, version: first.version })),
    });
  });

  it.each([false, true])(
    'clears ordinary or explicit matching selection and pending consent on routed page/back/size changes (matching=%s)',
    async matching => {
      useTimers();
      api.list.mockImplementation((query: MediaQuery) =>
        of({
          items: FAKE_MEDIA,
          total: 25,
          page: query.page ?? 1,
          pages: 2,
        }),
      );
      await render();
      fixture.componentRef.setInput('query', { page: 1, limit: 20, scope: 'all' });
      await settle(fixture);
      await jest.advanceTimersByTimeAsync(220);
      await settle(fixture);
      for (const query of [
        { page: 2, limit: 20, scope: 'all' as const },
        { page: 1, limit: 20, scope: 'all' as const },
        { page: 1, limit: 48, scope: 'all' as const },
      ]) {
        host.querySelector<HTMLInputElement>('.asset input')?.click();
        await settle(fixture);
        if (matching) button('Select all 25 in this view').click();
        await settle(fixture);
        expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          matching ? '2 selected' : '1 selected',
        );
        button('Release').click();
        await settle(fixture);
        expect(host.querySelector('dialog[open]')?.textContent).toContain('Release');
        fixture.componentRef.setInput('query', query);
        await settle(fixture);
        expect(host.querySelector('dialog[open]')).toBeNull();
        expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          '0 selected',
        );
        await jest.advanceTimersByTimeAsync(220);
        await settle(fixture);
        expect(api.bulkItems).not.toHaveBeenCalled();
      }
    },
  );
  it('does not restore failed selection after a late batch response for another page or account', async () => {
    useTimers();
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    api.list.mockImplementation((query: MediaQuery) =>
      of({
        items: FAKE_MEDIA,
        total: 25,
        page: query.page ?? 1,
        pages: 2,
      }),
    );
    await render(FAKE_ADMIN.permissions, false, 'first');
    const pending = new Subject<MediaBulkItemsResult>();
    api.bulkItems.mockReturnValueOnce(pending);
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    button('Release', host.querySelector('dialog[open]') ?? host).click();
    fixture.detectChanges();
    fixture.componentRef.setInput('query', { page: 2, limit: 20, scope: 'all' });
    await settle(fixture);
    pending.next({
      results: [{ id: item.id, status: 'failed', code: 'version_conflict' }],
      summary: { ok: 0, unchanged: 0, failed: 1 },
    });
    pending.complete();
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    const close = host.querySelector<HTMLButtonElement>('dialog[open] bx-icon-button button');
    if (!close) throw new Error('Missing result close control');
    close.click();
    await settle(fixture);
    const other = new Subject<MediaBulkItemsResult>();
    api.bulkItems.mockReturnValueOnce(other);
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    button('Release', host.querySelector('dialog[open]') ?? host).click();
    fixture.detectChanges();
    fixture.componentRef.setInput('userId', 'second');
    await settle(fixture);
    other.next({
      results: [{ id: item.id, status: 'failed', code: 'version_conflict' }],
      summary: { ok: 0, unchanged: 0, failed: 1 },
    });
    other.complete();
    await settle(fixture);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    expect(host.querySelector('dialog[open]')).toBeNull();
  });
  it('names each file in the release dialog: the name an editor gave, else the one the server suggests', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: [
          { ...one, publicName: 'team-2024', publicNameSuggestion: 'img-2231' },
          { ...two, publicName: null, publicNameSuggestion: 'summer-fete' },
        ],
        total: 2,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    expect(dialog.textContent).toContain('Each file becomes public under the name shown here.');
    expect(dialog.querySelectorAll('.release-names li')).toHaveLength(2);
    expect(dialog.querySelector<HTMLElement>('.release-names')?.tabIndex).toBe(0);
    expect(
      [...dialog.querySelectorAll('.release-names code')].map(name => name.textContent),
    ).toEqual(['team-2024', 'summer-fete']);
    expect(api.bulkItems).not.toHaveBeenCalled();
    // The release sends the name it showed for the file without one; the named file keeps its own, so none is sent.
    api.bulkItems.mockReturnValue(
      bulkResult(
        { id: one.id, status: 'ok', item: { ...one, releaseState: 'public' } },
        { id: two.id, status: 'ok', item: { ...two, releaseState: 'public' } },
      ),
    );
    button('Release', dialog).click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'release',
      items: [
        { id: one.id, version: one.version },
        { id: two.id, version: two.version, name: 'summer-fete' },
      ],
    });
  });
  it('promises no name in the release dialog for a file that is public already and points to Assign names', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    const publicUrl = `/media/${one.id}/v1-${'a'.repeat(64)}/2400.webp`;
    api.list.mockReturnValue(
      of({
        items: [
          // As after the upgrade: public with its current previews, and without a name. A release leaves it as it is.
          {
            ...one,
            releaseState: 'public' as const,
            releaseCurrent: true,
            publicUrl,
            publicName: null,
            publicNameSuggestion: 'brand-banner',
          },
          { ...two, publicName: null, publicNameSuggestion: 'summer-fete' },
        ],
        total: 2,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    const rows = [...dialog.querySelectorAll('.release-names li')].map(row =>
      (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
    expect(rows).toEqual([
      'Brand banner already public, without a name',
      'Colour study summer-fete',
    ]);
    expect(
      [...dialog.querySelectorAll('.release-names code')].map(name => name.textContent),
    ).toEqual(['summer-fete']);
    expect(dialog.textContent).toContain(
      'This release gives no name to a file that is public already. To name such files, select them and choose “Assign names”.',
    );
  });
  it('shows in the release dialog the title a document makes public', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: [{ ...one, kind: 'document', title: { en: 'Kuendigung Mueller' }, alt: {} }, two],
        total: 2,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const rows = [...host.querySelectorAll('dialog[open] .release-names li')];
    expect(rows[0]?.textContent).toContain(
      'The release makes the title “Kuendigung Mueller” public with the file.',
    );
    expect(rows[1]?.textContent).not.toContain('makes the title');
  });
  it('does not point to Assign names when every file of the release gets or has a name', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: [
          // Public and named: the release changes nothing, and the name shown is the one in force.
          {
            ...one,
            releaseState: 'public' as const,
            releaseCurrent: true,
            publicUrl: `/media/${one.id}/v1-${'a'.repeat(64)}/team-2024-2400.webp`,
            publicName: 'team-2024',
            publicNameSuggestion: 'brand-banner',
          },
          // Public without a name, but with new previews that wait: this release names it.
          {
            ...two,
            releaseState: 'public' as const,
            releaseCurrent: false,
            publicUrl: `/media/${two.id}/v1-${'a'.repeat(64)}/2400.webp`,
            publicName: null,
            publicNameSuggestion: 'summer-fete',
          },
        ],
        total: 2,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    expect(
      [...dialog.querySelectorAll('.release-names code')].map(name => name.textContent),
    ).toEqual(['team-2024', 'summer-fete']);
    expect(dialog.textContent).not.toContain('Assign names”');
    expect(dialog.textContent).not.toContain('already public, without a name');
  });
  it('promises no name to an image without an alt text, which a release refuses', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    const items: MediaAsset[] = [
      { ...one, releaseState: 'protected', publicName: null, publicNameSuggestion: 'summer-fete' },
      {
        ...two,
        releaseState: 'protected',
        alt: { en: ' ' },
        publicName: null,
        publicNameSuggestion: 'img-2231',
      },
    ];
    api.list.mockReturnValue(of({ items, total: 2, page: 1, pages: 1 }));
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    expect(dialog.querySelectorAll('.release-names li')).toHaveLength(2);
    expect(
      [...dialog.querySelectorAll('.release-names code')].map(name => name.textContent),
    ).toEqual(['summer-fete']);
  });
  it('assigns names to the selected files that have none, also to a public one, and sends the names it showed', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    const three: MediaAsset = { ...one, id: '00000000-0000-4000-8000-000000000199' };
    const plain = `/media/${two.id}/v1-${'a'.repeat(64)}/2400.webp`;
    const items: MediaAsset[] = [
      { ...one, publicName: 'team-2024', publicNameSuggestion: 'img-2231' },
      // public since before names existed: no name, the plain address
      {
        ...two,
        releaseState: 'public',
        publicUrl: plain,
        publicName: null,
        publicNameSuggestion: 'summer-fete',
      },
      { ...three, publicName: null, publicNameSuggestion: 'price-list' },
    ];
    api.list.mockReturnValue(of({ items, total: 3, page: 1, pages: 1 }));
    api.bulkItems.mockReturnValue(
      bulkResult(
        { id: two.id, status: 'ok', item: { ...two, publicName: 'summer-fete', version: 2 } },
        { id: three.id, status: 'failed', code: 'name_contact_data' },
      ),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Assign names').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing names dialog');
    expect(dialog.textContent).toContain('Apply "Assign names" to 3 selected items?');
    expect(dialog.textContent).toContain('Each file gets the public name shown here.');
    // Only the files without a name are listed; the one an editor named keeps its name.
    expect(
      [...dialog.querySelectorAll('.release-names code')].map(name => name.textContent),
    ).toEqual(['summer-fete', 'price-list']);
    expect(dialog.textContent).toContain('1 of the selected files already have a name');
    // The list scrolls, so the keyboard reaches it.
    const list = dialog.querySelector<HTMLElement>('.release-names');
    expect([list?.tabIndex, list?.getAttribute('aria-label')]).toEqual([
      0,
      'Files and their public names',
    ]);
    expect(api.bulkItems).not.toHaveBeenCalled();
    button('Assign names', dialog).click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'name',
      items: [
        { id: two.id, version: two.version, name: 'summer-fete' },
        { id: three.id, version: three.version, name: 'price-list' },
      ],
    });
    expect(host.textContent).toContain('The name would contain a telephone number.');
  });
  it('offers nothing to assign when every selected file has a name, and hides the action without the right', async () => {
    const one = FAKE_MEDIA[0];
    if (!one) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({ items: [{ ...one, publicName: 'team-2024' }], total: 1, page: 1, pages: 1 }),
    );
    await render();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Assign names').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing names dialog');
    expect(dialog.querySelector('.release-names')).toBeNull();
    expect(dialog.textContent).toContain('1 of the selected files already have a name');
    expect(
      [...dialog.querySelectorAll('button')].map(item => item.textContent?.trim()),
    ).not.toContain('Assign names');
    expect(api.bulkItems).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    await render(['media.read', 'media.publish']);
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    expect(
      [...host.querySelectorAll('bx-list-toolbar .action button')].map(item =>
        item.textContent?.trim(),
      ),
    ).toEqual(['Release']);
  });
  it('releases a selected batch after confirmation and lists the files that failed without stopping the rest', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.bulkItems.mockReturnValue(
      bulkResult(
        { id: one.id, status: 'ok', item: { ...one, version: 2 } },
        { id: two.id, status: 'failed', code: 'alt_missing' },
      ),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    expect(api.bulkItems).not.toHaveBeenCalled();
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'Apply "Release" to 2 selected items?',
    );
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'The selected previews will become publicly accessible.',
    );
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    button('Release', dialog).click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'release',
      items: [
        { id: one.id, version: one.version },
        { id: two.id, version: two.version },
      ],
    });
    const result = host.querySelector('dialog[open]');
    expect(result?.textContent).toContain('1 done, 1 failed.');
    expect(result?.textContent).toContain('Alternative text is missing');
    // Only the failed image stays selected, so the action can be repeated for exactly that one.
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '1 selected',
    );
  });
  it('sends only the files that met a busy store again and reports the rest as they were answered', async () => {
    useTimers();
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.bulkItems
      .mockReturnValueOnce(
        bulkResult(
          { id: one.id, status: 'ok', item: { ...one, version: 2 } },
          { id: two.id, status: 'failed', code: 'store_unavailable' },
        ),
      )
      .mockReturnValue(bulkResult({ id: two.id, status: 'ok', item: { ...two, version: 2 } }));
    await render();
    const feedback = jest.spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open');
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing release dialog');
    button('Release', dialog).click();
    await jest.advanceTimersByTimeAsync(1100);
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledTimes(2);
    expect(api.bulkItems).toHaveBeenLastCalledWith({
      action: 'release',
      items: [{ id: two.id, version: two.version }],
    });
    expect(feedback).toHaveBeenLastCalledWith(
      '2 images released.',
      'Dismiss message',
      expect.any(Object),
    );
    expect(host.querySelector('dialog[open]')).toBeNull();
  });
  it('lists the files of a delete confirmation by name and reports already released files as such', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.bulkItems.mockReturnValue(
      bulkResult(
        { id: one.id, status: 'unchanged', item: one },
        { id: two.id, status: 'unchanged', item: two },
      ),
    );
    await render();
    const feedback = jest.spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open');
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Move to trash').click();
    await settle(fixture);
    const names = [...host.querySelectorAll('dialog[open] .names li')].map(row =>
      row.textContent?.trim(),
    );
    expect(names).toEqual(['Brand banner', 'Colour study']);
    const dialog = host.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing dialog');
    button('Cancel', dialog).click();
    await settle(fixture);
    button('Release').click();
    await settle(fixture);
    const release = host.querySelector<HTMLElement>('dialog[open]');
    if (!release) throw new Error('Missing release dialog');
    button('Release', release).click();
    await settle(fixture);
    expect(feedback).toHaveBeenLastCalledWith(
      '2 already released.',
      'Dismiss message',
      expect.any(Object),
    );
  });
  it('preserves Move after a viewer save and blocks confirmation until the list reload succeeds', async () => {
    useTimers();
    const item = FAKE_MEDIA[1];
    if (!item) throw new Error('Missing fixture');
    await render();
    button('Show details', host.querySelectorAll('.asset')[1] ?? host).click();
    await settle(fixture);
    const title = host.querySelector<HTMLInputElement>('bx-media-detail input');
    if (!title) throw new Error('Missing title');
    title.value = 'Renamed image';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    const saved = { ...item, title: { en: 'Renamed image' }, version: item.version + 1 };
    api.update.mockReturnValue(of(saved));
    const reload = new Subject<MediaPage>();
    api.list.mockReturnValue(reload);
    button('Save', host.querySelector('bx-media-detail') ?? host).click();
    await renderPending();
    expect(api.update).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({ version: item.version, title: saved.title }),
    );
    // A background refresh can already be running before the viewer requests Move.
    fixture.debugElement
      .query(By.directive(MediaUpload))
      .triggerEventHandler('accepted', undefined);
    await renderPending();
    button('Move images', host.querySelector('bx-media-detail') ?? host).click();
    await renderPending();
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    const dialog = host.querySelector('dialog[open]');
    if (!dialog) throw new Error('Missing destination dialog');
    const confirm = button('Move here', dialog);
    // at the start, twice by the library and once by the viewer after its save
    expect(api.list).toHaveBeenCalledTimes(4);
    expect(confirm.disabled).toBe(true);
    confirm.click();
    expect(api.bulkItems).not.toHaveBeenCalled();

    reload.next({
      items: FAKE_MEDIA.map(asset => (asset.id === saved.id ? saved : asset)),
      total: 2,
      page: 1,
      pages: 1,
    });
    await renderPending();
    expect(confirm.disabled).toBe(false);
    api.list.mockReturnValue(of({ items: [saved], total: 1, page: 1, pages: 1 }));
    api.bulkItems.mockReturnValue(
      bulkResult({ id: saved.id, status: 'ok', item: { ...saved, version: saved.version + 1 } }),
    );
    confirm.click();
    await renderPending();
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'move',
      items: [{ id: saved.id, version: saved.version }],
      folderId: null,
    });
    expect(host.querySelector('dialog[open]')).toBeNull();
  });

  it.each(['loading', 'failed', 'recovery'])(
    'keeps Undo usable during %s and serializes its returned-version mutation',
    async state => {
      useTimers();
      const item = FAKE_MEDIA[1];
      if (!item) throw new Error('Missing fixture');
      await render();
      if (state === 'recovery') {
        api.list.mockReturnValue(of({ items: [item], total: 21, page: 2, pages: 2 }));
        fixture.componentRef.setInput('query', { page: 2, limit: 20, scope: 'all' });
        await renderPending();
        await jest.advanceTimersByTimeAsync(220);
        await renderPending();
      }
      api.bulkItems.mockReturnValue(
        bulkResult({
          id: item.id,
          status: 'ok',
          item: { ...item, version: 8 },
          previousFolderId: 'previous',
        }),
      );
      const pending = new Subject<MediaPage>();
      api.list.mockReturnValue(
        state === 'failed'
          ? throwError(() => new ApiError(500, {}))
          : state === 'recovery'
            ? of({ items: [], total: 0, page: 2, pages: 1 })
            : pending,
      );
      const box =
        host.querySelectorAll<HTMLInputElement>('.asset input')[state === 'recovery' ? 0 : 1];
      box?.click();
      await renderPending();
      button('Move images').click();
      await renderPending();
      button('Move here').click();
      await renderPending();
      const undo = button('Undo move');
      expect(undo.disabled).toBe(false);
      const undone = new Subject<MediaBulkItemsResult>();
      api.bulkItems.mockReturnValue(undone);
      undo.click();
      await renderPending();
      expect(api.bulkItems).toHaveBeenLastCalledWith({
        action: 'move',
        items: [{ id: item.id, version: 8 }],
        folderId: 'previous',
      });
      expect(undo.disabled).toBe(true);
      undo.click();
      expect(api.bulkItems).toHaveBeenCalledTimes(2);
      undone.next({ results: [], summary: { ok: 0, unchanged: 0, failed: 0 } });
      undone.complete();
      await renderPending();
      expect(host.textContent).not.toContain('Undo move');
    },
  );

  it.each(['Move images', 'Move to trash', 'Release'])(
    'clears hidden %s targets on authorization loss and never resurrects them',
    async action => {
      await render();
      host.querySelector<HTMLInputElement>('.asset input')?.click();
      await renderPending();
      button(action).click();
      await renderPending();
      expect(host.querySelector('dialog[open]')).not.toBeNull();
      const upload = fixture.debugElement.query(By.directive(MediaUpload));
      api.list.mockReturnValue(
        throwError(() => new ApiError(action === 'Release' ? 401 : 403, {})),
      );
      upload.triggerEventHandler('accepted', undefined);
      await renderPending();
      expect(host.querySelector('dialog[open]')).toBeNull();
      api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 }));
      fixture.componentRef.setInput('permissions', []);
      await renderPending();
      fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
      await renderPending();
      expect(host.querySelectorAll('.asset')).toHaveLength(2);
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(api.bulkItems).not.toHaveBeenCalled();
    },
  );

  it('ignores a late unauthorized list response from an obsolete account', async () => {
    await render();
    const old = new Subject<MediaPage>();
    api.list.mockReturnValue(old);
    fixture.debugElement
      .query(By.directive(MediaUpload))
      .triggerEventHandler('accepted', undefined);
    await renderPending();
    api.list.mockReturnValue(of({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 }));
    fixture.componentRef.setInput('userId', 'new-account');
    await renderPending();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await renderPending();
    button('Move images').click();
    await renderPending();
    old.error(new ApiError(403, {}));
    await renderPending();
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Move here');
    expect(host.querySelectorAll('.asset')).toHaveLength(2);
    expect(api.bulkItems).not.toHaveBeenCalled();
  });

  it('moves a selected batch and undoes using returned versions and previous folders', async () => {
    const item = FAKE_MEDIA[1];
    if (!item) throw new Error('Missing fixture');
    api.bulkItems.mockReturnValue(
      bulkResult({
        id: item.id,
        status: 'ok',
        item: { ...item, version: 2, folderId: null },
        previousFolderId: 'previous',
      }),
    );
    await render();
    const feedback = jest.spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open');
    host.querySelectorAll<HTMLInputElement>('.asset input')[1]?.click();
    await settle(fixture);
    button('Move images').click();
    await settle(fixture);
    button('Move here').click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'move',
      items: [{ id: item.id, version: 1 }],
      folderId: null,
    });
    expect(feedback).toHaveBeenLastCalledWith('Images moved.', 'Undo move', expect.any(Object));
    button('Undo move').click();
    await settle(fixture);
    expect(feedback).toHaveBeenLastCalledWith(
      'Move undone.',
      'Dismiss message',
      expect.any(Object),
    );
    expect(api.bulkItems).toHaveBeenLastCalledWith({
      action: 'move',
      items: [{ id: item.id, version: 2 }],
      folderId: 'previous',
    });
  });
  it('loads the latest folder contents when another change arrives during a reload', async () => {
    await render(['media.read']);
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    const pending = new Subject<{
      items: MediaAsset[];
      total: number;
      page: number;
      pages: number;
    }>();
    const restored: MediaAsset = { ...item, title: { en: 'Restored image' } };
    api.list
      .mockReturnValueOnce(pending)
      .mockReturnValue(of({ items: [restored], total: 1, page: 1, pages: 1 }));
    const folders = fixture.debugElement.query(By.css('bx-media-folders'));
    folders.triggerEventHandler('changed', undefined);
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    expect(api.list).toHaveBeenCalledTimes(2);
    // The tiles stay on screen while the same query reloads.
    expect(host.querySelectorAll('.asset')).toHaveLength(2);
    // A second successful mutation must invalidate the still-pending, older list request.
    folders.triggerEventHandler('changed', undefined);
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    pending.next({ items: [], total: 0, page: 1, pages: 0 });
    pending.complete();
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(3);
    expect(host.querySelectorAll('.asset')).toHaveLength(1);
    expect(host.querySelector('.asset')?.textContent).toContain('Restored image');
  });
  it('refreshes current and upload folder labels after another change during a pending reload', async () => {
    const folder = {
      id: 'campaign',
      name: 'Campaign',
      parentId: null,
      version: 1,
      revision: 1,
      breadcrumbs: [],
    };
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1, revision: 1 }));
    api.folder.mockReturnValue(of(folder));
    await render();
    button('Campaign').click();
    await settle(fixture);
    const pending = new Subject<typeof folder>();
    api.folder.mockReturnValue(pending);
    const folders = fixture.debugElement.query(By.css('bx-media-folders'));
    folders.triggerEventHandler('changed');
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    api.folder.mockReturnValue(of({ ...folder, name: 'Latest folder' }));
    folders.triggerEventHandler('changed');
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    pending.next({ ...folder, name: 'Obsolete folder' });
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('.context-heading')?.textContent).toContain('Latest folder');
    expect(host.querySelector('.upload-context')?.textContent).toContain('Latest folder');
    expect(host.textContent).not.toContain('Obsolete folder');
  });
  it('retains a selected batch and destination after retryable contention and retries the same request', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    api.bulkItems
      .mockReturnValueOnce(throwError(() => new ApiError(503, { code: 'store_unavailable' })))
      .mockReturnValue(
        bulkResult({
          id: item.id,
          status: 'ok',
          item: { ...item, version: 2 },
          previousFolderId: null,
        }),
      );
    await render();
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    button('Move images').click();
    await settle(fixture);
    button('Move here').click();
    await settle(fixture);
    expect(host.textContent).toContain(
      'The service is busy. Your selection is retained; please retry shortly.',
    );
    expect(host.querySelector<HTMLInputElement>('.asset input')?.checked).toBe(true);
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    const request = api.bulkItems.mock.calls[0]?.[0];
    button('Move here').click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledTimes(2);
    expect(api.bulkItems).toHaveBeenLastCalledWith(request);
    expect(host.querySelector('dialog[open]')).toBeNull();
  });
  it('keeps picker focus when the debounced criteria catch up with an already loaded folder', async () => {
    useTimers();
    const folder = {
      id: 'campaign',
      name: 'Campaign',
      parentId: null,
      version: 1,
      revision: 1,
      breadcrumbs: [],
    };
    api.folder.mockReturnValue(of(folder));
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1, revision: 1 }));
    await render(FAKE_ADMIN.permissions, true);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    fixture.componentRef.setInput('multiple', true);
    document.body.append(host);
    button('Campaign').click();
    await settle(fixture);
    const checkbox = host.querySelector<HTMLInputElement>('.asset input[type=checkbox]');
    if (!checkbox) throw new Error('Missing picker checkbox');
    checkbox.focus();
    const requests = api.list.mock.calls.length;
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(requests);
    expect(document.activeElement).toBe(checkbox);
    expect(checkbox.isConnected).toBe(true);
    host.remove();
  });
  it('requests page one exactly once when returning to a scope before its debounce catches up', async () => {
    useTimers();
    api.folder.mockReturnValue(of({ id: 'campaign', name: 'Campaign', breadcrumbs: [] }));
    api.list.mockImplementation((query: MediaQuery) =>
      of({ items: FAKE_MEDIA, total: 72, page: query.page ?? 1, pages: 3 }),
    );
    await render(['media.read']);
    fixture.componentRef.setInput('query', {
      folder: 'campaign',
      scope: 'folder',
      page: 3,
      limit: 24,
    });
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith({
      folder: 'campaign',
      scope: 'folder',
      page: 3,
      limit: 24,
      released: undefined,
    });
    api.list.mockClear();
    const scope = [...host.querySelectorAll<HTMLSelectElement>('select')].find(item =>
      item.closest('bx-form-field')?.textContent?.includes('Search scope'),
    );
    if (!scope) throw new Error('Missing scope control');
    for (const value of ['subtree', 'folder']) {
      scope.value = value;
      scope.dispatchEvent(new Event('change', { bubbles: true }));
      await settle(fixture);
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ folder: 'campaign', scope: value, page: 1, limit: 24 }),
      );
    }
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list.mock.calls).toEqual([
      [expect.objectContaining({ folder: 'campaign', scope: 'subtree', page: 1, limit: 24 })],
      [expect.objectContaining({ folder: 'campaign', scope: 'folder', page: 1, limit: 24 })],
    ]);
  });
  it('keeps the concrete folder for include-subfolders and retains selection across folder-only refresh', async () => {
    useTimers();
    const folder = {
      id: 'campaign',
      name: 'Campaign',
      parentId: null,
      breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
      version: 1,
      revision: 1,
    };
    api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1, revision: 1 }));
    api.folder.mockReturnValue(of(folder));
    await render();
    button('Campaign').click();
    await settle(fixture);
    await select('Search scope', 'subtree');
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'subtree' }),
    );
    host.querySelector<HTMLInputElement>('.asset input')?.click();
    await settle(fixture);
    fixture.debugElement.query(By.css('bx-media-folders')).triggerEventHandler('changed');
    await settle(fixture);
    expect(host.querySelector<HTMLInputElement>('.asset input')?.checked).toBe(true);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'subtree' }),
    );
    await select('Search scope', 'folder');
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ folder: folder.id, scope: 'folder' }),
    );
  });
  it('deletes a confirmed batch and reports files that are still in use', async () => {
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    api.bulkItems.mockReturnValue(
      bulkResult({ id: one.id, status: 'ok' }, { id: two.id, status: 'failed', code: 'in_use' }),
    );
    await render();
    for (const box of host.querySelectorAll<HTMLInputElement>('.asset input')) box.click();
    await settle(fixture);
    button('Move to trash').click();
    await settle(fixture);
    expect(api.bulkItems).not.toHaveBeenCalled();
    button('Confirm').click();
    await settle(fixture);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'trash',
      items: [
        { id: one.id, version: one.version },
        { id: two.id, version: two.version },
      ],
    });
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Still in use.');
  });
  it('filters by release status and seeds the filter from the dashboard link', async () => {
    useTimers();
    await render();
    fixture.componentRef.setInput('releaseFilter', 'unreleased');
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ released: false, scope: 'all', page: 1 }),
    );
    await select('Release status', 'released');
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ released: true }));
    await select('Release status', 'all');
    expect(api.list).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ released: expect.anything() as unknown }),
    );
  });
  it('names the filters that are set as chips; the order of the files is none', async () => {
    useTimers();
    await render();
    expect(activeFilters(host)).toEqual({ chips: [], button: 'Filters' });
    await select('Release status', 'unreleased');
    await select('Search scope', 'folder');
    await select('Sort by', 'name');
    expect(activeFilters(host)).toEqual({
      chips: ['Release status: Not released', 'Search scope: This folder'],
      button: 'Filters (2)',
    });
    removeFilter(host, 'Search scope: This folder');
    await settle(fixture);
    expect(activeFilters(host).chips).toEqual(['Release status: Not released']);
    button('Clear filters', find(host, 'bx-active-filters')).click();
    await settle(fixture);
    await jest.advanceTimersByTimeAsync(220);
    await settle(fixture);
    expect(activeFilters(host).chips).toEqual([]);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: 'all', sort: 'name', page: 1 }),
    );
    expect(api.list).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ released: expect.anything() as unknown }),
    );
    await select('Library view', 'trash');
    expect(activeFilters(host).chips).toEqual(['Library view: Trash']);
    removeFilter(host, 'Library view: Trash');
    await settle(fixture);
    expect(activeFilters(host).chips).toEqual([]);
  });
  it('keeps the tiles on screen while a reload of the same query is in flight', async () => {
    const reload = new Subject<unknown>();
    api.list.mockReturnValueOnce(of({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 }));
    api.list.mockReturnValue(reload);
    await render();
    fixture.componentInstance[RELOAD]();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(host.querySelectorAll('.asset')).toHaveLength(FAKE_MEDIA.length);
    expect(host.querySelector('bx-skeleton')).toBeNull();
  });
  it('keeps uploads in the root queue without rendering a second floating dock', async () => {
    api.upload.mockReturnValue(new Subject());
    await render();
    const field = host.querySelector<HTMLInputElement>('input[type=file]');
    if (!field) throw new Error('Missing upload');
    Object.defineProperty(field, 'files', {
      value: [new File(['image'], 'one.png', { type: 'image/png' })],
    });
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('.dock')).toBeNull();
    expect(TestBed.inject(MediaUploadQueue).items()[0]?.file.name).toBe('one.png');
  });
  it.each([false, true])(
    'reserves upload slots and excludes a stale trashed response (trashed=%s)',
    async trashed => {
      const [first, second] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
      if (!first || !second) throw new Error('Missing fixture');
      const uploaded: MediaAsset = {
        ...first,
        id: 'uploaded',
        title: { en: 'Fresh upload' },
        trashed,
      };
      const stream = new Subject<{ type: 'asset'; asset: MediaAsset }>();
      api.upload.mockReturnValue(stream);
      await render();
      host.querySelector<HTMLInputElement>('.asset input')?.click();
      await settle(fixture);
      expect(host.querySelector('bx-list-toolbar .count')?.textContent).toBe('1 selected');
      expect(host.querySelector('[data-action="matching"]')).toBeNull();
      host.querySelector<HTMLButtonElement>('bx-list-toolbar .clear button')?.click();
      await settle(fixture);
      const field = host.querySelector<HTMLInputElement>('input[type=file]');
      if (!field) throw new Error('Missing upload');
      Object.defineProperty(field, 'files', {
        value: [new File(['image'], 'fresh.png', { type: 'image/png' })],
      });
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
      const tiles = (): string[] =>
        [...host.querySelectorAll('.gallery > .asset')].map(
          tile => tile.getAttribute('data-media-id') ?? 'placeholder',
        );
      // The new tile comes last: nothing that is already on screen moves.
      expect(tiles()).toEqual([first.id, second.id, 'placeholder']);
      // It has the lines of the coming tile already: name, file name, folder, release state and actions.
      expect(plainText(find(host, '.placeholder .details'))).toBe(
        'fresh fresh.png Folder: Files Not released Select image Show details Move to trash',
      );
      expect(host.querySelector('bx-pagination .range')?.textContent?.trim()).toBe('1–2 of 2');
      expect(TestBed.inject(MediaUploadQueue).items()[0]?.file.name).toBe('fresh.png');
      api.list.mockReturnValue(
        of({
          items: trashed ? [first, second] : [uploaded, first, second],
          total: 25,
          page: 1,
          pages: 2,
        }),
      );
      stream.next({ type: 'asset', asset: uploaded });
      await settle(fixture);
      expect(tiles()).toEqual(trashed ? [first.id, second.id] : [first.id, second.id, 'uploaded']);
      expect(host.querySelector('bx-pagination .range')?.textContent?.trim()).toBe('1–20 of 25');
      host.querySelector<HTMLInputElement>('.asset input')?.click();
      await settle(fixture);
      expect(button('Select all 25 in this view').disabled).toBe(false);
      if (trashed) expect(host.querySelector('[data-media-id="uploaded"]')).toBeNull();
      else
        expect(host.querySelector('.gallery > .asset:last-child')?.textContent).toContain(
          'Fresh upload',
        );
    },
  );
  it.each([
    [2, 18],
    [25, 0],
  ])(
    'counts the tiles of %i uploads towards a full page, so the list does not grow and shrink again',
    async (count, kept) => {
      const first = FAKE_MEDIA[0];
      if (!first) throw new Error('Missing fixture');
      const page = Array.from({ length: 20 }, (_, index) => ({ ...first, id: `old-${index}` }));
      api.upload.mockReturnValue(new Subject());
      api.list.mockReturnValue(of({ items: page, total: 20, page: 1, pages: 1 }));
      await render();
      const field = host.querySelector<HTMLInputElement>('input[type=file]');
      if (!field) throw new Error('Missing upload');
      Object.defineProperty(field, 'files', {
        value: Array.from(
          { length: count },
          (_, at) => new File([`${at}`], `new-${at}.png`, { type: 'image/png' }),
        ),
      });
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await settle(fixture);
      const tiles = [...host.querySelectorAll('.gallery > .asset')];
      expect(tiles).toHaveLength(20);
      expect(tiles.slice(0, kept).map(tile => tile.getAttribute('data-media-id'))).toEqual(
        page.slice(0, kept).map(item => item.id),
      );
      // Of a larger batch the last files: the library shows them when it is read again.
      expect(
        tiles.slice(kept).map(tile => /new-\d+\.png/.exec(tile.textContent ?? '')?.[0]),
      ).toEqual(Array.from({ length: 20 - kept }, (_, at) => `new-${count - 20 + kept + at}.png`));
      expect(TestBed.inject(MediaUploadQueue).items()).toHaveLength(count);
    },
  );
  it('keeps finished uploads out of other sort orders and drops them once their image is deleted (#970)', async () => {
    useTimers();
    const [first, second] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!first || !second) throw new Error('Missing fixture');
    const uploaded: MediaAsset = { ...first, id: 'uploaded', title: { en: 'Fresh upload' } };
    api.upload.mockReturnValue(of({ type: 'asset', asset: uploaded }));
    api.list.mockReturnValue(of({ items: [uploaded, first, second], total: 3, page: 1, pages: 1 }));
    api.bulkItems.mockReturnValue(bulkResult({ id: uploaded.id, status: 'ok' }));
    await render();
    const field = host.querySelector<HTMLInputElement>('input[type=file]');
    if (!field) throw new Error('Missing upload');
    Object.defineProperty(field, 'files', {
      value: [new File(['image'], 'fresh.png', { type: 'image/png' })],
    });
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelectorAll('.gallery > .asset')).toHaveLength(3);
    expect(host.querySelector('bx-pagination .range')?.textContent?.trim()).toBe('1–3 of 3');
    // Sorted by name the new image belongs wherever the server puts it, not at the end of the page.
    await select('Sort by', 'name');
    expect(host.querySelectorAll('.gallery > .asset')).toHaveLength(3);
    await select('Sort by', 'date');
    host.querySelector<HTMLInputElement>('.asset[data-media-id="uploaded"] input')?.click();
    await settle(fixture);
    api.list.mockReturnValue(of({ items: [first, second], total: 2, page: 1, pages: 1 }));
    button('Move to trash').click();
    await settle(fixture);
    button('Confirm').click();
    await settle(fixture);
    expect(host.querySelector('.asset[data-media-id="uploaded"]')).toBeNull();
    expect(host.querySelectorAll('.gallery > .asset')).toHaveLength(2);
  });
  it('dismisses its feedback after teardown without dismissing a replacement snackbar', async () => {
    await render(FAKE_ADMIN.permissions, true);
    const snackbar = fixture.debugElement.injector.get(MatSnackBar);
    const opened = jest.spyOn(snackbar, 'open');
    fixture.debugElement.query(By.css('bx-media-upload')).triggerEventHandler('completed');
    await settle(fixture);
    const ref = opened.mock.results[0]?.value as ReturnType<MatSnackBar['open']>;
    const dismiss = jest.spyOn(ref, 'dismiss');
    fixture.destroy();
    expect(dismiss).not.toHaveBeenCalled();
    const replacement = snackbar.open('Another form saved', 'Dismiss message', { duration: 0 });
    const dismissReplacement = jest.spyOn(replacement, 'dismiss');
    await Promise.resolve();
    expect(dismiss).toHaveBeenCalled();
    expect(dismissReplacement).not.toHaveBeenCalled();
  });
  it('only selects ready images', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    api.list.mockReturnValue(
      of({
        items: [
          { ...item, status: 'processing' },
          { ...item, id: 'ready' },
        ],
        total: 2,
        page: 1,
        pages: 1,
      }),
    );
    await render(['media.read'], true);
    const selected = jest.fn();
    fixture.componentInstance.chosen.subscribe(selected);
    const choices = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(
      item => item.textContent?.trim() === 'Use image',
    );
    expect(choices.map(item => item.disabled)).toEqual([true, false]);
    choices[1]?.click();
    expect(selected).toHaveBeenCalledWith(expect.objectContaining({ id: 'ready' }));
  });
  it('keeps the dirty panel until switching images is explicitly confirmed', async () => {
    await render();
    button('Show details', host.querySelector('.asset') ?? host).click();
    await settle(fixture);
    const input = host.querySelector<HTMLInputElement>('bx-media-detail input');
    if (!input) throw new Error('Missing title');
    input.value = 'Unsaved draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    const cards = host.querySelectorAll('.asset');
    button('Show details', cards[1] ?? host).click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    button('Cancel', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(host.querySelector<HTMLInputElement>('bx-media-detail input')?.value).toBe(
      'Unsaved draft',
    );
    button('Show details', cards[1] ?? host).click();
    await settle(fixture);
    button('Discard changes', host.querySelector('dialog[open]') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('.viewer-header h2')?.textContent).toBe('Colour study');
  });
  it('opens details in the large modal, locks the mobile background and returns focus on Escape', async () => {
    document.documentElement.style.overflow = 'auto';
    viewport.next({ matches: true, breakpoints: {} });
    await render();
    const opener = button('Show details', host.querySelector('.asset') ?? host);
    opener.focus();
    opener.click();
    await settle(fixture);
    const panel = host.querySelector<HTMLElement>('.viewer');
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(host.querySelector('.viewer-body')?.classList.contains('with-inspector')).toBe(true);
    expect(document.activeElement?.closest('.viewer')).toBe(panel);
    expect(document.documentElement.style.overflow).toBe('hidden');
    panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    expect(document.documentElement.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(opener);
    document.documentElement.style.removeProperty('overflow');
  });
  it.each([
    ['nobody has done anything', 'nothing', [0, 700]],
    ['the person has scrolled', 'wheel', null],
    ['the person is in the search', 'search', null],
    ['the person is on another picture', 'picture', null],
    ['the person has the menu of the folder open', 'menu', null],
  ])('goes back to the picture after the viewer only while %s', async (_, does, back) => {
    if (does === 'menu') {
      const folder = {
        id: 'campaign',
        parentId: null,
        name: 'Campaign',
        version: 1,
        createdAt: '',
        breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
      };
      api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
      api.folder.mockReturnValue(of(folder));
    }
    await render();
    if (does === 'menu') button('Campaign').click();
    await settle(fixture);
    const item = FAKE_MEDIA[1];
    if (!item) throw new Error('Missing fixture');
    const opener = button('Show details', find(host, `[data-media-id="${item.id}"]`));
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 700 });
    const scroll = jest.spyOn(window, 'scrollTo').mockImplementation();
    opener.click();
    await settle(fixture);
    const title = find<HTMLInputElement>(host, 'bx-media-detail input');
    title.value = 'Renamed image';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    api.update.mockReturnValue(of({ ...item, title: { en: 'Renamed image' }, version: 2 }));
    const list = new Subject<{
      items: readonly MediaAsset[];
      total: number;
      page: number;
      pages: number;
    }>();
    api.list.mockReturnValue(list);
    const draw = async (): Promise<void> => {
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
    };
    button('Save', find(host, 'bx-media-detail')).click();
    await draw();
    find(host, '[aria-label="Close image viewer"]').click();
    await draw();
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    // The page has become shorter meanwhile, or the person has scrolled.
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 100 });
    const search = find<HTMLInputElement>(host, '.search input');
    const other = button('Show details', find(host, `[data-media-id="${FAKE_MEDIA[0]?.id}"]`));
    if (does === 'wheel') host.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    if (does === 'search') tabTo(search);
    if (does === 'picture') tabTo(other);
    const menu = host.querySelector('.context-row bx-menu-button');
    if (does === 'menu') find<HTMLButtonElement>(host, '.context-row .trigger').click();
    await draw();
    const entry = menu?.querySelector('[role="menuitem"]');
    if (does === 'menu') expect(document.activeElement).toBe(entry);
    list.next({ items: FAKE_MEDIA, total: 2, page: 1, pages: 1 });
    list.complete();
    await settle(fixture);
    expect(scroll.mock.calls).toEqual(back ? [back] : []);
    expect(document.activeElement).toBe({ search, picture: other, menu: entry }[does] ?? opener);
    expect(menu?.querySelector('.trigger')?.getAttribute('aria-expanded')).toBe(
      does === 'menu' ? 'true' : undefined,
    );
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    scroll.mockRestore();
  });
  // Cover both sides of the save/reload race: the trigger can be replaced before or after close.
  it.each([
    [390, 'back', false],
    [390, 'back', true],
    [390, 'escape', false],
    [390, 'escape', true],
    [1440, 'back', false],
    [1440, 'back', true],
    [1440, 'escape', false],
    [1440, 'escape', true],
  ])(
    'focuses the saved asset trigger at %i px via %s (reload pending on close: %s)',
    async (width, close, pending) => {
      viewport.next({ matches: width === 390, breakpoints: {} });
      await render();
      const item = FAKE_MEDIA[1];
      if (!item) throw new Error('Missing fixture');
      const row = (): HTMLElement => {
        const found = host.querySelector<HTMLElement>(`[data-media-id="${item.id}"]`);
        if (!found) throw new Error('Missing asset');
        return found;
      };
      const opener = button('Show details', row());
      if (close === 'escape') opener.focus();
      opener.click();
      await settle(fixture);
      const title = host.querySelector<HTMLInputElement>('bx-media-detail input');
      if (!title) throw new Error('Missing title');
      title.value = 'Renamed image';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(fixture);
      const saved = { ...item, title: { en: 'Renamed image' }, version: 2 };
      const reload = new ReplaySubject<{
        items: readonly MediaAsset[];
        total: number;
        page: number;
        pages: number;
      }>(1);
      api.update.mockReturnValue(of(saved));
      api.list.mockReturnValue(reload);
      button('Save', host.querySelector('bx-media-detail') ?? host).click();
      // Do not wait for fixture stability while the list request is deliberately pending.
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
      expect(opener.isConnected).toBe(true); // Viewer saves preserve the background until close.
      const finishReload = (): void => {
        reload.next({
          items: FAKE_MEDIA.map(asset => (asset.id === saved.id ? saved : asset)),
          total: 2,
          page: 1,
          pages: 1,
        });
        reload.complete();
      };
      if (!pending) {
        finishReload();
        await settle(fixture);
      }
      const back = host.querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]');
      if (!back) throw new Error('Missing viewer close action');
      back.focus();
      if (close === 'back') back.click();
      else back.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
      expect(host.querySelector('bx-media-viewer')).toBeNull();
      if (pending) finishReload();
      await settle(fixture);
      const current = button('Show details', row());
      // A reload keeps the tile on screen and updates it in place, so the focused trigger survives.
      expect(current).toBe(opener);
      expect(row().querySelector('h2')?.textContent?.trim()).toBe('Renamed image');
      expect(document.activeElement).toBe(current);
    },
  );
  it('uses the same modal details at every size and releases its scroll lock on teardown', async () => {
    await render();
    button('Show details', host.querySelector('.asset') ?? host).click();
    await settle(fixture);
    expect(host.querySelector('.detail-panel')).toBeNull();
    expect(host.querySelector('.viewer')?.getAttribute('role')).toBe('dialog');
    expect(host.querySelector('.viewer-body')?.classList.contains('with-inspector')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    viewport.next({ matches: true, breakpoints: {} });
    await settle(fixture);
    expect(document.documentElement.style.overflow).toBe('hidden');
    viewport.next({ matches: false, breakpoints: {} });
    await settle(fixture);
    expect(document.documentElement.style.overflow).toBe('hidden');
    fixture.destroy();
    expect(document.documentElement.style.overflow).toBe('');
  });
  it('navigates items by keyboard in grid and list views with bounded edges', async () => {
    await render();
    const boxes = host.querySelectorAll<HTMLInputElement>('.asset input');
    boxes[0]?.focus();
    boxes[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(boxes[1]);
    button('List').click();
    await settle(fixture);
    boxes[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(boxes[1]);
    boxes[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(boxes[0]);
  });
  it('keeps collection selection and page while viewing and restores the actual title trigger', async () => {
    await render();
    const checkbox = host.querySelector<HTMLInputElement>('.asset input[type=checkbox]');
    if (!checkbox) throw new Error('Missing selection');
    checkbox.click();
    await settle(fixture);
    const opener = host.querySelector<HTMLButtonElement>('.asset .image-title');
    if (!opener) throw new Error('Missing image trigger');
    opener.focus();
    opener.click();
    await settle(fixture);
    const viewer = host.querySelector('bx-media-viewer');
    if (!viewer) throw new Error('Missing viewer');
    const next = viewer.querySelector<HTMLButtonElement>('button[aria-label="Next image"]');
    next?.click();
    await settle(fixture);
    viewer.querySelector<HTMLButtonElement>('button[aria-label="Close image viewer"]')?.click();
    await settle(fixture);
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    expect(checkbox.checked).toBe(true);
    expect(host.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '1 selected',
    );
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(document.activeElement).toBe(opener);
  });
  describe('when the browser goes back to another view while a file has the focus', () => {
    const [first, second] = FAKE_MEDIA as readonly [MediaAsset, MediaAsset];
    const third: MediaAsset = { ...second, id: 'third' };
    const title = (id: string): HTMLElement => find(host, `[data-media-id="${id}"] .image-title`);
    async function goBack(from: string): Promise<(items: readonly MediaAsset[]) => Promise<void>> {
      useTimers();
      api.list.mockReturnValue(of({ items: [...FAKE_MEDIA, third], total: 3, page: 1, pages: 1 }));
      await render();
      document.body.append(host);
      title(from).focus();
      const pending = new Subject<MediaPage>();
      api.list.mockReturnValue(pending);
      const search = find<HTMLInputElement>(host, '.search input');
      search.value = 'before';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await renderPending();
      await jest.advanceTimersByTimeAsync(220);
      await renderPending();
      expect(host.querySelector('.gallery')?.hasAttribute('inert')).toBe(true);
      expect(host.querySelector('bx-list-rows')?.hasAttribute('inert')).toBe(false);
      // what a browser does with the focus inside an inert part
      title(from).blur();
      expect(document.activeElement).toBe(document.body);
      return async items => {
        pending.next({ items, total: items.length, page: 1, pages: 1 });
        pending.complete();
        await renderPending();
        await renderPending();
      };
    }

    it('gives the focus back to the file', async () => {
      const answer = await goBack(second.id);
      await answer([third, second, first]);
      expect(document.activeElement).toBe(title(second.id));
    });

    it('goes on to the file that stands there when its own has gone', async () => {
      const answer = await goBack(second.id);
      await answer([first, third]);
      const tile = find(host, `[data-media-id="${third.id}"]`);
      expect(tile.contains(document.activeElement)).toBe(true);
    });

    it('moves no focus when the right to read has gone', async () => {
      await goBack(second.id);
      fixture.componentRef.setInput('permissions', []);
      await renderPending();
      await renderPending();
      expect(host.querySelector('.gallery:not([inert])')).toBeNull();
      expect(document.activeElement).toBe(document.body);
    });
  });
  it('blocks opening stale rows as soon as search criteria change, before the debounce', async () => {
    useTimers();
    await render();
    const search = host.querySelector<HTMLInputElement>('.search input');
    const opener = host.querySelector<HTMLButtonElement>('.asset .image-title');
    if (!search || !opener) throw new Error('Missing media controls');
    search.value = 'newer pending query';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    opener.click();
    await settle(fixture);
    expect(host.querySelector('bx-media-viewer')).toBeNull();
    expect(host.querySelector('.gallery')?.closest('[inert]')).not.toBeNull();
    expect(host.querySelector('bx-pagination .range')).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(1);
  });
  it('keeps uploads when browser inputs change; the shell owns session cleanup', async () => {
    const upload = new Subject();
    api.upload.mockReturnValue(upload);
    await render();
    fixture.componentRef.setInput('userId', 'first');
    await settle(fixture);
    const field = host.querySelector<HTMLInputElement>('input[type=file]');
    if (!field) throw new Error('Missing upload');
    Object.defineProperty(field, 'files', {
      value: [new File(['a'], 'one.png', { type: 'image/png' })],
    });
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(upload.observed).toBe(true);
    fixture.componentRef.setInput('userId', 'second');
    await settle(fixture);
    expect(upload.observed).toBe(true);
    expect(host.querySelector('bx-media-upload .dock')).toBeNull();
  });

  it('releases one picker tile through bulk release, preserves tile order and focuses Use image', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing media fixture');
    api.list.mockReturnValue(
      of({
        items: [
          {
            ...item,
            releaseState: 'protected',
            publicName: null,
            publicNameSuggestion: 'img-2231',
          },
        ],
        total: 1,
        page: 1,
        pages: 1,
      }),
    );
    api.bulkItems.mockReturnValue(
      bulkResult({
        id: item.id,
        status: 'ok',
        item: {
          ...item,
          releaseState: 'public',
          publicName: 'img-2231',
          version: item.version + 1,
        },
      }),
    );
    await render(FAKE_ADMIN.permissions, true);
    document.body.append(host);
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing picker tile');
    expect(tile.textContent).toContain('Not released');
    // The button releases with one click, so the name it makes public stands on the tile before the click.
    expect(tile.querySelector('.tile-release-name')?.textContent).toContain(
      'The release makes the file public under the name “img-2231”.',
    );
    button('Release', tile).click();
    await settle(fixture);
    // The name on the tile is the one the release sends: the server derives none.
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'release',
      items: [{ id: item.id, version: item.version, name: 'img-2231' }],
    });
    expect(host.querySelector('.asset')).toBe(tile);
    expect(tile.textContent).toContain('Released');
    expect(tile.querySelector('.tile-release-name')).toBeNull();
    expect(document.activeElement).toBe(button('Use image', tile));
  });

  it('shows a tile release refusal inline and opens details without changing picker selection', async () => {
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing media fixture');
    api.list.mockReturnValue(
      of({ items: [{ ...item, releaseState: 'protected' }], total: 1, page: 1, pages: 1 }),
    );
    api.bulkItems.mockReturnValue(
      bulkResult({ id: item.id, status: 'failed', code: 'alt_missing' }),
    );
    await render(FAKE_ADMIN.permissions, true);
    const tile = host.querySelector<HTMLElement>('.asset');
    if (!tile) throw new Error('Missing picker tile');
    button('Release', tile).click();
    await settle(fixture);
    expect(tile.querySelector('[role=alert]')?.textContent).toContain(
      'Alternative text is missing.',
    );
    expect(tile.textContent).toContain('Not released');
    button('Show details', tile).click();
    await settle(fixture);
    expect(host.querySelector('bx-drawer dialog[open] bx-media-detail')).not.toBeNull();
  });
});
