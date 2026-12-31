import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiError,
  MediaAdminApi,
  type MediaAsset,
  type MediaPage,
  type MediaQuery,
  SiteApi,
} from '@basic/api';
import { FAKE_MEDIA } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { MediaBrowser } from './media-browser';
import { MediaDetail } from './media-detail';
import { MediaPicker } from './media-picker';

const first = FAKE_MEDIA[0];
const second = FAKE_MEDIA[1];
if (!first || !second) throw new Error('Missing media fixtures');
const third: MediaAsset = { ...first, id: 'third', title: {}, filename: 'third.png' };
const rows = [first, second, third];

@Component({
  imports: [MediaPicker],
  template: `<input aria-label="Unsaved title" value="Unsaved draft" />
    <bx-media-picker [open]="true" [multiple]="true" [max]="2" [permissions]="['media.read']" />`,
})
class PickerEditor {}
const api = {
  list: jest.fn(),
  folders: jest.fn(),
  folder: jest.fn(),
  upload: jest.fn<ReturnType<MediaAdminApi['upload']>, Parameters<MediaAdminApi['upload']>>(),
  get: jest.fn(),
  usages: jest.fn(),
  bulkItems: jest.fn(),
};
let fixture: ComponentFixture<MediaPicker>;
let host: HTMLElement;
let single: jest.Mock;
let many: jest.Mock;

function button(text: string): HTMLButtonElement {
  const found = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    item => item.textContent?.trim() === text && item.closest('dialog')?.open === true,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}
function checkbox(item: MediaAsset): HTMLInputElement {
  const field = host.querySelector<HTMLInputElement>(`[data-media-id="${item.id}"] input`);
  if (!field) throw new Error(`Missing checkbox ${item.id}`);
  return field;
}
async function renderPending(): Promise<void> {
  fixture.detectChanges();
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
}
async function configure(): Promise<void> {
  TestBed.configureTestingModule({
    imports: [MediaPicker],
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: AdminSession, useValue: { me: () => null } },
      { provide: SiteApi, useValue: { get: () => of({ defaultLocale: 'en' }) } },
    ],
  });
  // The public style-guide demo provides its API locally, outside the root queue's injector.
  TestBed.overrideComponent(MediaPicker, {
    add: { providers: [{ provide: MediaAdminApi, useValue: api }] },
  });
  await useLanguage();
}
async function render(multiple = true, max?: number): Promise<void> {
  await configure();
  fixture = TestBed.createComponent(MediaPicker);
  fixture.componentRef.setInput('permissions', ['media.read', 'media.upload']);
  if (multiple) fixture.componentRef.setInput('multiple', true);
  fixture.componentRef.setInput('max', max);
  fixture.componentInstance.open.set(true);
  single = jest.fn();
  many = jest.fn();
  fixture.componentInstance.selected.subscribe(single);
  fixture.componentInstance.selectedMany.subscribe(many);
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
}
async function select(item: MediaAsset): Promise<void> {
  checkbox(item).click();
  await settle(fixture);
}
function summary(): string | null | undefined {
  return host.querySelector('footer [role=status]')?.textContent?.trim();
}

