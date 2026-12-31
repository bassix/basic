import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Button, Card, Chip } from '@basic/components';
import { Logo } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguidePresets } from '../presets';
import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES, STYLEGUIDE_DATA } from '../styleguide-data';
import { Swatch } from '../swatch/swatch';

import { ThemeStage } from './theme-stage';

/** Basics: the four themes as four small products, each in light and dark on its own background. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Card, Chip, Logo, StyleguideSection, Swatch, ThemeStage, TranslocoPipe],
  selector: 'bx-styleguide-themes',
  styleUrl: './styleguide-themes.scss',
  templateUrl: './styleguide-themes.html',
})
export class StyleguideThemes {
  protected readonly presets = inject(StyleguidePresets);
  // per theme and scheme: the seeds of the brand colours and the two surface roles of that scheme
  protected readonly panels = STYLEGUIDE_DATA.presets.map(preset => ({
    id: preset.id,
    stages: SCHEMES.map(scheme => ({
      scheme,
      swatches: [
        { role: 'primary', hex: preset.seed['primary'] ?? '' },
        { role: 'secondary', hex: preset.seed['secondary'] ?? '' },
        { role: 'tertiary', hex: preset.seed['tertiary'] ?? '' },
        { role: 'background', hex: preset.schemes[scheme]['background']?.hex ?? '' },
        { role: 'surface', hex: preset.schemes[scheme]['surface']?.hex ?? '' },
      ],
    })),
  }));
  protected readonly code = `<section bxThemeStage="indigo" bxThemeScheme="dark">
  <bx-logo />
  <bx-button>Get started</bx-button>
</section>

/* bxThemeStage sets every --bx-<role> variable of the theme and scheme on its element,
   so the bx components inside follow it; the page theme itself is chosen with ThemeService */
this.theme.chooseTheme('indigo');`;
}
