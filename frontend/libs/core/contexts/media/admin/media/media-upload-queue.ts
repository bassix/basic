import { DOCUMENT } from '@angular/common';
import { computed, DestroyRef, effect, Injectable, inject, signal } from '@angular/core';
import {
  isOriginRefused,
  type MediaAdminApi,
  type MediaAsset,
  type MediaKind,
  toApiError,
} from '@basic/api';
import { exhaustMap, Subscription, take, takeWhile, timer } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import type { MediaDuplicate } from '../../api/media-conflict';

import { mediaError, uploadProblem } from './media-data';

type UploadApi = Pick<MediaAdminApi, 'upload' | 'get' | 'regenerate'>;

export interface UploadItem {
  readonly key: number;
  readonly batchId: number;
  readonly operationId: string;
  readonly duplicateAction?: 'keep_both' | 'replace';
  readonly replacement?: MediaDuplicate;
  readonly duplicate?: MediaDuplicate;
  readonly file: File;
  readonly folderId: string | null;
  readonly state:
    | 'waiting'
    | 'uploading'
    | 'processing'
    | 'ready'
    | 'failed'
    | 'decision'
    | 'skipped';
  readonly asset?: MediaAsset;
  readonly progress?: number;
  readonly error?: string;
  readonly retryAt?: number;
  readonly retryable?: boolean;
  /** The one kind its picker takes; the library takes both. */
  readonly accepts?: MediaKind;
}
/** One queue for the signed-in admin, independent of routes and picker lifetimes. */
@Injectable({ providedIn: 'root' })
export class MediaUploadQueue {
  // Capture each caller's API without tying the queue's lifetime to its route or picker.
  private readonly apis = new Map<number, UploadApi>();
  private readonly jobs = new Map<number, Subscription>();
  private sequence = 0;
  private batch = 0;
  private owner: string | null = null;
  private canRead = true;
  private readonly choices = new Map<number, 'skip' | 'keep_both' | 'replace'>();
  private readonly document = inject(DOCUMENT);
  public readonly finished = computed(
    () => this.items().filter(item => ['ready', 'skipped'].includes(item.state)).length,
  );
  private readonly rows = signal<readonly UploadItem[]>([]);
  public readonly items = this.rows.asReadonly();
  public readonly ready = computed(
    () => this.items().filter(item => item.state === 'ready').length,
  );
  /** Files that still wait for, run or poll a request; a refresh of the gallery can wait until this is zero. */
  public readonly active = computed(
    () =>
      this.items().filter(item =>
        ['waiting', 'uploading', 'processing', 'decision'].includes(item.state),
      ).length,
  );
  /** Reopens the library deep link when the same ready file is clicked again. */
  public readonly revealVersion = signal(0);
  public readonly now = signal(Date.now());
  constructor() {
    effect(onCleanup => {
      if (this.active() === 0) return;
      const viewport = this.document.defaultView;
      const warn = (event: BeforeUnloadEvent): void => {
        event.preventDefault();
        event.returnValue = '';
      };
      viewport?.addEventListener('beforeunload', warn);
      onCleanup(() => viewport?.removeEventListener('beforeunload', warn));
    });
    const clock = timer(0, 1000).subscribe(() => this.now.set(Date.now()));
    inject(DestroyRef).onDestroy(() => {
      clock.unsubscribe();
      this.clear();
    });
  }
  public enqueue(
    files: readonly File[],
    folderId: string | null,
    api: UploadApi,
    accepts?: MediaKind,
  ): number {
    const batchId = ++this.batch;
    this.apis.set(batchId, api);
    this.rows.update(rows => [
      ...rows,
      ...files.map((file): UploadItem => {
        const error = uploadProblem(file, accepts);
        return {
          key: ++this.sequence,
          batchId,
          operationId: this.document.defaultView?.crypto.randomUUID() ?? crypto.randomUUID(),
          file,
          folderId,
          accepts,
          retryable: error === undefined,
          state: error === undefined ? 'waiting' : 'failed',
          ...(error === undefined ? {} : { error }),
        };
      }),
    ]);
    this.pump();
    return batchId;
  }
  public retry(key: number): void {
    const item = this.items().find(row => row.key === key);
    if (item?.state !== 'failed' || (item.retryAt ?? 0) > Date.now()) return;
    if (!item.asset && uploadProblem(item.file, item.accepts) !== undefined) return;
    this.patch(key, { state: 'waiting', error: undefined });
    this.pump();
  }
  /** Stops a running request or poll too; a file the server already accepted stays in the library. */
  public cancel(key: number): void {
    const state = this.items().find(row => row.key === key)?.state;
    if (state === undefined || state === 'ready') return;
    this.jobs.get(key)?.unsubscribe();
    this.jobs.delete(key);
    this.rows.update(rows => rows.filter(row => row.key !== key));
    this.pump();
  }
  /** Called by the shell when a session ends or the account changes. */
  public account(id: string | null, canRead = true): void {
    this.canRead = canRead;
    if (id !== this.owner) {
      this.owner = id;
      this.clear();
    } else if (!canRead) {
      for (const item of this.items()) {
        if (!item.duplicate && !item.replacement) continue;
        this.jobs.get(item.key)?.unsubscribe();
        this.jobs.delete(item.key);
        this.hideCandidate(item.key);
      }
      this.pump();
    }
  }
  public resolve(key: number, action: 'skip' | 'keep_both' | 'replace', batch = false): void {
    const item = this.items().find(row => row.key === key);
    if (item?.state !== 'decision') return;
    if (item.duplicate?.trashed && action !== 'skip') return;
    if (action === 'replace' && !item.duplicate?.canReplace) return;
    const applyBatch = batch && !item.duplicate?.trashed;
    if (applyBatch) this.choices.set(item.batchId, action);
    const targets = this.items().filter(
      row =>
        row.state === 'decision' &&
        (row.key === key || (applyBatch && row.batchId === item.batchId)),
    );
    for (const target of targets) {
      if (target.duplicate?.trashed && target.key !== key) continue;
      if (action === 'replace' && !target.duplicate?.canReplace) continue;
      this.patch(target.key, {
        state: action === 'skip' ? 'skipped' : 'waiting',
        duplicate: undefined,
        file: action === 'skip' ? new File([], target.file.name) : target.file,
        duplicateAction: action === 'skip' ? undefined : action,
        replacement: action === 'replace' ? target.duplicate : undefined,
      });
    }
    this.pump();
  }
  public refreshCandidate(key: number, asset: MediaAsset): void {
    const item = this.items().find(row => row.key === key);
    if (item?.duplicate)
      this.patch(key, {
        duplicate: {
          ...item.duplicate,
          filename: asset.filename ?? '',
          version: asset.version,
          trashed: asset.trashed,
          canReplace: !asset.trashed && item.duplicate.canReplace,
        },
        error: undefined,
      });
  }
  public candidateFailure(key: number, error: unknown): void {
    const status = toApiError(error).status;
    if (status === 401) this.clear();
    else if (status === 403 || status === 404) this.hideCandidate(key);
    else this.patch(key, { error: 'media.error.load' });
  }
  public hideCandidate(key: number): void {
    this.patch(key, {
      duplicate: undefined,
      replacement: undefined,
      state: 'failed',
      error: 'media.error.forbidden',
      retryable: false,
    });
  }
  public cooldown(item: UploadItem): number {
    return Math.max(0, Math.ceil(((item.retryAt ?? 0) - this.now()) / 1000));
  }
  public clear(): void {
    for (const job of this.jobs.values()) job.unsubscribe();
    this.jobs.clear();
    this.rows.set([]);
    this.choices.clear();
    this.apis.clear();
  }
  private patch(key: number, change: Partial<UploadItem>): void {
    this.rows.update(rows => rows.map(row => (row.key === key ? { ...row, ...change } : row)));
  }
  private pump(): void {
    while (this.jobs.size < 3) {
      const item = this.items().find(row => row.state === 'waiting');
      if (item === undefined) break;
      const api = this.apis.get(item.batchId);
      if (api === undefined) throw new Error('Missing upload batch API');
      const job = new Subscription();
      this.jobs.set(item.key, job);
      if (item.asset?.status === 'failed' && !this.processing(item.asset))
        this.regenerate(item.key, item.asset, job, api);
      else if (item.asset !== undefined) this.poll(item.key, item.asset.id, job, api);
      else {
        this.patch(item.key, { state: 'uploading', progress: undefined });
        job.add(
          adminMutation(
            api.upload(item.file, item.folderId, {
              operationId: item.operationId,
              duplicateAction: item.duplicateAction ?? 'detect',
              ...(item.replacement
                ? { replaceId: item.replacement.id, version: item.replacement.version }
                : {}),
            }),
            'outcome',
          ).subscribe({
            next: event => {
              if (event.type === 'progress')
                this.patch(item.key, {
                  progress: event.total
                    ? Math.round((event.loaded / event.total) * 100)
                    : undefined,
                });
              else {
                this.patch(item.key, {
                  asset: event.asset,
                  file: new File([], item.file.name, { type: item.file.type }),
                });
                if (this.processing(event.asset)) this.poll(item.key, event.asset.id, job, api);
                else this.finish(item.key, event.asset);
              }
            },
            error: error => this.fail(item.key, error),
          }),
        );
      }
    }
  }
  private regenerate(key: number, asset: MediaAsset, job: Subscription, api: UploadApi): void {
    this.patch(key, { state: 'processing' });
    job.add(
      adminMutation(api.regenerate(asset.id, asset.version), 'outcome').subscribe({
        next: queued => {
          this.patch(key, { asset: queued });
          this.poll(key, asset.id, job, api);
        },
        error: error => {
          if (toApiError(error).status === 409) this.poll(key, asset.id, job, api);
          else this.fail(key, error);
        },
      }),
    );
  }
  private processing(asset: MediaAsset): boolean {
    return (
      asset.status === 'processing' ||
      asset.regeneration?.status === 'queued' ||
      asset.regeneration?.status === 'processing'
    );
  }
  private poll(key: number, id: string, job: Subscription, api: UploadApi): void {
    this.patch(key, { state: 'processing' });
    job.add(
      timer(0, 1000)
        .pipe(
          take(60),
          exhaustMap(() => api.get(id)),
          takeWhile(asset => this.processing(asset), true),
        )
        .subscribe({
          next: asset => {
            this.patch(key, { asset });
            if (!this.processing(asset)) this.finish(key, asset);
          },
          error: error => this.fail(key, error),
          complete: () => {
            if (this.items().find(row => row.key === key)?.state === 'processing')
              this.fail(key, null);
          },
        }),
    );
  }
  private finish(key: number, asset: MediaAsset): void {
    const failed = asset.status === 'failed' || asset.regeneration?.status === 'failed';
    const code =
      asset.regeneration?.status === 'failed' ? asset.regeneration.error : asset.error?.code;
    const error =
      code === 'processing_unavailable' || code === 'result_unavailable'
        ? 'media.error.processingUnavailable'
        : code === 'alt_missing'
          ? 'media.regeneration.altMissing'
          : 'media.error.processing';
    this.patch(key, {
      state: failed ? 'failed' : 'ready',
      asset,
      error: failed ? error : undefined,
    });
    this.release(key);
  }
  private fail(key: number, error: unknown): void {
    const failure = toApiError(error);
    if (failure.status === 401) {
      this.clear();
      return;
    }
    if (isOriginRefused(failure)) {
      this.patch(key, { state: 'failed', error: undefined });
      this.release(key);
      return;
    }
    const replacing = this.items().find(row => row.key === key)?.replacement;
    if ((failure.status === 403 || failure.status === 404) && replacing) {
      this.hideCandidate(key);
      this.release(key);
      return;
    }
    if (failure.status === 409 && replacing) {
      // A fresh review is required; a remembered batch choice must never retry a stale write.
      this.patch(key, {
        state: 'decision',
        duplicate: replacing,
        replacement: undefined,
        error: 'media.error.conflict',
      });
      this.release(key);
      return;
    }
    if (failure.status === 409 && failure.code === 'media_duplicate' && failure.media?.duplicate) {
      if (!this.canRead) {
        this.hideCandidate(key);
        this.release(key);
        return;
      }
      this.patch(key, {
        state: 'decision',
        duplicate: failure.media.duplicate,
        progress: undefined,
      });
      const item = this.items().find(row => row.key === key);
      const choice = item === undefined ? undefined : this.choices.get(item.batchId);
      // Release before continuing, so a decision never occupies a transfer slot.
      this.jobs.get(key)?.unsubscribe();
      this.jobs.delete(key);
      if (choice !== undefined && !failure.media.duplicate.trashed) this.resolve(key, choice);
      this.pump();
      return;
    }
    this.patch(key, {
      state: 'failed',
      error: error === null ? 'media.processingLater' : mediaError(error, 'upload'),
      retryAt: Date.now() + (failure.retryAfter ?? 0) * 1000,
    });
    this.release(key);
  }
  private release(key: number): void {
    this.jobs.get(key)?.unsubscribe();
    this.jobs.delete(key);
    this.pump();
  }
}
