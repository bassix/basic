import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectNumberFormat } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_DATA, TEXTURE_LIMITS } from '../styleguide-data';
import { DepthSpecimen } from '../token-specimen';

/** Basics: radii, elevation, and the page texture with the glass surfaces. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DepthSpecimen, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-shapes',
  styleUrls: ['../styleguide-table.scss', './styleguide-shapes.scss'],
  templateUrl: './styleguide-shapes.html',
})
export class StyleguideShapes {
  protected readonly number = injectNumberFormat();
  protected readonly radii = Object.entries(STYLEGUIDE_DATA.radius);
  protected readonly shadows = Object.keys(STYLEGUIDE_DATA.elevation);
  protected readonly elevations = STYLEGUIDE_DATA.elevation;
  protected readonly blurs = Object.entries(STYLEGUIDE_DATA.blur ?? {});
  protected readonly dropShadows = STYLEGUIDE_DATA.effects?.dropShadows === true;
  protected readonly bandTexture = STYLEGUIDE_DATA.texture.bandDark;
  protected readonly bandGlass = STYLEGUIDE_DATA.glass.bandDark;
  protected readonly headingAccent = STYLEGUIDE_DATA.headingAccent;
  protected readonly bandEffectsCode = [
    this.bandTexture
      ? `section {
  @apply bg-band-dark bg-band-texture text-on-band-dark;
}`
      : '',
    this.bandGlass
      ? `.card {
  @apply glass-band-dark; /* glass-band-dark-solid forces the checked fallback */
}`
      : '',
    this.headingAccent
      ? `.heading span {
  @apply heading-accent; /* every stop is checked on headingAccent.backgrounds */
}`
      : '',
  ]
    .filter(code => code.length > 0)
    .join('\n\n');
  protected readonly textureRows = [
    {
      limit: TEXTURE_LIMITS.glow,
      value: STYLEGUIDE_DATA.texture.glow.primary,
      variable: '--bx-texture-glow-primary',
    },
    {
      limit: TEXTURE_LIMITS.glow,
      value: STYLEGUIDE_DATA.texture.glow.secondary,
      variable: '--bx-texture-glow-secondary',
    },
    {
      limit: TEXTURE_LIMITS.grain,
      value: STYLEGUIDE_DATA.texture.grain.opacity,
      variable: '--bx-texture-grain-opacity',
    },
    {
      limit: TEXTURE_LIMITS.grid,
      value: STYLEGUIDE_DATA.texture.grid.opacity,
      variable: '--bx-texture-grid-opacity',
    },
  ];
  protected readonly radiusCode = `.card {
  @apply rounded-md; /* var(--bx-radius-md) */
}`;
  protected readonly elevationCode = `.dialog {
  @apply shadow-high; /* var(--bx-shadow-high) */
}`;
  protected readonly textureCode = `body::before {
  @apply bg-texture; /* glows, grain and dot grid, fixed behind the page */
}

.card {
  @apply glass; /* glass-solid forces the fallback */
}`;
}
