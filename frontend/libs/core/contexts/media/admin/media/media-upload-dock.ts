import { DOCUMENT } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  effect,
  Injector,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { MediaAdminApi, type MediaAsset, type MediaKind } from '@basic/api';
import { Badge, type BadgeTone, Button, Progress, ToastService, UniqueId } from '@basic/components';
import { formatDurationUnit, formatNumber, isKnownLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { mediaFileKind, mediaKindText } from './media-data';
import { MediaDuplicateDialog } from './media-duplicate-dialog';
import type { UploadItem } from './media-upload-queue';
import { MediaUploadQueue } from './media-upload-queue';

/** A dock whose uploads all succeeded minimises itself after this long (like the panels of Drive and Dropbox). */
export const DOCK_AUTO_COLLAPSE_MS = 4000;
/** The gap between the dock and the screen edge (`bottom-4`), kept free below the page as well. */
const DOCK_GAP_PX = 16;
/** Root property that the admin layout turns into bottom padding, so no card button hides behind the dock. */
const DOCK_INSET = '--bx-dock-inset';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, Button, Progress, MediaDuplicateDialog, TranslocoPipe],
  selector: 'bx-media-upload-dock',
  templateUrl: './media-upload-dock.html',
  styleUrl: './media-upload.scss',
})
export class MediaUploadDock {
  public readonly batchIds = input<readonly number[] | null>(null);
  /** `fixed` floats at the bottom right of the screen; a picker dialog keeps it `inline` below the drop zone. */
  public readonly dock = input<'fixed' | 'inline'>('fixed');
  public readonly mode = input<'library' | 'pick' | 'pickMany'>('library');
  public readonly picked = input<readonly MediaAsset[]>([]);
  /** What the picker of this dock is for. */
  public readonly kind = input<MediaKind>();
  public readonly opened = output<MediaAsset>();
  public readonly selected = output<MediaAsset>();
  public readonly queue = inject(MediaUploadQueue);
  private readonly injector = inject(Injector);
  private get api(): MediaAdminApi {
    return this.injector.get(MediaAdminApi);
  }
  private readonly router = inject(Router, { optional: true });
  private readonly toasts = inject(ToastService);
  private readonly completedBatches = new Set<number>();
  protected readonly tones: Record<UploadItem['state'], BadgeTone> = {
    waiting: 'info',
    uploading: 'info',
    processing: 'info',
    decision: 'warning',
    failed: 'error',
    ready: 'success',
    skipped: 'neutral',
  };
  private readonly texts = inject(TranslocoService);
  protected readonly dialogOpen = signal(false);
  protected readonly reviewKey = signal<number | null>(null);
  protected readonly applyBatch = signal(false);
  protected readonly reviewing = signal(false);
  protected readonly items = computed(() => {
    const batches = this.batchIds();
    return this.queue.items().filter(item => batches === null || batches.includes(item.batchId));
  });
  protected readonly candidate = computed(() =>
    this.items().find(item => item.key === this.reviewKey()),
  );
  protected readonly done = computed(
    () => this.items().filter(item => ['ready', 'skipped'].includes(item.state)).length,
  );
  protected readonly failed = computed(
    () => this.items().filter(item => item.state === 'failed').length,
  );
  protected readonly selectText = computed(() =>
    this.mode() === 'pickMany'
      ? 'media.selectItem'
      : this.kind() === 'document'
        ? 'media.selectDocument'
        : 'media.select',
  );
  /** A wrong type names what is taken here, every other text the kind of the file. */
  protected itemText(item: UploadItem, key: string): string {
    return mediaKindText(
      key,
      key === 'media.error.type' ? item.accepts : (item.asset?.kind ?? mediaFileKind(item.file)),
    );
  }
  protected retryWait(seconds: number): string {
    const locale = this.texts.getActiveLang();
    return formatDurationUnit(seconds, 'second', isKnownLocale(locale) ? locale : 'en', 'wait');
  }
  protected count(value: number): string {
    const locale = this.texts.getActiveLang();
    return formatNumber(value, isKnownLocale(locale) ? locale : 'en');
  }
  protected async review(): Promise<void> {
    if (this.reviewing()) return;
    const item = this.queue.items().find(row => row.state === 'decision');
    if (!item?.duplicate) return;
    this.reviewing.set(true);
    try {
      const asset = await firstValueFrom(this.api.get(item.duplicate.id));
      if (!this.queue.items().some(row => row.key === item.key && row.state === 'decision')) return;
      this.queue.refreshCandidate(item.key, asset);
      this.reviewKey.set(item.key);
      this.applyBatch.set(false);
      this.dialogOpen.set(true);
      if (asset.id !== item.duplicate.id) this.dialogOpen.set(false);
    } catch (error) {
      this.queue.candidateFailure(item.key, error);
    } finally {
      this.reviewing.set(false);
    }
  }
  protected restoreFocus(): void {
    const active = this.document.activeElement;
    if (!active || active === this.document.body || !active.isConnected) {
      this.dockElement()?.nativeElement.querySelector<HTMLElement>('.dock-toggle button')?.focus();
    }
  }
  protected resolve(action: 'skip' | 'keep_both' | 'replace'): void {
    const key = this.reviewKey();
    if (!this.dialogOpen() || key === null) return;
    this.dialogOpen.set(false);
    this.queue.resolve(key, action, this.applyBatch());
    this.reviewKey.set(null);
  }
  protected async openAsset(asset: MediaAsset): Promise<void> {
    if (this.dock() === 'inline') this.opened.emit(asset);
    else {
      try {
        await firstValueFrom(this.api.get(asset.id));
        const inLibrary = this.router?.isActive('/media', {
          paths: 'exact',
          queryParams: 'ignored',
          fragment: 'ignored',
          matrixParams: 'ignored',
        });
        await this.router?.navigate(['/media'], {
          queryParams: { id: asset.id },
          ...(inLibrary ? { queryParamsHandling: 'merge' as const, preserveFragment: true } : {}),
        });
        this.queue.revealVersion.update(version => version + 1);
      } catch {
        /* The library remains authoritative after access was withdrawn. */
      }
    }
  }

