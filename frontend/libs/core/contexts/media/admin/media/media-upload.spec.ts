import { NgTemplateOutlet } from '@angular/common';
import { Component, inject, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { MediaAsset, MediaKind, MediaUploadEvent } from '@basic/api';
import { ApiError, MediaAdminApi } from '@basic/api';
import { FAKE_MEDIA } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { ADMIN_PAGE_FRAME, AdminPageLabel } from '@basic/features/admin-layout/admin-page-label';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { plainText } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { mediaConflict } from '../../api/media-conflict';

import { mediaFileKind } from './media-data';
import { MediaDuplicateDialog } from './media-duplicate-dialog';
import { MediaUpload } from './media-upload';
import { DOCK_AUTO_COLLAPSE_MS, MediaUploadDock } from './media-upload-dock';
import { MediaUploadQueue, type UploadItem } from './media-upload-queue';

@Component({
  imports: [MediaUpload, MediaUploadDock, NgTemplateOutlet],
  template: `<header><ng-container [ngTemplateOutlet]="label.actions()" /></header><bx-media-upload [folderId]="folderId()" [dock]="dock()" [mode]="mode()" [picked]="picked()" [kind]="kind()" (selected)="selected.emit($event)" (opened)="opened.emit($event)" />
    @if (dock() === 'fixed') { <bx-media-upload-dock [mode]="mode()" [picked]="picked()" (selected)="selected.emit($event)" (opened)="opened.emit($event)" /> }`,
})
class UploadHost {
  public readonly label = inject(AdminPageLabel);
  public readonly folderId = input<string | null>(null);
  public readonly dock = input<'fixed' | 'inline'>('fixed');
  public readonly mode = input<'library' | 'pick' | 'pickMany'>('library');
  public readonly picked = input<readonly MediaAsset[]>([]);
  public readonly kind = input<MediaKind>();
  public readonly selected = output<MediaAsset>();
  public readonly opened = output<MediaAsset>();
}
const FIRST = FAKE_MEDIA[0];
if (!FIRST) throw new Error('Missing media fixture');
beforeEach(() => polyfillDialog());
it('moves only the library picker to the page header and keeps the same file input', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: ADMIN_PAGE_FRAME, useValue: true },
      { provide: MediaAdminApi, useValue: {} },
      { provide: Router, useValue: { isActive: () => false } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const field = root.querySelector<HTMLInputElement>('input[type=file]');
  if (!field) throw new Error('Missing file input');
  const choose = jest.spyOn(field, 'click');
  expect(root.querySelector('bx-file-drop button')).toBeNull();
  root.querySelector<HTMLButtonElement>(':scope > header button')?.click();
  expect(choose).toHaveBeenCalledTimes(1);
  fixture.componentRef.setInput('mode', 'pick');
  await settle(fixture);
  expect(root.querySelector(':scope > header button')).toBeNull();
  root.querySelector<HTMLButtonElement>('bx-file-drop button')?.click();
  expect(choose).toHaveBeenCalledTimes(2);
});

it('queues multiple file-dialog selections into the captured folder with an accessible button alternative', async () => {
  const stream = new Subject<MediaUploadEvent>();
  const upload = jest
    .fn<ReturnType<MediaAdminApi['upload']>, Parameters<MediaAdminApi['upload']>>()
    .mockReturnValue(stream);
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get: () => of(FIRST) } },
      {
        provide: Router,
        useValue: { isActive: () => false, navigate: jest.fn().mockResolvedValue(true) },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  fixture.componentRef.setInput('folderId', 'current');
  await settle(fixture);
  const field = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
    'input[type=file]',
  );
  if (!field) throw new Error('Missing file input');
  Object.defineProperty(field, 'files', {
    value: [
      new File(['a'], 'one.png', { type: 'image/png' }),
      new File(['b'], 'two.png', { type: 'image/png' }),
    ],
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
  expect(upload).toHaveBeenCalledTimes(2);
  expect(upload.mock.calls.map(call => call[1])).toEqual(['current', 'current']);
  expect(field.multiple).toBe(true);
  expect((fixture.nativeElement as HTMLElement).textContent).toContain('0 of 2 finished');
  const queue = TestBed.inject(MediaUploadQueue);
  fixture.destroy();
  expect(stream.observed).toBe(true);
  stream.next({ type: 'asset', asset: FIRST });
  expect(queue.ready()).toBe(2);
});

