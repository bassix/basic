import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  computed,
  inject,
  input,
} from '@angular/core';
import { ThemeService } from '@basic/components';

import { SITE_NAME } from '../public-shell/site-name';

/**
 * The brand banner (R-21-56): `basic-banner-light-mode` or `-dark-mode`, 2400x800, in a `<picture>` that is never
 * cropped. The effective scheme (`data-scheme`, set by the theme toggle or a stored choice) picks the banner directly,
 * so the server renders the right image and the toggle switches it; with the choice "system" the picture follows
 * `prefers-color-scheme` (the server cannot know it), which is the effective scheme as well.
 *
 * With `bleed` the banner is a band across the full viewport width (the `full` column of `bx-page-frame`, no
 * radius): its candidates carry the width descriptor of the artwork and `sizes="100vw"`, so the browser picks the
 * file for the viewport. Only the 2400 px artwork exists, so wider screens scale it up; the 3:1 ratio is kept and
 * nothing is cropped.
 *
 * `priority` marks the banner as the largest image in the first viewport (the LCP element, R-23-36): it then loads with
 * `fetchpriority="high"` and never lazily. Every other banner loads lazily.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.bleed]': 'bleed()' },
  selector: 'bx-brand-banner',
  styleUrl: './brand-banner.scss',
  templateUrl: './brand-banner.html',
})
export class BrandBanner {
  /** The accessible name of the image; the site name of the website unless the caller gives another. */
  public readonly alt = input(inject(SITE_NAME));
  /** True when the banner is the first image of the page: high fetch priority instead of lazy loading. */
  public readonly priority = input(false);
  /** True for the full-bleed band instead of the boxed, rounded picture. */
  public readonly bleed = input(false, { transform: booleanAttribute });

  protected readonly width = 2400;
  protected readonly height = 800;
  protected readonly dark = '/assets/brand/banner/basic-banner-dark-mode';
  protected readonly light = '/assets/brand/banner/basic-banner-light-mode';
  /** The base path of the chosen scheme; null while the visitor follows the system setting. */
  protected readonly chosen = computed(() =>
    this.theme.choice() === 'system'
      ? null
      : `/assets/brand/banner/basic-banner-${this.theme.scheme()}-mode`,
  );

  protected readonly sizes = computed(() => (this.bleed() ? '100vw' : null));

  private readonly theme = inject(ThemeService);

  /** The `srcset` of one file: a bare URL in the box, with its width descriptor in the band. */
  protected source(base: string, extension: 'jpg' | 'webp'): string {
    return this.bleed() ? `${base}.${extension} ${this.width}w` : `${base}.${extension}`;
  }
}