describe('media picker', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    for (const method of Object.values(api)) method.mockReset();
    api.get.mockImplementation((id: string) => of(rows.find(item => item.id === id) ?? first));
    api.list.mockReturnValue(of({ items: rows, total: 3, page: 1, pages: 1 }));
    api.folders.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 0 }));
    api.usages.mockReturnValue(of({ items: [], revision: 'revision' }));
  });

  it.each(['success', 'empty', 'failure'])(
    'bounds local page-removal recovery (%s) without outer navigation',
    async outcome => {
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask', 'requestAnimationFrame'] });
      try {
        api.list.mockImplementation((query: MediaQuery) =>
          of({ items: [first], total: 21, page: query.page ?? 1, pages: 2 }),
        );
        await render();
        const router = TestBed.inject(Router);
        const navigation = jest.spyOn(router, 'navigate');
        const originalUrl = router.url;
        const next = host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
        if (!next) throw new Error('Missing local next');
        const removed = new Subject<MediaPage>();
        api.list.mockReturnValueOnce(removed).mockImplementation((query: MediaQuery) => {
          if (outcome === 'failure') return throwError(() => new ApiError(429, {}));
          return of({
            items: outcome === 'success' ? [first] : [],
            total: outcome === 'success' ? 1 : 0,
            page: query.page ?? 1,
            pages: outcome === 'success' ? 1 : 0,
          });
        });
        next.click();
        await renderPending();
        await jest.advanceTimersByTimeAsync(220);
        await renderPending();
        expect(api.list).toHaveBeenCalledTimes(2);
        removed.next({
          items: [],
          total: outcome === 'empty' ? 0 : 1,
          page: 2,
          pages: outcome === 'empty' ? 0 : 1,
        });
        await renderPending();
        await jest.advanceTimersByTimeAsync(220);
        await renderPending();
        expect(api.list).toHaveBeenCalledTimes(3);
        expect(api.list).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1, limit: 20, scope: 'all' }),
        );
        expect(host.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('20');
        expect(navigation).not.toHaveBeenCalled();
        expect(router.url).toBe(originalUrl);
        expect(host.querySelector('bx-pagination a')).toBeNull();
        if (outcome === 'failure') {
          expect(host.querySelector('bx-error-state')).not.toBeNull();
          expect(host.querySelector('bx-pagination .range')).toBeNull();
        } else {
          expect(host.querySelector('bx-pagination .range')?.textContent?.trim()).toBe(
            outcome === 'success' ? '1–1 of 1' : '0–0 of 0',
          );
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('defaults to single selection, emits selected once and closes without selectedMany', async () => {
    await render(false);
    expect(fixture.componentInstance.multiple()).toBe(false);
    expect(host.querySelector('.asset input')).toBeNull();
    expect(
      host.querySelector(':scope > bx-dialog > dialog > .panel > footer')?.textContent?.trim(),
    ).toBe('');
    button('Use image').click();
    await settle(fixture);
    expect(single).toHaveBeenCalledTimes(1);
    expect(single).toHaveBeenCalledWith(first);
    expect(many).not.toHaveBeenCalled();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('projects the collapsible navigator into the fullscreen body and keeps selection through collapse and close', async () => {
    await render();
    const dialog = host.querySelector('dialog[data-placement="fullscreen"]');
    const panel = dialog?.querySelector(':scope > .panel');
    const body = panel?.querySelector(':scope > .scroll-region > .body');
    const navigator = body?.querySelector('bx-media-browser bx-media-navigator > aside');
    const toggle = navigator?.querySelector<HTMLButtonElement>('.navigator-toggle');
    const content = navigator?.querySelector('.navigator-content');
    if (!panel || !body || !navigator || !toggle || !content) {
      throw new Error('Missing projected fullscreen navigator');
    }
    expect(navigator.getAttribute('aria-label')).toBe('Folders');
    expect(navigator.hasAttribute('tabindex')).toBe(false);
    expect(panel.querySelector(':scope > .scroll-region > header')).not.toBeNull();
    expect(panel.querySelector(':scope > footer [role=status]')).not.toBeNull();
    expect(body.querySelector('footer [role=status]')).toBeNull();
    toggle.click();
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(content.classList.contains('expanded')).toBe(true);
    await select(first);
    toggle.click();
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(content.classList.contains('expanded')).toBe(false);
    expect(checkbox(first).checked).toBe(true);
    expect(summary()).toBe('1 selected');
    button('Confirm').click();
    await settle(fixture);
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([first]);
    expect(fixture.componentInstance.open()).toBe(false);
    expect(dialog?.hasAttribute('open')).toBe(false);
  });

  it.each(['checkbox', 'label', 'Space'])(
    'toggles once via %s and keeps the native state in sync with picked',
    async activation => {
      await render();
      const browser = fixture.debugElement.query(By.directive(MediaBrowser));
      const toggled = jest.fn();
      (browser.componentInstance as MediaBrowser).toggled.subscribe(toggled);
      const field = checkbox(first);
      const activate = (): void => {
        if (activation === 'label') {
          const label = field.closest('label');
          if (!label) throw new Error('Missing selection label');
          label.click();
        } else if (activation === 'Space') {
          field.focus();
          expect(document.activeElement).toBe(field);
          const options = { key: ' ', code: 'Space', bubbles: true, cancelable: true };
          expect(field.dispatchEvent(new KeyboardEvent('keydown', options))).toBe(true);
          expect(field.dispatchEvent(new KeyboardEvent('keyup', options))).toBe(true);
          // jsdom has no keyboard default actions: dispatch the native Space activation click.
          field.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }),
          );
        } else {
          field.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
          );
        }
      };

      activate();
      expect(toggled).toHaveBeenCalledTimes(1);
      expect(toggled).toHaveBeenLastCalledWith(first);
      expect(field.checked).toBe(true);
      await settle(fixture);
      expect(field.checked).toBe(true);
      expect(summary()).toBe('1 selected');
      expect((browser.componentInstance as MediaBrowser).picked()).toEqual([first]);

      activate();
      expect(toggled).toHaveBeenCalledTimes(2);
      expect(field.checked).toBe(false);
      await settle(fixture);
      expect(field.checked).toBe(false);
      expect(summary()).toBe('0 selected');
      expect((browser.componentInstance as MediaBrowser).picked()).toEqual([]);
    },
  );

  it.each(['ready', 'trashed', 'failed'] as const)(
    'keeps native selection pending until asynchronous validation finishes (%s)',
    async result => {
      await render();
      const response = new Subject<MediaAsset>();
      api.get.mockReturnValueOnce(response);
      const confirm = button('Confirm');
      checkbox(first).click();
      await settle(fixture);
      expect(checkbox(first).checked).toBe(true);
      expect(checkbox(first).disabled).toBe(false);
      expect(checkbox(second).disabled).toBe(false);
      expect(confirm.disabled).toBe(true);
      expect(summary()).toBe('0 selected');
      if (result === 'failed') response.error(new ApiError(500));
      else {
        response.next({ ...first, trashed: result === 'trashed' });
        response.complete();
      }
      await settle(fixture);
      expect(checkbox(first).checked).toBe(result === 'ready');
      expect(checkbox(first).disabled).toBe(false);
      expect(checkbox(second).disabled).toBe(false);
      expect(summary()).toBe(result === 'ready' ? '1 selected' : '0 selected');
      expect(many).not.toHaveBeenCalled();
    },
  );

  it('keeps focus and applies a second toggle made while the first check is in flight', async () => {
    await render();
    const response = new Subject<MediaAsset>();
    api.get.mockReturnValueOnce(response).mockReturnValueOnce(of(second));
    checkbox(first).focus();
    checkbox(first).click();
    await settle(fixture);
    expect(document.activeElement).toBe(checkbox(first));
    checkbox(second).click();
    await settle(fixture);
    expect(checkbox(first).checked).toBe(true);
    expect(checkbox(second).checked).toBe(true);
    expect(summary()).toBe('0 selected');
    response.next(first);
    response.complete();
    await settle(fixture);
    expect(summary()).toBe('2 selected');
    expect(checkbox(first).checked).toBe(true);
    expect(checkbox(second).checked).toBe(true);
    expect(host.querySelectorAll('.selection-order')).toHaveLength(2);
    expect(document.activeElement).toBe(checkbox(first));
  });

  it('keeps click order, renumbers after removal and appends a reselected image', async () => {
    await render();
    expect(button('Confirm').disabled).toBe(true);
    await select(second);
    await select(first);
    await select(third);
    expect(summary()).toBe('3 selected');
    expect(
      host
        .querySelector('[aria-label="Selection position 1"]')
        ?.closest('.asset')
        ?.getAttribute('data-media-id'),
    ).toBe(second.id);
    await select(second);
    expect(
      host
        .querySelector('[aria-label="Selection position 1"]')
        ?.closest('.asset')
        ?.getAttribute('data-media-id'),
    ).toBe(first.id);
    await select(second);
    expect(checkbox(third).getAttribute('aria-label')).toBe('third');
    expect(checkbox(first).getAttribute('aria-label')).toBe('Brand banner');
    expect(fixture.componentInstance.open()).toBe(true);
    button('Confirm').click();
    await settle(fixture);
    await settle(fixture);
    expect(many).toHaveBeenCalledTimes(1);
    expect(many).toHaveBeenCalledWith([first, third, second]);
    expect(single).not.toHaveBeenCalled();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('blocks max without checking the extra image, explains recovery and allows deselection', async () => {
    await render(true, 2);
    await select(second);
    await select(first);
    await select(third);
    expect(checkbox(third).checked).toBe(false);
    expect(summary()).toBe('2 selected');
    expect(host.querySelector('[role=alert]')?.textContent).toContain(
      'Choose up to 2 images. Remove one before choosing another.',
    );
    await select(first);
    expect(host.querySelector('[role=alert]')).toBeNull();
    api.get.mockImplementation((id: string) => of(rows.find(item => item.id === id) ?? first));
    await select(third);
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([second, third]);
  });

  it('blocks confirmation if a changed max is below the selection count', async () => {
    await render();
    await select(first);
    await select(second);
    fixture.componentRef.setInput('max', 1);
    await settle(fixture);
    button('Confirm').click();
    await settle(fixture);
    await settle(fixture);
    expect(many).not.toHaveBeenCalled();
    expect(fixture.componentInstance.open()).toBe(true);
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Choose up to 1 images.');
  });

  it.each(['Cancel', 'Escape', 'Close'])(
    '%s emits nothing and reopening resets selection',
    async action => {
      await render(true, 1);
      await select(first);
      await select(second);
      if (action === 'Cancel') button('Cancel').click();
      else if (action === 'Close') host.querySelector<HTMLButtonElement>('header button')?.click();
      else {
        // Native Escape closes the dialog and fires close; jsdom has no native key default actions.
        host.querySelector('dialog')?.close();
      }
      await settle(fixture);
      expect(fixture.componentInstance.open()).toBe(false);
      expect(single).not.toHaveBeenCalled();
      expect(many).not.toHaveBeenCalled();
      fixture.componentInstance.open.set(true);
      await settle(fixture);
      expect(summary()).toBe('0 selected');
      expect(checkbox(first).checked).toBe(false);
      expect(host.querySelector('[role=alert]')).toBeNull();
      expect(button('Confirm').disabled).toBe(true);
    },
  );

  it('keeps selection across folder, search, sort, page, size and view changes', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask', 'requestAnimationFrame'] });
    try {
      const folder = { id: 'folder', name: 'Gallery', parentId: null, version: 1, breadcrumbs: [] };
      api.folders.mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1 }));
      api.folder.mockReturnValue(of(folder));
      await configure();
      const router = TestBed.inject(Router);
      router.resetConfig([{ path: 'editor', component: PickerEditor }]);
      const outerUrl = '/editor?page=3&limit=24&q=outer#draft';
      const harness = await RouterTestingHarness.create(outerUrl);
      await settle(harness.fixture);
      const root = harness.routeNativeElement;
      const pickerNode = harness.routeDebugElement?.query(By.directive(MediaPicker));
      if (!root || !pickerNode) throw new Error('Missing routed picker');
      host = root;
      const picker = pickerNode.componentInstance as MediaPicker;
      many = jest.fn();
      picker.selectedMany.subscribe(many);
      const navigation = jest.spyOn(router, 'navigate');
      const location = TestBed.inject(Location);
      const push = jest.spyOn(location, 'go');
      const replace = jest.spyOn(location, 'replaceState');
      const sentinel = host.querySelector<HTMLInputElement>('[aria-label="Unsaved title"]');
      if (!sentinel) throw new Error('Missing unsaved form');
      sentinel.value = 'Keep this draft';
      const flush = async (): Promise<void> => {
        await settle(harness.fixture);
        await jest.advanceTimersByTimeAsync(220);
        await settle(harness.fixture);
      };
      checkbox(second).click();
      await flush();
      api.list.mockImplementation((query: MediaQuery) =>
        of({
          items: query.limit === 48 ? [first, third] : [third],
          total: 101,
          page: query.page ?? 1,
          pages: Math.ceil(101 / (query.limit ?? 20)),
        }),
      );
      button('Gallery').click();
      await flush();
      const search = host.querySelector<HTMLInputElement>('.search input');
      if (!search) throw new Error('Missing search');
      search.value = 'third';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ folder: 'folder', q: 'third' }),
      );
      checkbox(third).click();
      await flush();
      const sort = [...host.querySelectorAll('.tools bx-form-field')]
        .find(field => field.querySelector('label')?.textContent?.trim() === 'Sort by')
        ?.querySelector('select');
      if (!sort) throw new Error('Missing sort');
      sort.value = 'name';
      sort.dispatchEvent(new Event('change', { bubbles: true }));
      button('List').click();
      await flush();
      const next = host.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
      if (!next) throw new Error('Missing local next page button');
      expect(host.querySelector('bx-pagination a')).toBeNull();
      next.click();
      await flush();
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'name', page: 2 }));
      expect(checkbox(third).checked).toBe(true);
      expect(summary()).toBe('2 selected');
      const size = host.querySelector<HTMLSelectElement>('bx-pagination select');
      if (!size) throw new Error('Missing local size');
      size.value = '48';
      size.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          folder: 'folder',
          q: 'third',
          sort: 'name',
          page: 1,
          limit: 48,
        }),
      );
      expect(host.querySelector('bx-pagination a')).toBeNull();
      const resizedNext = host.querySelector<HTMLButtonElement>(
        'bx-pagination li:last-child button',
      );
      if (!resizedNext) throw new Error('Missing resized next control');
      resizedNext.click();
      await flush();
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 48 }));
      checkbox(first).click();
      await flush();
      expect(checkbox(first).checked).toBe(false);
      expect(checkbox(third).checked).toBe(true);
      expect(summary()).toBe('2 selected');
      expect(host.querySelector('footer [role=alert]')?.textContent).toBe(
        'Choose up to 2 images. Remove one before choosing another.',
      );
      expect(router.url).toBe(outerUrl);
      expect(sentinel.value).toBe('Keep this draft');
      expect(navigation).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      button('Confirm').click();
      await settle(fixture);
      expect(many).toHaveBeenCalledWith([second, third]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not select processing or failed items and explains why', async () => {
    api.list.mockReturnValue(
      of({
        items: [{ ...first, status: 'processing' }, { ...second, status: 'failed' }, third],
        total: 3,
        page: 1,
        pages: 1,
      }),
    );
    await render();
    expect(checkbox(first).disabled).toBe(true);
    expect(checkbox(second).disabled).toBe(true);
    expect(checkbox(third).disabled).toBe(false);
    expect(
      host.querySelector(`#${checkbox(first).getAttribute('aria-describedby')}`)?.textContent,
    ).toContain('Only ready images can be selected.');
    await select(first);
    await select(second);
    expect(summary()).toBe('0 selected');
    host
      .querySelector('.gallery')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(checkbox(third));
    // Even a forged chosen event must not invoke the single output in multiple mode.
    fixture.debugElement.query(By.css('bx-media-browser')).triggerEventHandler('chosen', third);
    expect(single).not.toHaveBeenCalled();
    expect(many).not.toHaveBeenCalled();
  });

  it('uploads with a picker-scoped API outside the admin shell and retains earlier choices until ready', async () => {
    const processing: MediaAsset = { ...third, status: 'processing' };
    const poll = new Subject<MediaAsset>();
    api.upload.mockReturnValue(of({ type: 'asset', asset: processing }));
    api.get.mockImplementation((id: string) =>
      id === third.id ? poll : of(rows.find(item => item.id === id) ?? first),
    );
    await render();
    expect(TestBed.inject(MediaAdminApi, null)).toBeNull();
    await select(first);
    api.list.mockReturnValue(
      of({ items: [first, second, processing], total: 3, page: 1, pages: 1 }),
    );
    const field = host.querySelector<HTMLInputElement>('input[type=file]');
    if (!field) throw new Error('Missing inline upload');
    const file = new File(['image'], 'third.png', { type: 'image/png' });
    Object.defineProperty(field, 'files', { value: [file] });
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(api.upload).toHaveBeenCalledWith(file, null, expect.objectContaining({}));
    expect(checkbox(third).disabled).toBe(true);
    expect(summary()).toBe('1 selected');
    api.list.mockReturnValue(of({ items: rows, total: 3, page: 1, pages: 1 }));
    poll.next(third);
    await settle(fixture);
    expect(checkbox(third).disabled).toBe(false);
    api.get.mockImplementation((id: string) => of(rows.find(item => item.id === id) ?? first));
    await select(third);
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([first, third]);
  });

  it('supports keyboard navigation and keyboard-generated checkbox activation', async () => {
    await render();
    const gallery = host.querySelector<HTMLElement>('.gallery');
    gallery?.focus();
    gallery?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(checkbox(first));
    // Native Space produces a click with detail 0. Playwright covers the actual browser key action.
    checkbox(first).dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true }));
    await settle(fixture);
    expect(summary()).toBe('1 selected');
    checkbox(first).dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(checkbox(third));
    checkbox(third).dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true }));
    await settle(fixture);
    expect(summary()).toBe('2 selected');
    expect(host.querySelector('footer [role=status]')?.getAttribute('aria-live')).toBe('polite');
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([first, third]);
  });

  it('does not load or emit without media access, including access revoked before confirmation', async () => {
    await render();
    await select(first);
    fixture.componentRef.setInput('permissions', []);
    await settle(fixture);
    expect(host.querySelector('.asset')).toBeNull();
    expect(button('Confirm').disabled).toBe(true);
    button('Confirm').click();
    await settle(fixture);
    expect(many).not.toHaveBeenCalled();
    expect(single).not.toHaveBeenCalled();
  });

  it('keeps the order of a multiple selection when an image is released in the picker', async () => {
    await render();
    fixture.componentRef.setInput('permissions', ['media.read', 'media.publish']);
    await settle(fixture);
    await select(second);
    await select(first);
    api.bulkItems.mockReturnValue(
      of({
        results: [
          {
            id: first.id,
            status: 'ok',
            item: { ...first, releaseState: 'public', version: first.version + 1 },
          },
        ],
        summary: { ok: 1, unchanged: 0, failed: 0 },
      }),
    );
    const tile = host.querySelector<HTMLElement>(`[data-media-id="${first.id}"]`);
    const release = [...(tile?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      item => item.textContent?.trim() === 'Release',
    );
    if (!release) throw new Error('Missing picker release');
    release.click();
    await settle(fixture);
    api.get.mockImplementation((id: string) =>
      of(
        id === first.id ? { ...first, releaseState: 'public', version: first.version + 1 } : second,
      ),
    );
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([
      second,
      { ...first, releaseState: 'public', version: first.version + 1 },
    ]);
  });
  it('disables trash in the picker drawer and removes a selection on a stale updated event', async () => {
    await render();
    fixture.componentRef.setInput('permissions', ['media.read', 'media.delete']);
    await settle(fixture);
    await select(second);
    await select(first);
    const tile = host.querySelector(`[data-media-id="${first.id}"]`);
    const details = [...(tile?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      item => item.textContent?.trim() === 'Show details',
    );
    if (!details) throw new Error('Missing picker details');
    details.click();
    await settle(fixture);
    expect(host.querySelector('bx-drawer dialog[open] bx-media-detail')).not.toBeNull();
    expect(host.querySelector('bx-media-detail .delete-action')).toBeNull();
    const detail = fixture.debugElement.query(By.directive(MediaDetail))
      .componentInstance as MediaDetail;
    expect(detail.permissions()).toContain('media.delete');
    expect(detail.lifecycle()).toBe(false);
    // A delayed lifecycle response must still invalidate the selection through the real drawer wiring.
    detail.updated.emit({ ...first, trashed: true });
    detail.closed.emit();
    await settle(fixture);
    expect(summary()).toBe('1 selected');
    const browser = fixture.debugElement.query(By.directive(MediaBrowser))
      .componentInstance as MediaBrowser;
    expect(browser.picked()).toEqual([second]);
    expect(checkbox(second).checked).toBe(true);
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([second]);
  });

  it('rejects stale trashed callbacks and removes a picked item that becomes trashed without changing order', async () => {
    await render();
    expect(api.list.mock.calls.every(([query]: [MediaQuery]) => query.trashed !== true)).toBe(true);
    const browser = fixture.debugElement.query(By.directive(MediaBrowser))
      .componentInstance as MediaBrowser;
    await select(second);
    await select(first);
    browser.toggled.emit({ ...third, trashed: true });
    browser.updated.emit({ ...first, trashed: true });
    await settle(fixture);
    button('Confirm').click();
    await settle(fixture);
    expect(many).toHaveBeenCalledWith([second]);
    fixture.componentInstance.open.set(true);
    fixture.componentRef.setInput('multiple', false);
    await settle(fixture);
    const singleBrowser = fixture.debugElement.query(By.directive(MediaBrowser))
      .componentInstance as MediaBrowser;
    singleBrowser.chosen.emit({ ...first, trashed: true });
    expect(single).not.toHaveBeenCalled();
    expect(fixture.componentInstance.open()).toBe(true);
  });
  it.each([false, true])(
    'refuses an image trashed by another operator at selection (multiple=%s)',
    async multiple => {
      await render(multiple);
      api.get.mockReturnValue(of({ ...first, trashed: true }));
      if (multiple) await select(first);
      else {
        const tile = host.querySelector<HTMLElement>(`[data-media-id="${first.id}"]`);
        if (!tile) throw new Error('Missing tile');
        [...tile.querySelectorAll<HTMLButtonElement>('button')]
          .find(row => row.textContent?.trim() === 'Use image')
          ?.click();
        await settle(fixture);
      }
      expect(single).not.toHaveBeenCalled();
      expect(many).not.toHaveBeenCalled();
      expect(fixture.componentInstance.open()).toBe(true);
      expect(host.textContent).toContain('This file is in the trash.');
      expect(host.textContent).toContain('The content cannot be saved');
    },
  );
  it.each(['trashed', 'missing'])('names a document that went %s during selection', async state => {
    await render(false);
    fixture.componentRef.setInput('kind', 'document');
    await settle(fixture);
    const file = { ...first, kind: 'document' as const, title: { en: 'Price list' } };
    api.get.mockReturnValueOnce(
      state === 'missing' ? throwError(() => new ApiError(404)) : of({ ...file, trashed: true }),
    );
    fixture.debugElement
      .query(By.directive(MediaBrowser))
      .injector.get(MediaBrowser)
      .chosen.emit(file);
    await settle(fixture);
    expect(single).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      'You cannot add “Price list”. Restore it in Media or choose another document.',
    );
  });
  it('rechecks ordered selections before confirmation and removes a newly trashed file', async () => {
    await render();
    await select(second);
    await select(first);
    api.get.mockImplementation((id: string) =>
      of(id === first.id ? { ...first, trashed: true } : second),
    );
    button('Confirm').click();
    await settle(fixture);
    expect(many).not.toHaveBeenCalled();
    expect(summary()).toBe('1 selected');
    expect(host.textContent).toContain('This file is in the trash.');
  });
});