it.each(['pick', 'pickMany'] as const)(
  'selects only ready images in %s mode without opening the viewer',
  async mode => {
    const items = signal<readonly UploadItem[]>(
      [
        FIRST,
        { ...FIRST, kind: 'document' as const },
        { ...FIRST, status: 'processing' as const },
        { ...FIRST, status: 'failed' as const },
        { ...FIRST, trashed: true },
      ].map((asset, key) => ({
        key: key + 1,
        batchId: 1,
        operationId: String(key),
        asset,
        state: asset.status,
        retryable: false,
        folderId: null,
        file: new File(['a'], `file-${key}.png`),
      })),
    );
    TestBed.configureTestingModule({
      imports: [UploadHost],
      providers: [
        provideCoreTexts(),
        { provide: MediaAdminApi, useValue: {} },
        {
          provide: MediaUploadQueue,
          useValue: {
            items,
            ready: () => 2,
            active: () => 0,
            cooldown: () => 0,
          },
        },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(UploadHost);
    fixture.componentRef.setInput('mode', mode);
    const selected = jest.fn();
    const opened = jest.fn();
    fixture.componentInstance.selected.subscribe(selected);
    fixture.componentInstance.opened.subscribe(opened);
    await settle(fixture);
    const host = fixture.nativeElement as HTMLElement;
    const button = host.querySelector<HTMLButtonElement>('.queue li .buttons button');
    expect(host.querySelector('.open-upload')).toBeNull();
    expect(host.querySelector('strong.name')?.textContent).toContain('file-0.png');
    expect(
      [...host.querySelectorAll('.buttons button')].map(item => item.textContent?.trim()),
    ).toEqual([mode === 'pick' ? 'Use image' : 'Select image', 'Cancel', 'Cancel']);
    expect(button?.getAttribute('aria-label')).toBe(
      `${mode === 'pick' ? 'Use image' : 'Select image'}: file-0.png`,
    );
    expect(button?.getAttribute('aria-pressed')).toBe(mode === 'pickMany' ? 'false' : null);
    button?.click();
    expect(selected).toHaveBeenCalledWith(FIRST);
    expect(opened).not.toHaveBeenCalled();
    fixture.componentRef.setInput('picked', [FIRST]);
    await settle(fixture);
    expect(button?.getAttribute('aria-pressed')).toBe(mode === 'pickMany' ? 'true' : null);
  },
);
it('shows the queue in a collapsible dock outside the page flow and closes it once finished (#970)', async () => {
  const upload = jest
    .fn<ReturnType<MediaAdminApi['upload']>, Parameters<MediaAdminApi['upload']>>()
    .mockReturnValue(of({ type: 'asset', asset: FIRST }));
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get: () => of(FIRST) } },
      {
        provide: Router,
        useValue: { isActive: () => false, navigate: jest.fn().mockResolvedValue(true) },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  expect(host.querySelector('.dock')).toBeNull();
  const field = host.querySelector<HTMLInputElement>('input[type=file]');
  if (!field) throw new Error('Missing file input');
  Object.defineProperty(field, 'files', {
    value: [new File(['a'], 'one.png', { type: 'image/png' })],
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
  const opened = jest.fn();
  fixture.componentInstance.opened.subscribe(opened);
  host.querySelector<HTMLButtonElement>('.open-upload')?.click();
  await settle(fixture);
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/media'], {
    queryParams: { id: FIRST.id },
  });
  expect(host.querySelector('bx-file-drop input')?.getAttribute('accept')).toContain(
    'application/pdf',
  );
  const dock = host.querySelector('.dock');
  expect(dock?.textContent).toContain('1 of 1 finished');
  const toggle = [...(dock?.querySelectorAll('button') ?? [])].find(item =>
    item.textContent?.includes('Collapse upload list'),
  );
  toggle?.click();
  await settle(fixture);
  expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(true);
  expect(dock?.textContent).toContain('Expand upload list');
  [...(dock?.querySelectorAll('button') ?? [])]
    .find(item => item.textContent?.trim() === 'Close')
    ?.click();
  await settle(fixture);
  expect(host.querySelector('.dock')).toBeNull();
});

it('keeps the dock in the flow inside a picker dialog (#970)', async () => {
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload: jest.fn().mockReturnValue(new Subject()) } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  fixture.componentRef.setInput('dock', 'inline');
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  const field = host.querySelector<HTMLInputElement>('input[type=file]');
  if (!field) throw new Error('Missing file input');
  Object.defineProperty(field, 'files', {
    value: [new File(['a'], 'one.png', { type: 'image/png' })],
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
  expect(host.querySelector('.dock')?.classList.contains('inline')).toBe(true);
});

it('routes dropped files through shared file-drop validation without uploading invalid types', async () => {
  const upload = jest.fn().mockReturnValue(new Subject());
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get: () => of(FIRST) } },
      {
        provide: Router,
        useValue: { isActive: () => false, navigate: jest.fn().mockResolvedValue(true) },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  await settle(fixture);
  const drop = (fixture.nativeElement as HTMLElement).querySelector('bx-file-drop .drop-zone');
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: [new File(['text'], 'bad.txt', { type: 'text/plain' })] },
  });
  drop?.dispatchEvent(event);
  await settle(fixture);
  expect(upload).not.toHaveBeenCalled();
  expect((fixture.nativeElement as HTMLElement).querySelector('.problem')?.textContent).toContain(
    'Choose a JPEG, PNG or WebP image or a PDF document.',
  );
  expect((fixture.nativeElement as HTMLElement).querySelector('.open-upload')).toBeNull();
});

