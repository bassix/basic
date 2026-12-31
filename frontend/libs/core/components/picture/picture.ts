import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MediaApi, type MediaRefVariant } from '@basic/api';

import { type BlockImage } from '../blocks/block';
import { injectLocale } from '../format/locale';

export type PictureFit = 'natural' | 'cover' | 'contain';

/**
 * An image of the media library by its stable key (R-35-31): a `<picture>` with the released WebP renditions as
 * `srcset` with `sizes`, the pixel size of the largest one (no layout shift), the alt text of the current language
 * from the media metadata (`alt` overrides it; Angular escapes it) and lazy loading. `priority` marks the image of
 * the first screen (the LCP element): `fetchpriority="high"`, never lazy. Key lookups deliver WebP; a delivered
 * image retains its source sets per MIME type, with the largest rendition as the fallback.
 *
 * `fit="cover"` fills and crops to the parent; `contain` fills it without cropping; `natural` keeps the image's ratio.
 * A key that is unknown, not declared or not released renders nothing: no error, no broken image.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.cover]': "fit() === 'cover'", '[class.contain]': "fit() === 'contain'" },
  selector: 'bx-picture',
  styleUrl: './picture.scss',
  templateUrl: './picture.html',
})
export class Picture {
  /** The key declared in `backend/config/project/media-keys.yaml`. */
  public readonly key = input<string>();
  /** A delivered public image instead of a key: no lookup, including during SSR. Supply exactly one source. */
  public readonly image = input<BlockImage | null>();
  /** Replaces the alt text of the media metadata; `''` marks the image as decorative. */
  public readonly alt = input<string>();
  /** True for the first image of the page: high fetch priority instead of lazy loading. */
  public readonly priority = input(false);
  /** Candidate widths the image occupies; the default is the full viewport width. */
  public readonly sizes = input('100vw');
  public readonly fit = input<PictureFit>('natural');
  public readonly loading = input<'lazy' | 'eager'>('lazy');
  public readonly loaded = output<void>();
  public readonly failed = output<void>();

  private readonly locale = injectLocale();
  private readonly media = inject(MediaApi);
  private readonly element = viewChild<ElementRef<HTMLImageElement>>('imageElement');
  private readonly reference = rxResource({
    params: () => {
      const key = this.key();
      return key && this.image() === undefined ? { key, locale: this.locale() } : undefined;
    },
    stream: ({ params }) => this.media.byKey(params.key, params.locale),
  });

  constructor() {
    // An SSR image can finish before hydration attaches load/error listeners; recover that result once.
    afterNextRender(() => {
      const image = this.element()?.nativeElement;
      if (image?.complete) {
        if (image.naturalWidth > 0) this.loaded.emit();
        else this.failed.emit();
      }
    });
  }

  /** The renditions by width, or none while loading, for a missing key and for a reference without renditions. */
  protected readonly picture = computed(() => {
    const direct = this.image();
    const ref =
      direct !== undefined
        ? this.key() === undefined
          ? direct
          : null
        : this.reference.hasValue()
          ? this.reference.value()
          : null;
    const variants: readonly MediaRefVariant[] = [...(ref?.variants ?? [])].sort(
      (a, b) => a.width - b.width,
    );
    const largest = variants.at(-1);

    return ref === null || largest === undefined
      ? null
      : {
          alt: ref.alt,
          largest,
          sources: [...new Set(variants.map(v => v.mime))].map(mime => ({
            mime,
            srcset: variants
              .filter(v => v.mime === mime)
              .map(v => `${v.url} ${v.width}w`)
              .join(', '),
          })),
        };
  });
}