  protected readonly listId = inject(UniqueId).next('media-dock');
  protected readonly collapsed = signal(false);
  protected readonly dockElement = viewChild<ElementRef<HTMLElement>>('dockElement');
  private readonly document = inject(DOCUMENT);
  /** True while the collapse was the dock's own: the next upload or failure opens it; a person's choice is kept. */
  private autoCollapsed = false;
  /** Every file succeeded: nothing is running, waiting or failed. */
  private readonly settled = computed(() => {
    const items = this.items();

    return (
      items.length > 0 && items.every(item => item.state === 'ready' || item.state === 'skipped')
    );
  });
  /** The dock is closed once everything has finished; a new file brings it back. */
  private readonly dismissed = signal(0);
  protected readonly visible = computed(() =>
    this.items().some(item => item.key > this.dismissed()),
  );
  constructor() {
    effect(() => {
      if (this.candidate()?.duplicate === undefined) this.dialogOpen.set(false);
    });
    afterRenderEffect(() => {
      if (this.dock() !== 'fixed') return;
      const items = this.items();
      for (const batch of new Set(items.map(item => item.batchId))) {
        const rows = items.filter(item => item.batchId === batch);
        if (
          this.completedBatches.has(batch) ||
          !rows.every(item => item.state === 'ready' || item.state === 'skipped')
        )
          continue;
        this.completedBatches.add(batch);
        const ready = rows.filter(item => item.state === 'ready');
        if (ready.length > 0) {
          const documents = ready.filter(item => item.asset?.kind === 'document').length;
          const text =
            documents > 0 && documents < ready.length
              ? 'media.filesUploaded'
              : mediaKindText('media.uploaded', documents > 0 ? 'document' : undefined);
          untracked(() => this.toasts.show(this.texts.translate(text), { kind: 'success' }));
        }
      }
    });
    let observedKey = 0;
    // All uploads succeeded: minimise after a while. Failures keep it open, new work opens it again, and a dock that
    // holds the focus in its list is left alone, so focus is never taken from a person.
    effect(onCleanup => {
      const key = this.items().at(-1)?.key ?? 0;
      if (key > observedKey && this.autoCollapsed) {
        this.autoCollapsed = false;
        this.collapsed.set(false);
      }
      observedKey = key;
      const settled = this.settled();
      const floating = this.visible() && this.dock() === 'fixed';

      if (!settled || !floating) {
        untracked(() => {
          if (!this.autoCollapsed) return;
          this.autoCollapsed = false;
          this.collapsed.set(false);
        });
        return;
      }
      const timer = setTimeout(() => {
        const list = this.dockElement()?.nativeElement.querySelector('.queue');
        if (this.collapsed() || list?.contains(this.document.activeElement)) return;
        this.autoCollapsed = true;
        this.collapsed.set(true);
      }, DOCK_AUTO_COLLAPSE_MS);

      onCleanup(() => clearTimeout(timer));
    });
    // The floating dock covers the bottom right of the page: the layout pads the page by the dock's height.
    afterRenderEffect(onCleanup => {
      const element = this.dockElement()?.nativeElement;
      const root = this.document.documentElement;

      if (!element || this.dock() !== 'fixed') return;
      const update = (): void => {
        const viewport = this.document.defaultView;
        const header = this.document.querySelector('bx-admin-layout .header');
        const gap =
          (viewport ? Number.parseFloat(viewport.getComputedStyle(element).bottom) : 0) ||
          DOCK_GAP_PX;
        const scale = viewport
          ? Number.parseFloat(viewport.getComputedStyle(root).fontSize) || 16
          : 16;
        element.style.maxHeight = `${Math.min(24 * scale, Math.max(0, (viewport?.innerHeight ?? 800) - (header?.getBoundingClientRect().bottom ?? 0) - 2 * gap))}px`;
        root.style.setProperty(
          DOCK_INSET,
          `${Math.ceil(element.getBoundingClientRect().height) + gap}px`,
        );
      };
      const observer =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);

      update();
      observer?.observe(element);
      this.document.defaultView?.addEventListener('resize', update);
      onCleanup(() => {
        observer?.disconnect();
        this.document.defaultView?.removeEventListener('resize', update);
        root.style.removeProperty(DOCK_INSET);
      });
    });
  }
  protected toggle(): void {
    this.autoCollapsed = false;
    this.collapsed.update(value => !value);
  }
  protected dismiss(): void {
    this.dismissed.set(Math.max(0, ...this.items().map(item => item.key)));
  }
  protected isPicked(item: MediaAsset): boolean {
    return this.picked().some(picked => picked.id === item.id);
  }
}