it('uploads and offers documents only in a picker of a document', async () => {
  const document = { ...FIRST, kind: 'document' as const, status: 'ready' as const };
  const upload = jest
    .fn<ReturnType<MediaAdminApi['upload']>, Parameters<MediaAdminApi['upload']>>()
    .mockReturnValue(of({ type: 'asset', asset: document }));
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload } },
      { provide: Router, useValue: { isActive: () => false } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  fixture.componentRef.setInput('mode', 'pick');
  fixture.componentRef.setInput('dock', 'inline');
  fixture.componentRef.setInput('kind', 'document');
  const selected = jest.fn();
  fixture.componentInstance.selected.subscribe(selected);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  const field = host.querySelector<HTMLInputElement>('input[type=file]');
  if (!field) throw new Error('Missing file input');
  expect(field.accept).toBe('application/pdf');
  expect(host.querySelector('bx-file-drop')?.textContent).toContain('Drop documents here');
  expect(host.textContent).not.toMatch(/image/i);

  const picture = new File(['a'], 'one.png', { type: 'image/png' });
  const file = new File(['%PDF-1.4'], 'catalogue.pdf', { type: 'application/pdf' });
  Object.defineProperty(field, 'files', { value: [picture, file] });
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
  expect(upload.mock.calls.map(call => call[0])).toEqual([file]);
  expect(host.querySelector('.problem')?.textContent).toBe('Choose a PDF document.');
  const use = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Use document: catalogue.pdf"]',
  );
  use?.click();
  expect(selected).toHaveBeenCalledWith(document);
  await useLanguage('es');
  await settle(fixture);
  expect([...host.querySelectorAll('.state')].map(node => node.textContent?.trim())).toEqual([
    'Error',
    'Listo',
  ]);
});

/** Holds back the dock's auto-collapse timer so a test runs it when it chooses instead of waiting four seconds. */
function holdAutoCollapse(): { readonly fire: () => void; readonly pending: () => number } {
  const held: (() => void)[] = [];
  const real = globalThis.setTimeout.bind(globalThis);

  jest.spyOn(globalThis, 'setTimeout').mockImplementation(((
    handler: () => void,
    delay?: number,
    ...rest: unknown[]
  ) => {
    if (delay === DOCK_AUTO_COLLAPSE_MS) {
      held.push(handler);
      return 0;
    }
    return real(handler, delay, ...rest);
  }) as typeof setTimeout);

  return { fire: () => held.splice(0).forEach(handler => handler()), pending: () => held.length };
}

