import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MOTION_ICONS } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { SCHEMES } from '../../styleguide-data';
import { ThemeStage } from '../../themes/theme-stage';

/**
 * Both looks of the pause sign on every ground it can stand on, in light and dark. These are drawings of
 * `bx-motion-sign` at rest: a live one would pause the page and stand there without anything to pause (R-93-32).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-motion-looks',
  imports: [ThemeStage, TranslocoPipe],
  templateUrl: './motion-looks.html',
  styleUrl: './motion-looks.scss',
})
export class MotionLooks {
  protected readonly looks = ['quiet', 'boxed'] as const;
  protected readonly grounds = ['surface', 'colour', 'picture'] as const;
  protected readonly schemes = SCHEMES;
  protected readonly pause = MOTION_ICONS.pause;
}
