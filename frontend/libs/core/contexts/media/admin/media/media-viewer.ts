import { A11yModule } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MediaAdminApi, type MediaAsset, type MediaPage, type MediaQuery } from '@basic/api';
import { Alert, Button, Icon, IconButton, Progress, UniqueId } from '@basic/components';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { mediaError, mediaKindText, mediaLabel, mediaSourceSet } from './media-data';
import { MediaDetail } from './media-detail';

export interface MediaViewerContext {
  readonly assetId: string;
  readonly inspect?: boolean;
  readonly query: MediaQuery;
  readonly page: MediaPage;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-media-viewer',
  imports: [A11yModule, Alert, Button, Icon, IconButton, MediaDetail, Progress, TranslocoPipe],
  templateUrl: './media-viewer.html',
  styleUrl: './media-viewer.scss',
})
export class MediaViewer {
  public readonly context = input.required<MediaViewerContext>();
  public readonly permissions = input.required<readonly string[]>();
  public readonly locale = input.required<Locale>();
  public readonly defaultLocale = input.required<Locale>();
  public readonly closed = output<void>();
  public readonly changed = output<void>();
  public readonly move = output<MediaAsset>();
  protected readonly uid = inject(UniqueId).next('media-viewer');
  protected readonly page = linkedSignal(() => this.context().page);
  protected readonly index = linkedSignal(() =>
    Math.max(
      0,
      this.context().page.items.findIndex(item => item.id === this.context().assetId),
    ),
  );
  protected readonly current = computed(() => this.page().items[this.index()] ?? null);
  protected readonly inspecting = linkedSignal(() => this.context().inspect ?? false);
  protected readonly inspectorAsset = linkedSignal<MediaViewerContext, MediaAsset | null>({
    source: () => this.context(),
    computation: context =>
      context.inspect
        ? (context.page.items.find(item => item.id === context.assetId) ?? null)
        : null,
  });
  private readonly resultsStale = signal(false);
  /** No error: the person has saved a change, or the list has become shorter. */
  protected readonly resultsChanged = 'media.viewer.resultsChanged';
  protected readonly loading = signal(false);
  protected readonly imageLoaded = signal(false);
  protected readonly imageFailed = signal(false);
  protected readonly imageAttempt = signal(0);
  protected readonly imageSizes = signal('1px');
  protected readonly sourceSet = computed(() => {
    const item = this.current();
    return item ? mediaSourceSet(item) : null;
  });
  protected readonly error = signal('');
  private readonly boundary = signal<-1 | 0 | 1>(0);
  protected readonly previous = computed(
    () =>
      this.page().items.length > 0 &&
      !this.resultsStale() &&
      this.boundary() !== -1 &&
      (this.index() > 0 || this.page().page > 1),
  );
  protected readonly next = computed(
    () =>
      !this.resultsStale() &&
      this.boundary() !== 1 &&
      (this.index() < this.page().items.length - 1 || this.page().page < this.page().pages),
  );
  protected readonly position = computed(() =>
    this.page().items.length
      ? (this.page().page - 1) * (this.context().query.limit ?? 20) + this.index() + 1
      : 0,
  );
  protected kindText(key: string): string {
    return mediaKindText(key, this.current()?.kind);
  }
  protected readonly label = computed(() => {
    const item = this.current();
    return item
      ? mediaLabel(item, this.locale(), this.defaultLocale()) ||
          this.text.translate('media.untitled')
      : this.text.translate('media.noResults');
  });
  protected readonly preview = computed(() => {
    const item = this.current();
    if (item?.status !== 'ready') return null;
    return (
      item.variants
        .filter(variant => ['image/webp', 'image/jpeg', 'image/png'].includes(variant.mime))
        .sort((a, b) => b.width - a.width)[0] ?? null
    );
  });
  private readonly imageUrl = computed(() => this.preview()?.url ?? null);
  private readonly api = inject(MediaAdminApi);
  private readonly text = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly detail = viewChild(MediaDetail);
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly modal = viewChild.required<ElementRef<HTMLElement>>('modal');
  private request = 0;
  private alive = true;
  private deciding = false;
  private retryDirection: -1 | 1 | null = null;
  constructor() {
    this.destroy.onDestroy(() => {
      this.alive = false;
      this.request += 1;
    });
    afterRenderEffect(onCleanup => {
      const root = this.document.documentElement;
      const overflow = root.style.overflow;
      root.style.overflow = 'hidden';
      onCleanup(() => {
        root.style.overflow = overflow;
      });
    });
    afterRenderEffect(() => {
      this.current();
      this.loading();
      const modal = this.modal().nativeElement;
      const active = this.document.activeElement;
      if (!modal.contains(active) || (active instanceof HTMLButtonElement && active.disabled))
        modal.focus({ preventScroll: true });
    });
    afterRenderEffect(onCleanup => {
      const image = this.preview();
      const stage = this.stage().nativeElement;
      const viewport = this.document.defaultView;
      if (!image || !viewport || typeof ResizeObserver === 'undefined') return;
      const measure = (): void => {
        const style = viewport.getComputedStyle(stage);
        const width =
          stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const height =
          stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        if (width > 0 && height > 0)
          this.imageSizes.set(
            `${Math.ceil(Math.min(width, (height * image.width) / image.height, image.width))}px`,
          );
      };
      const observer = new ResizeObserver(measure);
      observer.observe(stage);
      measure();
      onCleanup(() => observer.disconnect());
    });
    afterRenderEffect(() => {
      this.imageUrl();
      this.imageLoaded.set(false);
      this.imageFailed.set(false);
    });
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.detail()?.canLeave() ?? true;
  }
  protected async close(): Promise<void> {
    if (!(await this.allowed())) return;
    this.request += 1;
    this.closed.emit();
  }
  protected async toggleInspector(): Promise<void> {
    if (this.inspecting()) {
      await this.hideInspector();
      return;
    }
    this.inspectorAsset.set(this.current());
    this.inspecting.set(true);
  }
  protected async navigate(direction: -1 | 1): Promise<void> {
    if (!(direction < 0 ? this.previous() : this.next())) return;
    const index = this.index() + direction;
    const local = index >= 0 && index < this.page().items.length;
    if (local && !(await this.allowed())) return;
    const request = ++this.request;
    this.loading.set(false);
    this.error.set('');
    this.boundary.set(0);
    if (local) {
      this.select(index);
      return;
    }
    this.loading.set(true);
    this.retryDirection = direction;
    try {
      const page = await firstValueFrom(
        this.api
          .list({ ...this.context().query, page: this.page().page + direction })
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!this.alive || request !== this.request) return;
      if (page.items.length === 0) {
        this.boundary.set(direction);
        this.error.set(this.resultsChanged);
        return;
      }
      if (!(await this.allowed()) || !this.alive || request !== this.request) return;
      this.page.set(page);
      this.select(direction > 0 ? 0 : page.items.length - 1);
      this.retryDirection = null;
    } catch (error: unknown) {
      if (this.alive && request === this.request) this.error.set(mediaError(error, 'load'));
    } finally {
      if (this.alive && request === this.request) this.loading.set(false);
    }
  }
  protected retry(): void {
    const item = this.current();
    if (this.resultsStale()) {
      if (this.error() === this.resultsChanged || !item) void this.reloadResults();
      else {
        this.loading.set(true);
        this.error.set('');
        void this.follow(item.id);
      }
      return;
    }
    if (this.retryDirection !== null) {
      this.boundary.set(0);
      void this.navigate(this.retryDirection);
    }
  }
  protected retryImage(): void {
    this.imageLoaded.set(false);
    this.imageFailed.set(false);
    this.imageAttempt.update(value => value + 1);
  }
  protected loaded(url: string): void {
    if (this.preview()?.url === url) this.imageLoaded.set(true);
  }
  protected failed(url: string): void {
    if (this.preview()?.url === url) this.imageFailed.set(true);
  }
  protected backdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) void this.close();
  }
  protected keys(event: KeyboardEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('dialog[open]')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    } else if (
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      !(
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable=true]')
      )
    ) {
      event.preventDefault();
      event.stopPropagation();
      void this.navigate(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }
  protected detailChanged(): void {
    this.changed.emit();
  }
  protected detailUpdated(item: MediaAsset): void {
    const previous = this.page().items.find(candidate => candidate.id === item.id);
    this.page.update(page => ({
      ...page,
      items: page.items.map(old => (old.id === item.id ? item : old)),
    }));
    // The look at a running conversion brings the same version again, and a request that runs goes on.
    if (previous?.version === item.version) return;
    // Whether and where the item still fits is known to the server alone, so every new version asks for the results.
    // This ends a request from before, whose answer does not know the change yet.
    this.loading.set(false);
    this.resultsStale.set(true);
    void this.follow(item.id);
  }
  /** Takes the page of results that holds the item, in silence. Only when there is none does the person hear of it. */
  private async follow(id: string): Promise<void> {
    const request = ++this.request;
    try {
      const page = await firstValueFrom(
        this.api
          .list({ ...this.context().query, page: this.page().page, containing: id })
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!this.alive || request !== this.request) return;
      const index = page.items.findIndex(item => item.id === id);
      if (index < 0) {
        this.error.set(this.resultsChanged);
        return;
      }
      // Not `select`: the details keep their item and what the person has typed since.
      this.page.set(page);
      this.index.set(index);
      this.resultsStale.set(false);
      this.error.set('');
    } catch (error: unknown) {
      if (this.alive && request === this.request) this.error.set(mediaError(error, 'load'));
    } finally {
      if (this.alive && request === this.request) this.loading.set(false);
    }
  }
  protected detailDeleted(): void {
    this.request += 1;
    this.closed.emit();
  }
  private select(index: number): void {
    this.index.set(index);
    if (this.inspecting()) this.inspectorAsset.set(this.current());
  }
  private async reloadResults(): Promise<void> {
    const request = ++this.request;
    const id = this.current()?.id;
    this.loading.set(true);
    try {
      let page = await firstValueFrom(
        this.api
          .list({ ...this.context().query, page: this.page().page })
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!this.alive || request !== this.request) return;
      if (!page.items.length && page.total > 0 && page.page > page.pages) {
        page = await firstValueFrom(
          this.api
            .list({ ...this.context().query, page: page.pages })
            .pipe(takeUntilDestroyed(this.destroy)),
        );
      }
      if (!this.alive || request !== this.request) return;
      if (!(await this.allowed()) || !this.alive || request !== this.request) return;
      this.page.set(page);
      this.select(
        Math.max(
          0,
          page.items.findIndex(item => item.id === id),
        ),
      );
      this.resultsStale.set(false);
      this.boundary.set(0);
      this.error.set('');
    } catch (error: unknown) {
      if (this.alive && request === this.request) this.error.set(mediaError(error, 'load'));
    } finally {
      if (this.alive && request === this.request) this.loading.set(false);
    }
  }
  protected async moveCurrent(item: MediaAsset): Promise<void> {
    if (await this.allowed()) this.move.emit(item);
  }
  protected detailClosed(): void {
    // MediaDetail has already completed its own dirty guard or confirmed deletion.
    this.inspecting.set(false);
    this.inspectorAsset.set(null);
  }
  protected async hideInspector(): Promise<void> {
    if (await this.allowed()) this.inspecting.set(false);
  }
  private async allowed(): Promise<boolean> {
    if (this.deciding) return false;
    this.deciding = true;
    try {
      return await this.canLeave();
    } finally {
      this.deciding = false;
    }
  }
}
