import { TestBed } from '@angular/core/testing';
import { ApiError, type MediaAdminApi, type MediaUploadEvent } from '@basic/api';
import { FAKE_MEDIA } from '@basic/api/fake';
import { of, Subject, throwError } from 'rxjs';

import { MediaUploadQueue } from './media-upload-queue';

const asset = FAKE_MEDIA[0];
if (!asset) throw new Error('Missing media fixture');
const api = {
  upload: jest.fn<ReturnType<MediaAdminApi['upload']>, Parameters<MediaAdminApi['upload']>>(),
  get: jest.fn(),
  regenerate: jest.fn(),
};
const files = (): File[] =>
  Array.from(
    { length: 5 },
    (_, index) => new File(['image'], `image-${index}.png`, { type: 'image/png' }),
  );
function setup(): MediaUploadQueue {
  TestBed.configureTestingModule({
    providers: [MediaUploadQueue],
  });
  return TestBed.inject(MediaUploadQueue);
}
describe('media upload queue', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    api.upload.mockReset();
    api.get.mockReset();
    api.regenerate.mockReset();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });
  it('marks a refused upload failed without claiming a missing permission', () => {
    api.upload.mockReturnValue(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), 'folder-one', api);
    expect(queue.items()[0]?.state).toBe('failed');
    expect(queue.items()[0]?.error).toBeUndefined();
  });

  it('keeps valid uploads and rejects unsupported or oversized files without sending them', () => {
    api.upload.mockReturnValue(new Subject<MediaUploadEvent>());
    const valid = files().slice(0, 1);
    const unsupported = new File(['text'], 'notes.txt', { type: 'text/plain' });
    const oversized = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.png', {
      type: 'image/png',
    });
    const queue = setup();
    queue.enqueue([...valid, unsupported, oversized], 'folder-one', api);
    expect(queue.items().map(row => row.state)).toEqual(['uploading', 'failed', 'failed']);
    expect(queue.finished()).toBe(0);
    expect(queue.ready()).toBe(0);
    expect(queue.items()[1]).toMatchObject({
      file: unsupported,
      folderId: 'folder-one',
      retryable: false,
      error: 'media.error.type',
    });
    expect(queue.items()[2]).toMatchObject({
      file: oversized,
      folderId: 'folder-one',
      retryable: false,
      error: 'media.error.tooLarge',
    });
    for (const item of queue.items().filter(row => row.state === 'failed')) queue.retry(item.key);
    expect(api.upload).toHaveBeenCalledTimes(1);
    expect(api.upload.mock.calls.every(call => valid.includes(call[0]))).toBe(true);
  });
  it('sends a PDF document like an image and takes a document that is ready at once as finished', () => {
    const stream = new Subject<MediaUploadEvent>();
    api.upload.mockReturnValue(stream);
    const queue = setup();
    const pdf = new File(['%PDF-1.4'], 'catalogue.pdf', { type: 'application/pdf' });
    queue.enqueue([pdf], null, api);
    expect(api.upload).toHaveBeenCalledWith(pdf, null, {
      operationId: queue.items()[0]?.operationId,
      duplicateAction: 'detect',
    });
    stream.next({ type: 'asset', asset: { ...asset, kind: 'document', status: 'ready' } });
    expect(queue.items()[0]).toMatchObject({ state: 'ready', asset: { id: asset.id } });
    expect(api.get).not.toHaveBeenCalled();
  });
  it.each([
    ['document', 'picture.png', 'image/png'],
    ['image', 'catalogue.pdf', 'application/pdf'],
  ] as const)('takes only the kind of its picker: %s', (accepts, name, type) => {
    const queue = setup();
    const file = new File(['x'], name, { type });
    queue.enqueue([file], null, api, accepts);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', error: 'media.error.type', accepts });
    queue.retry(queue.items()[0]?.key ?? 0);
    expect(api.upload).not.toHaveBeenCalled();
  });
  it('limits concurrent work to three, captures folders, reports unknown totals and continues after partial failure', () => {
    const streams: Subject<MediaUploadEvent>[] = [];
    api.upload.mockImplementation(() => {
      const stream = new Subject<MediaUploadEvent>();
      streams.push(stream);
      return stream;
    });
    const queue = setup();
    queue.enqueue(files(), 'folder-one', api);
    expect(api.upload).toHaveBeenCalledTimes(3);
    expect(queue.items().map(row => row.state)).toEqual([
      'uploading',
      'uploading',
      'uploading',
      'waiting',
      'waiting',
    ]);
    streams[0]?.next({ type: 'progress', loaded: 4 });
    expect(queue.items()[0]?.progress).toBeUndefined();
    streams[0]?.next({ type: 'progress', loaded: 4, total: 8 });
    expect(queue.items()[0]?.progress).toBe(50);
    streams[1]?.error(new ApiError(507));
    expect(queue.items()[1]).toMatchObject({ state: 'failed', error: 'media.error.capacity' });
    expect(api.upload).toHaveBeenCalledTimes(4);
    streams[0]?.next({ type: 'asset', asset });
    expect(api.upload).toHaveBeenCalledTimes(5);
    expect(api.upload.mock.calls.every(call => call[1] === 'folder-one')).toBe(true);
    expect(queue.ready()).toBe(1);
  });
  it.each([429, 503])('honours Retry-After for %s and waits for an operator retry', status => {
    api.upload.mockReturnValue(throwError(() => new ApiError(status, { retryAfter: 5 })));
    const queue = setup();
    const selected = files().slice(0, 1);
    queue.enqueue(selected, null, api);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', file: selected[0] });
    expect(queue.items()[0]?.file.size).toBeGreaterThan(0);
    expect(queue.finished()).toBe(0);
    expect(queue.active()).toBe(0);
    const key = queue.items()[0]?.key ?? 0;
    queue.retry(key);
    expect(api.upload).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(5000);
    expect(api.upload).toHaveBeenCalledTimes(1);
    api.upload.mockReturnValue(of({ type: 'asset', asset }));
    queue.retry(key);
    expect(api.upload).toHaveBeenCalledTimes(2);
    expect(api.regenerate).not.toHaveBeenCalled();
    expect(queue.ready()).toBe(1);
  });
  it('keeps each batch API for waiting uploads, duplicate decisions, regeneration and polling', () => {
    const stream = new Subject<MediaUploadEvent>();
    api.upload.mockReturnValue(stream);
    const otherAsset = { ...asset, id: 'other-picker' };
    const other = {
      upload: jest
        .fn()
        .mockReturnValue(of({ type: 'asset', asset: { ...otherAsset, status: 'processing' } })),
      get: jest.fn().mockReturnValue(of(otherAsset)),
      regenerate: jest.fn(),
    };
    const queue = setup();
    queue.enqueue(files().slice(0, 3), 'first-folder', api);
    queue.enqueue(files().slice(0, 1), 'other-folder', other);
    expect(other.upload).not.toHaveBeenCalled();
    stream.error(
      new ApiError(409, {
        code: 'media_duplicate',
        media: { duplicate: { id: asset.id, filename: 'same.png', version: 1, canReplace: false } },
      }),
    );
    expect(other.upload).toHaveBeenCalledWith(expect.any(File), 'other-folder', {
      operationId: queue.items()[3]?.operationId,
      duplicateAction: 'detect',
    });
    api.upload.mockReturnValue(of({ type: 'asset', asset: { ...asset, status: 'failed' } }));
    const key = queue.items()[0]?.key ?? 0;
    queue.resolve(key, 'keep_both');
    expect(api.upload).toHaveBeenLastCalledWith(expect.any(File), 'first-folder', {
      operationId: queue.items()[0]?.operationId,
      duplicateAction: 'keep_both',
    });
    api.regenerate.mockReturnValue(of({ ...asset, status: 'processing' }));
    api.get.mockReturnValue(of(asset));
    queue.retry(key);
    jest.advanceTimersByTime(1);
    expect(api.regenerate).toHaveBeenCalledWith(asset.id, asset.version);
    expect(api.get).toHaveBeenCalledWith(asset.id);
    expect(other.get).toHaveBeenCalledWith(otherAsset.id);
    expect(other.regenerate).not.toHaveBeenCalled();
    expect(other.upload).toHaveBeenCalledTimes(1);
    expect(queue.items().map(item => item.state)).toEqual([
      'ready',
      'decision',
      'decision',
      'ready',
    ]);
  });
  it.each([
    ['image_invalid', 'media.error.processing'],
    ['processing_unavailable', 'media.error.processingUnavailable'],
    ['result_unavailable', 'media.error.processingUnavailable'],
  ])('shows the processing failure %s and regenerates its retained original', (code, message) => {
    const failed = { ...asset, status: 'failed' as const, error: { code }, variants: [] };
    api.upload.mockReturnValue(of({ type: 'asset', asset: { ...asset, status: 'processing' } }));
    api.get.mockReturnValue(of(failed));
    api.regenerate.mockReturnValue(of(asset));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), null, api);
    jest.advanceTimersByTime(1);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', error: message, asset: failed });
    expect(queue.finished()).toBe(0);
    api.get.mockReturnValue(of(asset));
    queue.retry(queue.items()[0]?.key ?? 0);
    expect(api.regenerate).toHaveBeenCalledWith(failed.id, failed.version);
    expect(api.upload).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(queue.items()[0]?.state).toBe('ready');
  });
  it('says that a replacement was refused for want of an alt text', () => {
    const refused = {
      ...asset,
      regeneration: { status: 'failed' as const, attempts: 1, error: 'alt_missing' },
    };
    api.upload.mockReturnValue(of({ type: 'asset', asset: refused }));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), null, api);
    expect(queue.items()[0]).toMatchObject({
      state: 'failed',
      error: 'media.regeneration.altMissing',
    });
  });
  it.each(['succeeded', 'failed'] as const)(
    'regenerates a failed conversion and polls queued and processing states until %s',
    status => {
      const failed = { ...asset, status: 'failed' as const, variants: [], version: 7 };
      const queued = {
        ...failed,
        version: 8,
        regeneration: { status: 'queued' as const, attempts: 0, error: null },
      };
      const processing = {
        ...queued,
        regeneration: { status: 'processing' as const, attempts: 1, error: null },
      };
      const finished = {
        ...(status === 'succeeded' ? asset : failed),
        regeneration: {
          status,
          attempts: 1,
          error: status === 'failed' ? 'conversion_failed' : null,
        },
      };
      api.upload.mockReturnValue(of({ type: 'asset', asset: failed }));
      const regeneration = new Subject<typeof queued>();
      api.regenerate.mockReturnValue(regeneration);
      api.get
        .mockReturnValueOnce(of(queued))
        .mockReturnValueOnce(of(processing))
        .mockReturnValue(of(finished));
      const queue = setup();
      queue.enqueue(files().slice(0, 1), 'folder-one', api);
      expect(queue.items()[0]?.state).toBe('failed');
      queue.retry(queue.items()[0]?.key ?? 0);
      expect(api.regenerate).toHaveBeenCalledWith(asset.id, 7);
      expect(api.get).not.toHaveBeenCalled();
      expect(queue.items()[0]?.state).toBe('processing');
      regeneration.next(queued);
      jest.advanceTimersByTime(1);
      expect(queue.items()[0]?.state).toBe('processing');
      jest.advanceTimersByTime(1000);
      expect(queue.items()[0]?.state).toBe('processing');
      jest.advanceTimersByTime(1000);
      expect(queue.items()[0]).toMatchObject({
        state: status === 'succeeded' ? 'ready' : 'failed',
        error: status === 'failed' ? 'media.error.processing' : undefined,
      });
      expect(api.get).toHaveBeenCalledWith(asset.id);
      expect(api.upload).toHaveBeenCalledTimes(1);
    },
  );
  it('polls an already pending regeneration after 409 and resumes an interrupted poll', () => {
    const failed = { ...asset, status: 'failed' as const };
    const queued = {
      ...failed,
      regeneration: { status: 'queued' as const, attempts: 0, error: null },
    };
    api.upload.mockReturnValue(of({ type: 'asset', asset: failed }));
    api.regenerate.mockReturnValue(throwError(() => new ApiError(409)));
    api.get
      .mockReturnValueOnce(of(queued))
      .mockReturnValueOnce(throwError(() => new ApiError(503)));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), null, api);
    const key = queue.items()[0]?.key ?? 0;
    queue.retry(key);
    jest.advanceTimersByTime(1001);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', asset: queued });
    api.get.mockReturnValue(
      of({ ...asset, regeneration: { status: 'succeeded', attempts: 1, error: null } }),
    );
    queue.retry(key);
    jest.advanceTimersByTime(1);
    expect(queue.ready()).toBe(1);
    expect(api.regenerate).toHaveBeenCalledTimes(1);
    expect(api.upload).toHaveBeenCalledTimes(1);
  });
  it('keeps regeneration request failures retryable after Retry-After', () => {
    api.upload.mockReturnValue(of({ type: 'asset', asset: { ...asset, status: 'failed' } }));
    api.regenerate.mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 5 })));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), null, api);
    const key = queue.items()[0]?.key ?? 0;
    queue.retry(key);
    expect(queue.items()[0]?.state).toBe('failed');
    expect(queue.items().map(item => queue.cooldown(item))).toEqual([5]);
    queue.retry(key);
    expect(api.regenerate).toHaveBeenCalledTimes(1);
    expect(api.get).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    api.regenerate.mockReturnValue(of(asset));
    api.get.mockReturnValue(of(asset));
    queue.retry(key);
    jest.advanceTimersByTime(1);
    expect(api.regenerate).toHaveBeenCalledTimes(2);
    expect(queue.ready()).toBe(1);
  });
  it('re-polls an accepted asset after a polling error and after a timeout without duplicate uploads', () => {
    api.upload.mockReturnValue(of({ type: 'asset', asset: { ...asset, status: 'processing' } }));
    api.get.mockReturnValue(throwError(() => new ApiError(503)));
    const queue = setup();
    queue.enqueue(files().slice(0, 1), null, api);
    jest.advanceTimersByTime(1);
    const key = queue.items()[0]?.key ?? 0;
    expect(queue.items()[0]?.state).toBe('failed');
    api.get.mockReturnValue(of({ ...asset, status: 'processing' }));
    queue.retry(key);
    jest.advanceTimersByTime(61000);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', asset: { id: asset.id } });
    api.get.mockReturnValue(of(asset));
    queue.retry(key);
    jest.advanceTimersByTime(1);
    expect(queue.ready()).toBe(1);
    expect(api.upload).toHaveBeenCalledTimes(1);
    expect(api.regenerate).not.toHaveBeenCalled();
  });
  it('cancels pending items and clears subscriptions and retained files when the signed-in view ends', () => {
    const stream = new Subject<MediaUploadEvent>();
    api.upload.mockReturnValue(stream);
    const queue = setup();
    queue.enqueue(files(), null, api);
    queue.cancel(queue.items()[3]?.key ?? 0);
    expect(queue.items()).toHaveLength(4);
    TestBed.resetTestingModule();
    expect(stream.observed).toBe(false);
    expect(queue.items()).toEqual([]);
  });
  it('cancels a running upload, stops its request and starts the next waiting file (#970)', () => {
    const streams = Array.from({ length: 5 }, () => new Subject<MediaUploadEvent>());
    api.upload.mockImplementation(() => streams.shift() ?? new Subject<MediaUploadEvent>());
    const queue = setup();
    const first = streams[0];
    queue.enqueue(files(), null, api);
    expect(queue.active()).toBe(5);
    expect(api.upload).toHaveBeenCalledTimes(3);
    queue.cancel(queue.items()[0]?.key ?? 0);
    expect(first?.observed).toBe(false);
    expect(queue.items()).toHaveLength(4);
    expect(api.upload).toHaveBeenCalledTimes(4);
  });
  it('keeps route-independent jobs, captures batches and scopes remembered choices to one batch', () => {
    const duplicate = new ApiError(409, {
      code: 'media_duplicate',
      media: {
        duplicate: { id: asset.id, filename: 'existing.png', version: 1, canReplace: true },
      },
    });
    api.upload.mockReturnValue(throwError(() => duplicate));
    const queue = setup();
    queue.enqueue(files().slice(0, 2), 'one', api);
    queue.enqueue(files().slice(0, 1), 'two', api);
    expect(queue.items().map(row => row.state)).toEqual(['decision', 'decision', 'decision']);
    expect(queue.active()).toBe(3);
    const first = queue.items()[0];
    if (!first) throw new Error('Missing upload');
    api.upload.mockReturnValue(of({ type: 'asset', asset }));
    queue.resolve(first.key, 'keep_both', true);
    expect(queue.items().map(row => row.state)).toEqual(['ready', 'ready', 'decision']);
    expect(api.upload).toHaveBeenLastCalledWith(expect.any(File), 'one', {
      duplicateAction: 'keep_both',
      operationId: queue.items()[1]?.operationId,
    });
    expect(queue.items()[0]?.operationId).toBe(first.operationId);
    queue.resolve(queue.items()[2]?.key ?? 0, 'skip');
    expect(queue.items()[2]).toMatchObject({ state: 'skipped', folderId: 'two' });
    expect(queue.items()[2]?.file.size).toBe(0);
    expect(queue.finished()).toBe(3);
    expect(queue.active()).toBe(0);
  });
  it('applies a batch choice to subsequently detected duplicates without occupying a transfer slot', () => {
    const streams = Array.from({ length: 4 }, () => new Subject<MediaUploadEvent>());
    let next = 0;
    api.upload.mockImplementation(() => streams[next++] ?? new Subject());
    const queue = setup();
    queue.enqueue(files().slice(0, 4), null, api);
    const failure = new ApiError(409, {
      code: 'media_duplicate',
      media: { duplicate: { id: asset.id, filename: 'same.png', version: 1, canReplace: false } },
    });
    streams[0]?.error(failure);
    expect(api.upload).toHaveBeenCalledTimes(4);
    queue.resolve(queue.items()[0]?.key ?? 0, 'skip', true);
    streams[3]?.error(failure);
    expect(queue.items()[3]?.state).toBe('skipped');
    expect(queue.items()[1]?.state).toBe('uploading');
  });
  it('replaces the captured candidate with its version, polls regeneration and requires review on conflicts', () => {
    api.upload.mockReturnValue(
      throwError(
        () =>
          new ApiError(409, {
            code: 'media_duplicate',
            media: {
              duplicate: { id: asset.id, filename: 'old.png', version: 3, canReplace: true },
            },
          }),
      ),
    );
    const queue = setup();
    queue.enqueue(files().slice(0, 1), 'incoming-folder', api);
    const key = queue.items()[0]?.key ?? 0;
    queue.refreshCandidate(key, { ...asset, version: 4 });
    api.upload.mockReturnValue(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    queue.resolve(key, 'replace', true);
    expect(api.upload).toHaveBeenLastCalledWith(expect.any(File), 'incoming-folder', {
      duplicateAction: 'replace',
      operationId: queue.items()[0]?.operationId,
      replaceId: asset.id,
      version: 4,
    });
    expect(queue.items()[0]?.state).toBe('decision');
    expect(api.upload).toHaveBeenCalledTimes(2);
    queue.refreshCandidate(key, { ...asset, version: 5 });
    api.upload.mockReturnValue(
      of({
        type: 'asset',
        asset: {
          ...asset,
          version: 6,
          regeneration: { status: 'queued', attempts: 0, error: null },
        },
      }),
    );
    api.get.mockReturnValue(
      of({
        ...asset,
        version: 7,
        regeneration: { status: 'succeeded', attempts: 1, error: null },
      }),
    );
    queue.resolve(key, 'replace');
    expect(api.upload.mock.calls.at(-1)?.[2]?.version).toBe(5);
    expect(queue.items()[0]?.state).toBe('processing');
    jest.advanceTimersByTime(1);
    expect(queue.items()[0]).toMatchObject({ state: 'ready', asset: { id: asset.id, version: 7 } });
  });
  it('leaves non-writable candidates undecided when applying replacement to a batch', () => {
    let index = 0;
    api.upload.mockImplementation(() =>
      throwError(
        () =>
          new ApiError(409, {
            code: 'media_duplicate',
            media: {
              duplicate: {
                id: asset.id,
                filename: 'old.png',
                version: 3,
                canReplace: index++ === 0,
              },
            },
          }),
      ),
    );
    const queue = setup();
    queue.enqueue(files().slice(0, 2), null, api);
    const result = new Subject<MediaUploadEvent>();
    api.upload.mockReturnValue(result);
    queue.resolve(queue.items()[0]?.key ?? 0, 'replace', true);
    expect(queue.items().map(row => row.state)).toEqual(['uploading', 'decision']);
    expect(api.upload).toHaveBeenCalledTimes(3);
    queue.resolve(queue.items()[1]?.key ?? 0, 'replace');
    expect(api.upload).toHaveBeenCalledTimes(3);
  });
  it('cancels an in-flight replacement and removes its candidate when read permission is withdrawn', () => {
    api.upload.mockReturnValue(
      throwError(
        () =>
          new ApiError(409, {
            code: 'media_duplicate',
            media: {
              duplicate: {
                id: asset.id,
                filename: 'private-canary.png',
                version: 3,
                canReplace: true,
              },
            },
          }),
      ),
    );
    const queue = setup();
    queue.account('one');
    queue.enqueue(files().slice(0, 1), null, api);
    const transfer = new Subject<MediaUploadEvent>();
    api.upload.mockReturnValue(transfer);
    queue.resolve(queue.items()[0]?.key ?? 0, 'replace');
    expect(transfer.observed).toBe(true);
    queue.account('one', false);
    expect(transfer.observed).toBe(false);
    expect(queue.items()[0]).toMatchObject({ state: 'failed', retryable: false });
    expect(JSON.stringify(queue.items())).not.toContain('private-canary');
    expect(api.get).not.toHaveBeenCalled();
  });
  it('registers native unload protection only while work is pending and clears on account/session change', () => {
    api.upload.mockReturnValue(new Subject());
    const queue = setup();
    queue.account('one');
    queue.enqueue(files().slice(0, 1), null, api);
    TestBed.tick();
    const pending = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(pending);
    expect(pending.defaultPrevented).toBe(true);
    queue.account('one');
    expect(queue.items()).toHaveLength(1);
    queue.account('two');
    TestBed.tick();
    const settled = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(settled);
    expect(settled.defaultPrevented).toBe(false);
    expect(queue.items()).toEqual([]);
    queue.enqueue(files().slice(0, 1), null, api);
    queue.account(null);
    expect(queue.items()).toEqual([]);
  });
  it('removes candidate details when read access is lost without changing the existing asset', () => {
    api.upload.mockReturnValue(
      throwError(
        () =>
          new ApiError(409, {
            code: 'media_duplicate',
            media: {
              duplicate: {
                id: asset.id,
                filename: 'private-canary.png',
                version: 1,
                canReplace: false,
              },
            },
          }),
      ),
    );
    const queue = setup();
    queue.account('one');
    queue.enqueue(files().slice(0, 1), null, api);
    queue.account('one', false);
    expect(queue.items()[0]?.duplicate).toBeUndefined();
    expect(queue.items()[0]?.state).toBe('failed');
    expect(JSON.stringify(queue.items())).not.toContain('private-canary');
    expect(api.get).not.toHaveBeenCalled();
  });
  it('requires an individual Trash warning even with a remembered batch choice and refuses replacement', () => {
    const streams = Array.from({ length: 3 }, () => new Subject<MediaUploadEvent>());
    let next = 0;
    api.upload.mockImplementation(() => streams[next++] ?? new Subject());
    const queue = setup();
    queue.enqueue(files().slice(0, 3), null, api);
    const duplicate = { id: asset.id, filename: 'same.png', version: 1, canReplace: true };
    streams[0]?.error(new ApiError(409, { code: 'media_duplicate', media: { duplicate } }));
    queue.resolve(queue.items()[0]?.key ?? 0, 'skip', true);
    streams[1]?.error(
      new ApiError(409, {
        code: 'media_duplicate',
        media: { duplicate: { ...duplicate, trashed: true } },
      }),
    );
    streams[2]?.error(
      new ApiError(409, {
        code: 'media_duplicate',
        media: { duplicate: { ...duplicate, trashed: true } },
      }),
    );
    expect(queue.items().map(row => row.state)).toEqual(['skipped', 'decision', 'decision']);
    const key = queue.items()[1]?.key ?? 0;
    queue.resolve(key, 'replace', true);
    queue.resolve(key, 'keep_both', true);
    expect(api.upload).toHaveBeenCalledTimes(3);
    queue.resolve(key, 'skip', true);
    expect(queue.items().map(row => row.state)).toEqual(['skipped', 'skipped', 'decision']);
  });
});
