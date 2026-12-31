import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BrandBanner, Logo } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES, STYLEGUIDE_DATA } from '../styleguide-data';
import { Swatch } from '../swatch/swatch';
import { ThemeStage } from '../themes/theme-stage';

/** The sizes of the favicon set in px: one PNG per size next to the SVG and the ICO. */
export const FAVICON_SIZES = [16, 32, 48, 64, 180, 192, 512] as const;

/** Brand: the logo on a light and a dark surface, the two brand colours, the favicon set and the banners. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrandBanner, Logo, StyleguideSection, Swatch, ThemeStage, TranslocoPipe],
  selector: 'bx-styleguide-brand',
  styleUrl: './styleguide-brand.scss',
  templateUrl: './styleguide-brand.html',
})
export class StyleguideBrand {
  // the label is the build-out's own name of the slot (color.brandLabels); without it the translated starter text
  protected readonly colors = ['orange', 'blue'].map(key => ({
    key,
    hex: STYLEGUIDE_DATA.brand[key] ?? '',
    label: STYLEGUIDE_DATA.brandLabels?.[key] ?? null,
  }));
  protected readonly sizes = FAVICON_SIZES;
  // the logo in every theme and scheme, scheme by scheme: four columns, two rows
  protected readonly variants = SCHEMES.flatMap(scheme =>
    STYLEGUIDE_DATA.presets.map(preset => ({ theme: preset.id, scheme })),
  );
  protected readonly code = `<bx-logo />
<bx-logo label="Ada Studio" />

/* the logo is corporate identity: color.brand.orange and color.brand.blue in every theme and scheme */
<bx-logo />  <!-- the same in every theme of the project, light and dark -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/assets/brand/banner/basic-banner-dark-mode.webp" type="image/webp" />
  <img src="/assets/brand/banner/basic-banner-light-mode.jpg" width="2400" height="800" alt="basic" />
</picture>

/* the same, following data-scheme first and prefers-color-scheme otherwise */
<bx-brand-banner />`;
}
