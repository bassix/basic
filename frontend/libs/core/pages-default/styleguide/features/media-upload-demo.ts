import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Button } from '@basic/components';
import {
  MediaDuplicateDialog,
  MediaUploadDock,
  MediaUploadQueue,
  type UploadItem,
} from '@basic/contexts/media/uploads';
import { TranslocoPipe } from '@jsverse/transloco';

const ITEM: UploadItem = {
  key: 1,
  batchId: 1,
  operationId: '00000000-0000-4000-8000-000000000001',
  file: new File([], 'annual-report-with-a-long-filename-2026.png'),
  folderId: null,
  state: 'decision',
  duplicate: {
    id: '00000000-0000-4000-8000-000000000002',
    filename: 'annual-report.png',
    version: 1,
    canReplace: false,
  },
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, MediaUploadDock, MediaDuplicateDialog, TranslocoPipe],
  providers: [
    {
      provide: MediaUploadQueue,
      useFactory: () => {
        const items = signal<readonly UploadItem[]>([ITEM]);
        return {
          items,
          active: () => items().length,
          cooldown: () => 0,
          cancel: () => items.set([]),
        };
      },
    },
  ],
  selector: 'bx-media-upload-demo',
  template: `<bx-media-upload-dock dock="inline" />
    <bx-button variant="secondary" (click)="open.set(true)">{{ 'media.duplicate.review' | transloco }}</bx-button>
    <bx-media-duplicate-dialog [item]="item" [(open)]="open" (chosen)="open.set(false)" />`,
})
export class MediaUploadDemo {
  protected readonly item = ITEM;
  protected readonly open = signal(false);
}