async function uploadOne(upload: jest.Mock): Promise<{
  fixture: ReturnType<typeof TestBed.createComponent<UploadHost>>;
  host: HTMLElement;
}> {
  TestBed.configureTestingModule({
    imports: [UploadHost],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get: () => of(FIRST) } },
      {
        provide: Router,
        useValue: { isActive: () => false, navigate: jest.fn().mockResolvedValue(true) },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(UploadHost);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  const field = host.querySelector<HTMLInputElement>('input[type=file]');
  if (!field) throw new Error('Missing file input');
  Object.defineProperty(field, 'files', {
    configurable: true,
    value: [new File(['a'], 'one.png', { type: 'image/png' })],
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);

  return { fixture, host };
}

describe('the floating upload dock', () => {
  afterEach(() => jest.restoreAllMocks());

  it('minimises itself a few seconds after every upload succeeded, and a new upload opens it again', async () => {
    const timers = holdAutoCollapse();
    const upload = jest.fn().mockReturnValue(of({ type: 'asset', asset: FIRST }));
    const { fixture, host } = await uploadOne(upload);

    expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(false);
    expect(timers.pending()).toBe(1);
    timers.fire();
    await settle(fixture);
    expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(true);
    expect(host.querySelector('.dock')?.textContent).toContain('Expand upload list');
    expect(host.querySelector('.queue-summary')?.textContent?.trim()).toBe('1 of 1 finished');

    const field = host.querySelector<HTMLInputElement>('input[type=file]');
    upload.mockReturnValue(new Subject());
    Object.defineProperty(field, 'files', {
      configurable: true,
      value: [new File(['b'], 'two.png', { type: 'image/png' })],
    });
    field?.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(false);
  });

  it.each([400, 415, 500, 503])(
    'counts an HTTP %s upload as failed and stays open',
    async status => {
      const timers = holdAutoCollapse();
      const upload = jest
        .fn()
        .mockReturnValue(throwError(() => ({ status, error: { detail: 'broken' } })));
      const { fixture, host } = await uploadOne(upload);

      upload.mockReturnValue(of({ type: 'asset', asset: FIRST }));
      const queue = TestBed.inject(MediaUploadQueue);
      queue.enqueue([new File(['b'], 'two.png', { type: 'image/png' })], null, {
        upload,
        get: jest.fn(),
        regenerate: jest.fn(),
      });
      await settle(fixture);

      expect(queue.finished()).toBe(1);
      expect(host.querySelector('.queue-summary')?.textContent?.trim()).toBe(
        '1 of 2 finished, 1 failed',
      );
      expect(host.querySelector('.problem')).not.toBeNull();
      expect(timers.pending()).toBe(0);
      expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(false);

      queue.retry(queue.items()[0]?.key ?? 0);
      await settle(fixture);

      expect(queue.finished()).toBe(2);
      expect(host.querySelector('.queue-summary')?.textContent?.trim()).toBe('2 of 2 finished');
      expect(host.querySelector('.problem')).toBeNull();
    },
  );

  it('shows a pending duplicate decision in the shared dock without auto-collapsing', async () => {
    const timers = holdAutoCollapse();
    const upload = jest.fn().mockReturnValue(
      throwError(
        () =>
          new ApiError(409, {
            code: 'media_duplicate',
            media: {
              duplicate: { id: FIRST.id, filename: 'existing.png', version: 1, canReplace: false },
            },
          }),
      ),
    );
    const { host } = await uploadOne(upload);

    expect(TestBed.inject(MediaUploadQueue).items()[0]?.state).toBe('decision');
    expect(host.querySelector('bx-media-upload .dock')).toBeNull();
    const dock = host.querySelector('bx-media-upload-dock .dock');
    expect(dock).not.toBeNull();
    expect(dock?.querySelector('.queue')?.hasAttribute('hidden')).toBe(false);
    expect(
      [...(dock?.querySelectorAll('button') ?? [])].map(button => button.textContent?.trim()),
    ).toContain('Review duplicate');
    expect(timers.pending()).toBe(0);
  });

  it("does not minimise while the focus is inside its list, and keeps a person's own choice", async () => {
    const timers = holdAutoCollapse();
    const upload = jest.fn().mockReturnValue(of({ type: 'asset', asset: FIRST }));
    const { fixture, host } = await uploadOne(upload);
    const open = host.querySelector<HTMLButtonElement>('.queue .open-upload button');

    open?.focus();
    timers.fire();
    await settle(fixture);
    expect(host.querySelector('.queue')?.hasAttribute('hidden')).toBe(false);
    expect(document.activeElement).toBe(open);
  });

  it('pads the page by its own height plus the gap while it floats, and stops when it is closed', async () => {
    holdAutoCollapse();
    jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ height: 200 } as DOMRect);
    const upload = jest.fn().mockReturnValue(of({ type: 'asset', asset: FIRST }));
    const { fixture, host } = await uploadOne(upload);

    expect(document.documentElement.style.getPropertyValue('--bx-dock-inset')).toBe('216px');
    [...host.querySelectorAll('.dock button')]
      .find(item => item.textContent?.trim() === 'Close')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle(fixture);
    expect(document.documentElement.style.getPropertyValue('--bx-dock-inset')).toBe('');
  });
});

