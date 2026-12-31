import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

const ICONS: Readonly<Record<Exclude<BadgeTone, 'neutral'>, IconName>> = {
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
  info: 'info',
};

/**
 * A status badge: the status as text (the content) and, besides the tone color, the shape of an icon, so the status
 * never rests on color alone. A neutral badge has no default icon. A badge is not interactive.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', '[attr.data-wrap]': 'wrap() ? "" : null' },
  imports: [Icon],
  selector: 'bx-badge',
  styleUrl: './badge.scss',
  templateUrl: './badge.html',
})
export class Badge {
  public readonly tone = input<BadgeTone>('neutral');

  /** `null` leaves the icon out where the badge is too narrow for it; the text says the status. */
  public readonly icon = input<IconName | null>();

  /** The text wraps instead of ending in an ellipsis, for a badge in a narrow tile or row whose text is long. */
  public readonly wrap = input(false, { transform: booleanAttribute });

  protected readonly effectiveIcon = computed(() => {
    const tone = this.tone();
    const icon = this.icon();

    return icon === undefined && tone !== 'neutral' ? ICONS[tone] : icon;
  });
}
