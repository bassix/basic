import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { Icon, PageHead } from '@basic/components';
import { type PublicTeaserMedia } from '@basic/contexts/blog/api';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: {
    '[style.--bx-image-ratio]': 'imageRatio()',
    '[attr.data-ratio]': "ratio() === '6/5' ? '6/5' : null",
    '[attr.data-stacked-height]': "!head && stackedHeight() === 'compact' ? 'compact' : null",
    '[attr.data-beside-breakpoint]':
      "head || besideBreakpoint() === 'none' ? null : besideBreakpoint()",
  },
  selector: 'bx-blog-teaser',
  template: `@if (image(); as image) {
    <picture>
      @for (source of sources(); track source.mime) { <source [type]="source.mime" [sizes]="eager() ? sizes() : 'auto, ' + sizes()" [srcset]="source.srcset" /> }
      <img
        [src]="image.url" [alt]="media()?.alt ?? ''"
        [width]="image.width" [height]="image.height"
        [attr.loading]="eager() ? 'eager' : 'lazy'"
        [attr.fetchpriority]="eager() ? 'high' : null"
      />
    </picture>
  } @else { <div class="image-placeholder" aria-hidden="true"><bx-icon name="inbox" /></div> }`,
  styleUrl: './blog-teaser.scss',
})
export class BlogTeaser {
  public readonly media = input<PublicTeaserMedia | null>(null);
  public readonly eager = input(false);
  /** The shape of the picture: `16/9` (default) or `6/5`. */
  public readonly ratio = input<'16/9' | '6/5'>('16/9');
  /**
   * @deprecated Set `mediaStackedHeight` on `bx-page-head`. Inside a head this input forwards to it; outside a head it
   * caps the picture as before. Removed in the next minor.
   */
  public readonly stackedHeight = input<'default' | 'compact'>('default');
  /**
   * @deprecated Inside a `bx-page-head` it has no effect (the head knows its own `mediaBreakpoint`); outside a head it
   * restores the ratio beside the text as before. Removed in the next minor.
   */
  public readonly besideBreakpoint = input<'none' | 'md' | 'lg'>('none');
  public readonly sizes = input('(min-width: 768px) 33vw, 100vw');
  /** Inside a head the legacy styling attributes stay off: the head applies the cap through its own properties. */
  protected readonly head = inject(PageHead, { optional: true });

  constructor() {
    effect(() => this.head?.legacyStackedHeight.set(this.stackedHeight()));
  }

  protected readonly image = computed(() => {
    const variants = this.media()?.variants ?? [];
    return (
      variants.find(item => item.mime === 'image/jpeg' || item.mime === 'image/png') ??
      variants[0] ??
      null
    );
  });
  protected readonly imageRatio = computed(() => {
    const image = this.image();
    return image === null ? null : `${image.width} / ${image.height}`;
  });
  protected readonly sources = computed(() => {
    const variants = this.media()?.variants ?? [];
    return [...new Set(variants.map(item => item.mime))].map(mime => ({
      mime,
      srcset: variants
        .filter(item => item.mime === mime)
        .map(item => `${item.url} ${item.width}w`)
        .join(', '),
    }));
  });
}