it('defers a duplicate on close, escapes both filenames and starts on Skip with batch unchecked', async () => {
  TestBed.configureTestingModule({
    imports: [MediaDuplicateDialog],
    providers: [provideCoreTexts()],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(MediaDuplicateDialog);
  fixture.componentRef.setInput('item', {
    key: 1,
    batchId: 1,
    operationId: 'operation',
    file: new File(['a'], '<img src=x>.png'),
    folderId: null,
    state: 'decision',
    duplicate: {
      id: FIRST.id,
      filename: '<script>existing</script>.png',
      version: 1,
      canReplace: false,
    },
  });
  fixture.componentRef.setInput('open', true);
  const chosen = jest.fn();
  fixture.componentInstance.chosen.subscribe(chosen);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  const skip = host.querySelector<HTMLButtonElement>('.duplicate-skip button');
  expect(document.activeElement).toBe(skip);
  expect(host.querySelector<HTMLInputElement>('bx-checkbox input')?.checked).toBe(false);
  expect(host.querySelector('img, script')).toBeNull();
  expect(host.textContent).toContain('<script>existing</script>.png');
  expect(
    [...host.querySelectorAll('button')].map(button => button.textContent?.trim()),
  ).not.toContain('Replace');
  expect(host.textContent).not.toContain('Replace updates');
  host.querySelector<HTMLButtonElement>('bx-icon-button button')?.click();
  await settle(fixture);
  expect(chosen).not.toHaveBeenCalled();
  expect(fixture.componentInstance.open()).toBe(false);
});

it('refreshes the duplicate version before Replace and closes the completed decision dialog', async () => {
  const upload = jest.fn().mockReturnValue(
    throwError(
      () =>
        new ApiError(409, {
          code: 'media_duplicate',
          media: { duplicate: { id: FIRST.id, filename: 'old.png', version: 1, canReplace: true } },
        }),
    ),
  );
  const get = jest.fn().mockReturnValue(of({ ...FIRST, version: 4 }));
  TestBed.configureTestingModule({
    imports: [MediaUploadDock],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(MediaUploadDock);
  const queue = TestBed.inject(MediaUploadQueue);
  queue.enqueue([new File(['a'], 'incoming.png', { type: 'image/png' })], null, {
    upload,
    get,
    regenerate: jest.fn(),
  });
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  [...host.querySelectorAll('button')]
    .find(button => button.textContent?.trim() === 'Review duplicate')
    ?.click();
  await settle(fixture);
  expect(get).toHaveBeenCalledWith(FIRST.id);
  expect(host.querySelector<HTMLDialogElement>('dialog')?.open).toBe(true);
  upload.mockReturnValue(of({ type: 'asset', asset: { ...FIRST, version: 6 } }));
  [...host.querySelectorAll('button')]
    .find(button => button.textContent?.trim() === 'Replace')
    ?.click();
  await settle(fixture);
  expect(upload).toHaveBeenLastCalledWith(expect.any(File), null, {
    operationId: queue.items()[0]?.operationId,
    duplicateAction: 'replace',
    replaceId: FIRST.id,
    version: 4,
  });
  expect(host.querySelector<HTMLDialogElement>('dialog')?.open).toBe(false);
  expect(queue.items()[0]).toMatchObject({ state: 'ready', asset: { id: FIRST.id } });
});

it('offers Replace for a writable duplicate and emits the explicit choice', async () => {
  TestBed.configureTestingModule({
    imports: [MediaDuplicateDialog],
    providers: [provideCoreTexts()],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(MediaDuplicateDialog);
  fixture.componentRef.setInput('item', {
    key: 1,
    batchId: 1,
    operationId: 'operation',
    file: new File(['a'], 'incoming.png'),
    folderId: null,
    state: 'decision',
    duplicate: { id: FIRST.id, filename: 'existing.png', version: 3, canReplace: true },
  });
  fixture.componentRef.setInput('open', true);
  const chosen = jest.fn();
  fixture.componentInstance.chosen.subscribe(chosen);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  const replace = [...host.querySelectorAll('button')].find(
    button => button.textContent?.trim() === 'Replace',
  );
  expect(replace?.disabled).toBe(false);
  expect(host.textContent).toContain('keeps its links, descriptions and folder');
  expect(host.textContent).not.toContain('later update');
  replace?.click();
  expect(chosen).toHaveBeenCalledWith('replace');
});

it('parses and explains a trashed duplicate as escaped text without replacement or batch shortcuts', async () => {
  TestBed.configureTestingModule({
    imports: [MediaDuplicateDialog],
    providers: [provideCoreTexts()],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(MediaDuplicateDialog);
  const duplicate = mediaConflict({
    duplicate: {
      id: FIRST.id,
      filename: '<img src=x onerror=alert(1)>.pdf',
      version: 3,
      canReplace: true,
      trashed: true,
    },
  }).duplicate;
  expect(duplicate).toMatchObject({ trashed: true, canReplace: false });
  expect(mediaConflict({ duplicate: { ...duplicate, trashed: 'true' } }).duplicate).toBeUndefined();
  fixture.componentRef.setInput('item', {
    key: 1,
    batchId: 1,
    operationId: 'one',
    file: new File(['pdf'], 'new.pdf'),
    folderId: null,
    state: 'decision',
    duplicate,
  } satisfies UploadItem);
  fixture.componentInstance.open.set(true);
  await settle(fixture);
  const host = fixture.nativeElement as HTMLElement;
  expect(host.textContent).toContain('This file is in Trash.');
  expect(host.textContent).toContain('<img src=x onerror=alert(1)>.pdf');
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('bx-checkbox')).toBeNull();
  expect(
    [...host.querySelectorAll('button')].map(button => button.textContent?.trim()),
  ).not.toContain('Replace existing');
  expect(host.querySelectorAll('[dialog-actions] bx-button')).toHaveLength(1);
});

it.each([
  [['image', 'image'], 'Image uploaded.'],
  [['document', 'document'], 'Document uploaded.'],
  [['document', 'image'], 'Files uploaded.'],
] as const)('says what was uploaded: %s', async (kinds, message) => {
  const upload = jest.fn((file: File) =>
    of({
      type: 'asset' as const,
      asset: { ...FIRST, id: file.name, kind: mediaFileKind(file) },
    }),
  );
  const get = jest.fn();
  TestBed.configureTestingModule({
    imports: [MediaUploadDock],
    providers: [
      provideCoreTexts(),
      MediaUploadQueue,
      { provide: MediaAdminApi, useValue: { upload, get } },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(MediaUploadDock);
  TestBed.inject(MediaUploadQueue).enqueue(
    kinds.map((kind, at) => {
      const type = kind === 'document' ? 'application/pdf' : 'image/png';
      return new File([kind], `file-${at}`, { type });
    }),
    null,
    { upload, get, regenerate: jest.fn() },
  );
  await settle(fixture);
  await settle(fixture);
  expect(
    TestBed.inject(ToastService)
      .toasts()
      .map(toast => toast.message),
  ).toEqual([message]);
});

it.each(SUPPORTED_LOCALES)(
  'speaks of a document in the %s dialog for a duplicate PDF',
  async locale => {
    TestBed.configureTestingModule({
      imports: [MediaDuplicateDialog],
      providers: [provideCoreTexts()],
    });
    await useLanguage(locale);
    const fixture = TestBed.createComponent(MediaDuplicateDialog);
    const words = async (type: string, trashed: boolean): Promise<string> => {
      fixture.componentRef.setInput('item', {
        key: 1,
        batchId: 1,
        operationId: 'one',
        file: new File(['a'], 'new', { type }),
        folderId: null,
        state: 'decision',
        duplicate: { id: FIRST.id, filename: 'old', version: 1, canReplace: false, trashed },
      } satisfies UploadItem);
      fixture.componentInstance.open.set(true);
      await settle(fixture);
      return plainText(fixture.nativeElement as HTMLElement);
    };
    for (const trashed of [false, true]) {
      const image = await words('image/png', trashed);
      const document = await words('application/pdf', trashed);
      // Heading and explanation each name the document; the sentences for a file never do.
      expect(document.match(/do[ck]ument/gi)?.length).toBeGreaterThanOrEqual(2);
      expect(image).not.toMatch(/do[ck]ument/i);
    }
  },
);
