import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { Button, Checkbox, Dialog } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { mediaFileKind, mediaKindText } from './media-data';
import type { UploadItem } from './media-upload-queue';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Checkbox, Dialog, TranslocoPipe],
  selector: 'bx-media-duplicate-dialog',
  templateUrl: './media-duplicate-dialog.html',
  styleUrl: './media-upload.scss',
})
export class MediaDuplicateDialog {
  public readonly item = input<UploadItem>();
  public readonly open = model(false);
  public readonly applyBatch = model(false);
  public readonly chosen = output<'skip' | 'keep_both' | 'replace'>();
  public readonly closed = output<void>();

  protected text(name: 'heading' | 'inTrash' | 'skipHelp'): string {
    const file = this.item()?.file;
    return mediaKindText(`media.duplicate.${name}`, file && mediaFileKind(file));
  }
}
