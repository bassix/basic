import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MOTION_LIMITS, Motion, MotionPause, motionScore, Tab, Tabs } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES } from '../styleguide-data';
import { ThemeStage } from '../themes/theme-stage';

import { MOTION_EXAMPLE_SCORES } from './motion-example-scores';
import { MotionExamples } from './motion-examples/motion-examples';
import { MotionLooks } from './motion-looks/motion-looks';

/** Running artwork beside the exact authored frame, with limits taken from the public score contract. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Motion,
    MotionPause,
    MotionExamples,
    MotionLooks,
    NgTemplateOutlet,
    StyleguideSection,
    ThemeStage,
    TranslocoPipe,
    Tab,
    Tabs,
  ],
  selector: 'bx-styleguide-motion',
  styleUrl: './motion.scss',
  templateUrl: './motion.html',
})
export class StyleguideMotion {
  protected readonly rotateScore = motionScore({ rotate: { kind: 'rotate', period: 36 } });
  protected readonly selectedOption = signal(0);
  protected readonly options = ['page', 'placed', 'overlay', 'backdrop', 'stagger'] as const;
  protected readonly controls = {
    page: 'page',
    placed: 'none',
    overlay: 'overlay',
    backdrop: 'overlay',
    stagger: 'strip',
  } as const;
  protected readonly series = [0, 1, 2, 3];
  protected readonly optionScore = motionScore({
    pulse: { kind: 'pulse', period: 8, peak: { opacity: 0.3 }, stagger: 1 },
  });
  protected readonly optionCode = {
    page: `<bx-motion [score]="score" [label]="firstLabel">…</bx-motion>
<bx-motion [score]="score" [label]="secondLabel">…</bx-motion>`,
    placed: `<bx-motion-pause />
<bx-motion control="none" [score]="score" [label]="firstLabel">…</bx-motion>
<bx-motion control="none" [score]="score" [label]="secondLabel">…</bx-motion>`,
    overlay: `<bx-motion control="overlay" [score]="score" [label]="label">…</bx-motion>`,
    backdrop: `<bx-motion class="backdrop" control="overlay" decorative [score]="score" [label]="label">…</bx-motion>
// Component SCSS: .backdrop { @apply pointer-events-none; }
// The scene control restores pointer-events automatically.`,
    stagger: `const score = motionScore({
  pulse: { kind: 'pulse', period: 8, peak: { opacity: 0.3 }, stagger: 1 },
});
<bx-motion control="strip" look="boxed" [score]="score" [label]="label">
  @for (dot of [0, 1, 2, 3]; track dot) {
    <span class="dot" bxMotionPart="pulse"></span>
  }
</bx-motion>`,
  };
  protected readonly schemes = SCHEMES;
  protected readonly stress = Array.from({ length: MOTION_LIMITS.parts }, (_, index) => index);
  protected readonly stressScore = motionScore({
    dots: { kind: 'pulse', period: 9, peak: { opacity: 0.5 }, stagger: 'even' },
  });
  protected readonly limits = MOTION_LIMITS;
  protected readonly code =
    `const score = motionScore(${JSON.stringify(MOTION_EXAMPLE_SCORES, null, 2)});
<bx-motion [score]="score" [label]="label">
  <svg viewBox="0 0 100 100"><g bxMotionPart="rotate">…</g></svg>
</bx-motion>`;
}
