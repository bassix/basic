import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Motion, type MotionControl, type MotionScore } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { SCHEMES } from '../../styleguide-data';
import { ThemeStage } from '../../themes/theme-stage';
import { MOTION_EXAMPLE_SCORES } from '../motion-example-scores';

/** The six authored scenes shared by the motion catalogue and build-out guide, without a section frame. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Motion, NgTemplateOutlet, ThemeStage, TranslocoPipe],
  selector: 'bx-motion-examples',
  styleUrl: './motion-examples.scss',
  templateUrl: './motion-examples.html',
})
export class MotionExamples {
  public readonly control = input<MotionControl>('page');
  protected readonly examples = Object.entries(MOTION_EXAMPLE_SCORES).map(([kind, entry]) => ({
    kind,
    score: { [kind]: entry } satisfies MotionScore,
  }));
  protected readonly schemes = SCHEMES;
}
