import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MediaAdminApi, type MediaAsset, type MediaKind } from '@basic/api';
import { Button, FileDrop } from '@basic/components';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { TranslocoPipe } from '@jsverse/transloco';

import { mediaKindText, mediaUploadTypes } from './media-data';
import { MediaUploadDock } from './media-upload-dock';
import { MediaUploadQueue } from './media-upload-queue';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminPageActions, Button, FileDrop, MediaUploadDock, TranslocoPipe],
  selector: 'bx-media-upload',
  templateUrl: './media-upload.html',
  styleUrl: './media-upload.scss',
})
export class MediaUpload {
  public readonly folderId = input<string | null>(null);
  public readonly dock = input<'fixed' | 'inline'>('fixed');
  public readonly mode = input<'library' | 'pick' | 'pickMany'>('library');
  public readonly picked = input<readonly MediaAsset[]>([]);
  /** A picker takes one kind of file, the library both. */
  public readonly kind = input<MediaKind>();
  public readonly accepted = output<void>();
  public readonly completed = output<void>();
  public readonly opened = output<MediaAsset>();
  public readonly selected = output<MediaAsset>();
  public readonly queue = inject(MediaUploadQueue);
  private readonly api = inject(MediaAdminApi);
  protected readonly accept = computed(() => mediaUploadTypes(this.kind()).join(','));
  protected kindText(key: string): string {
    return mediaKindText(key, this.kind());
  }
  protected readonly batches = signal<readonly number[]>([]);
  private readonly ownItems = computed(() =>
    this.queue.items().filter(item => this.batches().includes(item.batchId)),
  );
  constructor() {
    let accepted = 0;
    afterRenderEffect(() => {
      const count = this.ownItems().filter(item => item.asset !== undefined).length;
      untracked(() => {
        if (count > accepted) this.accepted.emit();
      });
      accepted = count;
    });
  }
  protected files(files: readonly File[]): void {
    this.batches.update(batches => [
      ...batches,
      this.queue.enqueue(files, this.folderId(), this.api, this.kind()),
    ]);
  }
}
