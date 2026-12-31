import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Button, UniqueId } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import type { MediaFolderAction } from './media-data';
import { MediaFolders } from './media-folders';

/** The folder navigator of the media browser: "All media" plus the folder tree, collapsible below `lg`. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, MediaFolders, TranslocoPipe],
  selector: 'bx-media-navigator',
  templateUrl: './media-navigator.html',
  styleUrl: './media-navigator.scss',
})
export class MediaNavigator {
  public readonly permissions = input.required<readonly string[]>();
  public readonly choosing = input(false);
  public readonly userId = input('');
  public readonly folderId = input<string | null>(null);
  /** True while the search scope is "all media". */
  public readonly allActive = input(false);
  /** What "all" means here: a picker lists one kind. */
  public readonly allLabel = input('media.explorer.all');
  public readonly allRequested = output<void>();
  public readonly navigate = output<string | null>();
  public readonly changed = output<void>();
  protected readonly navigatorId = inject(UniqueId).next('media-choice');
  protected readonly open = signal(false);
  private readonly folders = viewChild(MediaFolders);
  public folderAction(action: MediaFolderAction, id?: string): void {
    void this.folders()?.folderAction(action, id);
  }
}
