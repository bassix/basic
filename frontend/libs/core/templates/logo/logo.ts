import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  inject,
  input,
  booleanAttribute,
} from '@angular/core';
import { BRAND_CONFIG, type LogoImage, ThemeService } from '@basic/components';

import { SITE_NAME } from '../public-shell/site-name';

/** The logos of the brand set: the full logo (mark and wordmark), the wordmark alone, the chain mark alone. */
export type LogoVariant = 'full' | 'wordmark' | 'mark';

/** The part of the artwork (x and width in SVG coordinates) that each variant shows; the height is shared. */
const VIEW: Readonly<Record<LogoVariant, readonly [number, number]>> = {
  full: [118, 1300],
  wordmark: [540, 878],
  mark: [118, 403],
};

/**
 * Hands out the numbers that make the mask ids of every logo on a page unique. Provided in root, so it counts per
 * application instance: the server render of one request and the hydrating browser both start at 1 and hand out the
 * same ids in the same order (a module-level counter would keep counting across requests on the server).
 */
@Injectable({ providedIn: 'root' })
export class LogoIds {
  private next = 0;

  public take(): number {
    this.next += 1;

    return this.next;
  }
}

/**
 * The logo of the site. A build-out gives its own logo as an image (`logo` in libs/project/brand/brand.json); the
 * rest of this text is about the starter's mark, which stays when it does not.
 *
 * The real brand mark as inline SVG (paths of `assets/brand/header/basic-header.svg`). It always
 * shows the original brand colours (`color.brand.orange` for the rings and the wordmark, `color.brand.blue` for the
 * second ring and the outline) in every theme and scheme (R-21-54); there is no way to recolour it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-fit]': 'fit()',
    '[attr.data-variant]': 'variant()',
    '[class.compact-only]': 'compactOnly()',
    '[style.--bx-logo-ratio]': 'ratio()',
    '[style.--bx-logo-compact-ratio]': 'compactRatio()',
  },
  selector: 'bx-logo',
  styleUrl: './logo.scss',
  templateUrl: './logo.html',
})
export class Logo {
  /** The accessible name of the image; the site name of the website unless the caller gives another. */
  public readonly label = input(inject(SITE_NAME));
  /**
   * What sets the size: the width of the box (default, 160 px and 260 px from the tablet breakpoint) or its height,
   * which the parent gives (the page header: `h-logo`); the other side follows the artwork.
   */
  public readonly fit = input<'width' | 'height'>('width');
  /** An image that replaces the brand logo, for example the logo of the visitor's language (header option). */
  public readonly override = input<LogoImage | null>(null);
  /** Which logo of the brand set: the full logo (default), the wordmark or the mark; all from the same artwork. */
  public readonly variant = input<LogoVariant>('full');
  public readonly compact = input<LogoVariant | null>(null);
  public readonly compactOnly = input(false, { transform: booleanAttribute });
  // Reserve the height-fitted host as well as the artwork, before an external image has intrinsic dimensions.
  protected readonly ratio = computed(() => {
    const image = this.image();
    return image
      ? `${Number(image.width)} / ${Number(image.height)}`
      : `${VIEW[this.variant()][1]} / 306`;
  });
  protected readonly compactRatio = computed(() => {
    const variant = this.compact();
    if (!variant) return this.ratio();
    const image = this.brand.logo?.[variant] ?? this.brand.logo?.full;
    if (!image && this.image()) return this.ratio();
    return image ? `${Number(image.width)} / ${Number(image.height)}` : `${VIEW[variant][1]} / 306`;
  });
  protected readonly compactSources = computed(() => {
    const variant = this.compact();
    const image = variant ? (this.brand.logo?.[variant] ?? this.brand.logo?.full) : null;
    if (!image) {
      return [];
    }
    const media = this.compactOnly() ? 'all' : '(width < 40rem)';
    const source = {
      ...image,
      media,
      file:
        this.theme.choice() !== 'system' && this.theme.scheme() === 'dark'
          ? (image.dark ?? image.light)
          : image.light,
    };
    const darkMedia = (this.compactOnly() ? '' : media + ' and ') + '(prefers-color-scheme: dark)';
    return this.theme.choice() === 'system' && image.dark
      ? [{ ...source, media: darkMedia, file: image.dark }, source]
      : [source];
  });
  protected readonly inlineVariants = computed(() => {
    const compact = this.compact();
    return (compact ? [compact, this.variant()] : [this.variant()]).map(variant => ({
      variant,
      view: VIEW[variant],
    }));
  });

  /**
   * The logo image of the build-out (`logo` in libs/project/brand/brand.json) for the chosen variant, which falls back
   * to the full logo; null shows the starter's inline mark.
   */
  protected readonly image = computed(() => {
    const override = this.override();

    if (override) {
      return override;
    }

    const logo = this.brand.logo;

    return logo ? (logo[this.variant()] ?? logo.full ?? null) : null;
  });

  /**
   * The file shown for the scheme, as in the brand banner: a chosen scheme picks it directly (the server renders the
   * right image and the toggle switches it); with "system" the picture follows `prefers-color-scheme`.
   */
  protected readonly source = computed(() => {
    const image = this.image();

    if (!image) {
      return null;
    }

    return this.theme.choice() !== 'system' && this.theme.scheme() === 'dark'
      ? (image.dark ?? image.light)
      : image.light;
  });

  protected readonly systemDark = computed(() => {
    const image = this.image();

    return image?.dark && this.theme.choice() === 'system' ? image.dark : null;
  });

  private readonly brand = inject(BRAND_CONFIG);
  private readonly theme = inject(ThemeService);
  protected readonly number = inject(LogoIds).take();

  // the two crossings of the chain mark are cut out with masks; one pair of ids per instance
  protected readonly backId = `bx-logo-${this.number}-back-crossing`;
  protected readonly frontId = `bx-logo-${this.number}-front-crossing`;
}
