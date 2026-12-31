import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { BRAND_CONFIG } from '../../icon/brand-config';
import { IconButton } from '../../icon-button/icon-button';
import { MOTION_ICONS, motionIcons } from '../motion-icons';
import { MotionState } from '../motion-state';

/** `quiet`: a small sign without a box, for pages that should not be about their controls. `boxed`: a framed button. */
export type MotionLook = 'quiet' | 'boxed';

/**
 * The control that pauses all motion of the page (WCAG 2.2.2), in both looks. The quiet sign carries its own
 * contrast: it is drawn twice, in the text colour and, a little larger, in the surface colour behind it, so it stands
 * out from a picture as well as from any coloured ground. A plain button, because the shared one always brings a box
 * or the primary colour.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-motion-sign',
  imports: [IconButton, TranslocoPipe],
  providers: [{ provide: BRAND_CONFIG, useFactory: motionIcons }],
  templateUrl: './motion-sign.html',
  styleUrl: './motion-sign.scss',
  host: {
    'data-motion-control': '',
    '[attr.data-look]': 'look()',
    '[class.paused]': 'state.paused()',
  },
})
export class MotionSign {
  public readonly look = input<MotionLook>('quiet');
  protected readonly state = inject(MotionState);
  protected readonly icon = computed(() => (this.state.paused() ? 'play_arrow' : 'pause'));
  protected readonly path = computed(() => MOTION_ICONS[this.icon()]);
}
