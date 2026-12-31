import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { type BlockImage, blockPicture } from '../blocks/block';
import { UniqueId } from '../form-field/unique-id';
import { Icon } from '../icon/icon';
import { IconButton } from '../icon-button/icon-button';
import { ImageCarouselNoscript } from '../image-carousel-noscript/image-carousel-noscript';
import { Lightbox } from '../lightbox/lightbox';
import { Picture } from '../picture/picture';
import { preventLiveDefault } from '../prevent-live-default';

/** A square native scroll-snap track, with boundary copies for wrapping and one roving thumbnail tab stop. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'group',
    '[attr.aria-label]': 'label()',
    '[attr.aria-roledescription]': "texts.translate('imageCarousel.role')",
  },
  imports: [Icon, IconButton, ImageCarouselNoscript, Lightbox, Picture, TranslocoPipe],
  selector: 'bx-image-carousel',
  styleUrl: './image-carousel.scss',
  templateUrl: './image-carousel.html',
})
export class ImageCarousel {
  public readonly images = input.required<readonly BlockImage[]>();
  public readonly index = model(0);
  public readonly label = input.required<string>();
  /** Keep a strip even with one image when a caller switches between differently sized sets. */
  public readonly reserveStrip = input(true);
  public readonly sizes = input(
    '(min-width: 80rem) 38.5rem, (min-width: 48rem) calc(50vw - 3rem), calc(100vw - 2rem)',
  );

  protected readonly texts = inject(TranslocoService);
  protected readonly uid = inject(UniqueId).next('bx-carousel');
  protected readonly viewerOpen = signal(false);
  protected readonly hydrated = signal(false);
  protected readonly announcement = signal('');
  protected readonly current = computed(() =>
    Math.max(0, Math.min(this.images().length - 1, Math.trunc(this.index()) || 0)),
  );
  protected readonly position = computed(() => ({
    position: this.current() + 1,
    total: this.images().length,
  }));
  protected readonly withStrip = computed(
    () => this.images().length > 0 && (this.reserveStrip() || this.images().length > 1),
  );
  protected readonly loop = computed(() => this.hydrated() && this.images().length > 1);
  protected readonly slides = computed(() => {
    const real = this.images().map((image, index) => ({ image, index, copy: false }));
    const first = real[0];
    const last = real.at(-1);
    return this.loop() && first && last
      ? [{ ...last, copy: true }, ...real, { ...first, copy: true }]
      : real;
  });
  protected readonly viewerItems = computed(() =>
    this.images().map(image => ({
      src: blockPicture(image, '')?.largest ?? '',
      alt: image.alt,
    })),
  );
  protected readonly thumbnails = computed(() =>
    this.images().map(image => {
      const width = Math.min(...image.variants.map(variant => variant.width));
      return { ...image, variants: image.variants.filter(variant => variant.width === width) };
    }),
  );
  protected readonly failures = linkedSignal({
    source: this.images,
    computation: () => new Set<BlockImage>(),
  });
  private readonly decoded = linkedSignal({
    source: this.images,
    computation: () => new Set<BlockImage>(),
  });
  private readonly document = inject(DOCUMENT);
  private readonly track = viewChild<ElementRef<HTMLElement>>('track');
  private readonly strip = viewChild<ElementRef<HTMLElement>>('strip');
  private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab');
  private readonly opener = viewChild<IconButton, ElementRef<HTMLElement>>('opener', {
    read: ElementRef,
  });
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private animation: Animation | undefined;
  private alignmentFrame: number | undefined;
  private nativeScrolling = false;

  constructor() {
    effect(() => {
      const current = this.current();
      if (this.index() !== current) this.index.set(current);
    });
    effect(() => {
      if (this.viewerOpen()) this.announcement.set('');
    });
    afterNextRender(() => {
      this.hydrated.set(true);
    });
    afterRenderEffect(onCleanup => {
      const track = this.track()?.nativeElement;
      if (track && typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => this.align());
        observer.observe(track);
        onCleanup(() => observer.disconnect());
      }
    });
    afterRenderEffect(() => {
      this.slides();
      this.current();
      if (!this.nativeScrolling) this.align();
      this.keepThumbnailVisible();
    });
    this.destroy.onDestroy(() => {
      clearTimeout(this.settleTimer);
      this.animation?.cancel();
      if (this.alignmentFrame !== undefined) cancelAnimationFrame(this.alignmentFrame);
    });
  }

  private readonly destroy = inject(DestroyRef);

  protected failed(image: BlockImage): void {
    this.failures.update(previous => new Set([...previous, image]));
  }

  protected thumbnailFailed(index: number): boolean {
    const image = this.images()[index];
    return image !== undefined && (image.variants.length === 0 || this.failures().has(image));
  }

  protected failThumbnail(index: number): void {
    const image = this.images()[index];
    if (image) this.failed(image);
  }

  protected loaded(image: BlockImage): void {
    this.decoded.update(previous => new Set([...previous, image]));
  }

  protected eager(index: number): boolean {
    const total = this.images().length;
    const current = this.current();
    const image = this.images()[current];
    return (
      index === current ||
      (image !== undefined &&
        this.decoded().has(image) &&
        (index === (current + 1) % total || index === (current + total - 1) % total))
    );
  }

  protected go(to: number, focus = false, announce = true): void {
    const count = this.images().length;
    if (count === 0) return;
    const next = ((to % count) + count) % count;
    const changed = next !== this.current();
    this.nativeScrolling = false;
    clearTimeout(this.settleTimer);
    this.index.set(next);
    this.align();
    if (focus) this.tabs()[next]?.nativeElement.focus({ preventScroll: true });
    this.keepThumbnailVisible();
    if (changed) {
      if (announce) this.say();
      else this.announcement.set('');
      this.fade();
    }
  }

  protected onKey(event: KeyboardEvent, inStrip = false): void {
    const target = {
      ArrowLeft: this.current() - 1,
      ArrowRight: this.current() + 1,
      Home: 0,
      End: this.images().length - 1,
    }[event.key];
    if (target === undefined || this.images().length === 0) return;
    preventLiveDefault(event);
    this.go(target, inStrip, !inStrip);
  }

  protected openViewer(): void {
    this.opener()?.nativeElement.querySelector('button')?.focus({ preventScroll: true });
    this.viewerOpen.set(true);
  }

  protected viewerIndex(index: number): void {
    this.index.set(index);
    this.align();
  }

  /** Native scrolling is the only touch handling. Read the snapped position, counting neither boundary copy. */
  protected onScroll(): void {
    const track = this.track()?.nativeElement;
    if (!track?.clientWidth) return;
    const physical = Math.round(track.scrollLeft / track.clientWidth);
    this.nativeScrolling = true;
    const total = this.images().length;
    const next = (((physical - (this.loop() ? 1 : 0)) % total) + total) % total;
    if (total > 0 && next !== this.current()) {
      this.index.set(next);
      this.keepThumbnailVisible();
      this.say();
    }
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.onScrollEnd(), 120);
  }

  protected onScrollEnd(): void {
    clearTimeout(this.settleTimer);
    this.nativeScrolling = false;
    this.align();
  }

  private align(): void {
    const track = this.track()?.nativeElement;
    if (!track?.clientWidth) return;
    // Hydration can enable looping before its boundary copies reach the DOM.
    const copies = track.children.length - this.images().length;
    const expected = this.slides().length - this.images().length;
    if (copies !== expected && this.alignmentFrame === undefined) {
      this.alignmentFrame = requestAnimationFrame(() => {
        this.alignmentFrame = undefined;
        this.align();
      });
    }
    const left = (this.current() + (copies >= 2 ? 1 : 0)) * track.clientWidth;
    if (Math.abs(track.scrollLeft - left) > 1) track.scrollTo({ left, behavior: 'instant' });
  }

  private keepThumbnailVisible(): void {
    const strip = this.strip()?.nativeElement;
    const tab = this.tabs()[this.current()]?.nativeElement;
    if (!strip || !tab) return;
    const padding = this.tabs()[0]?.nativeElement.offsetLeft ?? 0;
    const left = tab.offsetLeft - padding;
    const right = tab.offsetLeft + tab.offsetWidth + padding;
    if (left < strip.scrollLeft) strip.scrollTo({ left, behavior: 'instant' });
    else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: right - strip.clientWidth, behavior: 'instant' });
    }
  }

  private say(): void {
    if (this.viewerOpen()) return;
    const alt = this.images()[this.current()]?.alt;
    this.announcement.set(
      this.texts.translate<string>('lightbox.position', this.position()) + (alt ? `. ${alt}` : ''),
    );
  }

  private fade(): void {
    const view = this.document.defaultView;
    const track = this.track()?.nativeElement;
    if (!view || !track?.animate || view.matchMedia('(prefers-reduced-motion: reduce)').matches)
      return;
    const duration = Number.parseFloat(
      view.getComputedStyle(track).getPropertyValue('--bx-duration-fast'),
    );
    if (!Number.isFinite(duration)) return;
    this.animation?.cancel();
    this.animation = track.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration });
  }
}
