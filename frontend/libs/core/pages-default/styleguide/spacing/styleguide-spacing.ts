import { ChangeDetectionStrategy, Component } from '@angular/core';

import { injectNumberFormat } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_DATA } from '../styleguide-data';

/** Basics: the spacing scale. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection],
  selector: 'bx-styleguide-spacing',
  styleUrl: './styleguide-spacing.scss',
  templateUrl: './styleguide-spacing.html',
})
export class StyleguideSpacing {
  protected readonly number = injectNumberFormat();
  protected readonly unit = STYLEGUIDE_DATA.space.unit;
  protected readonly steps = STYLEGUIDE_DATA.space.scale;
  protected readonly spacingCode = `.card {
  @apply p-4 gap-6; /* 16 px padding, 24 px gap: steps of the scale times 4 px */
}`;
}
