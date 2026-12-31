import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, inject, PLATFORM_ID, signal } from '@angular/core';

import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
  MEDIA_LIST_ID,
} from '../../../../features/admin-layout/admin-list-preferences';
import {
  adminListPageSize,
  MEDIA_LIST_PROFILE,
} from '../../../../features/admin-layout/admin-list-state';

export type MediaView = 'grid' | 'list';

export function mediaPageSize(value: unknown): number | undefined {
  return adminListPageSize(value, MEDIA_LIST_PROFILE);
}
@Injectable({ providedIn: 'root' })
export class MediaPreferences {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sizes = inject(AdminListPreferences);
  private readonly folderSizes = signal<ReadonlyMap<string, number>>(new Map());
  public readFolderPageSize(userId: string): number {
    return (
      this.folderSizes().get(userId) ??
      this.sizes.read(userId, ADMIN_LIST_IDS.mediaFolders, MEDIA_LIST_PROFILE) ??
      MEDIA_LIST_PROFILE.defaultSize
    );
  }
  public writeFolderPageSize(userId: string, value: number): void {
    const size = mediaPageSize(value);
    if (!userId || size === undefined) return;
    this.sizes.write(userId, ADMIN_LIST_IDS.mediaFolders, MEDIA_LIST_PROFILE, size);
    this.folderSizes.update(values => new Map(values).set(userId, size));
  }
  public read(userId: string): MediaView {
    try {
      const value =
        this.browser && userId
          ? this.document.defaultView?.localStorage.getItem(this.key(userId))
          : null;
      return value === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  }
  public write(userId: string, view: MediaView): void {
    if (!this.browser || !userId) return;
    try {
      this.document.defaultView?.localStorage.setItem(this.key(userId), view);
    } catch {
      /* Storage is optional. */
    }
  }
  public readPageSize(userId: string): number {
    return (
      this.sizes.read(userId, MEDIA_LIST_ID, MEDIA_LIST_PROFILE) ?? MEDIA_LIST_PROFILE.defaultSize
    );
  }
  public writePageSize(userId: string, size: number): void {
    this.sizes.write(userId, MEDIA_LIST_ID, MEDIA_LIST_PROFILE, size);
  }
  private key(userId: string): string {
    return `bx_media_view:${userId}`;
  }
}
