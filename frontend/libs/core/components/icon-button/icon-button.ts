import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

import { Button, type ButtonSize, type ButtonVariant } from '../button/button';
import { type IconName } from '../icon/icons';

/**
 * A button that shows only an icon. The accessible name is required (`label`): there is no text that could name it,
 * and the compiler rejects a template without it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button],
  selector: 'bx-icon-button',
  styleUrl: './icon-button.scss',
  templateUrl: './icon-button.html',
})
export class IconButton {
  /** A round, neutral control on a surface scrim over an image. */
  public readonly onImage = input(false, { transform: booleanAttribute });
  /** A 44 px target below lg, matching the menu button’s touch mode. */
  public readonly touch = input(false, { transform: booleanAttribute });
  public readonly icon = input.required<IconName>();
  /** Accessible name of the button, such as "Delete message". */
  public readonly label = input.required<string>();
  public readonly variant = input<ButtonVariant>('tertiary');
  public readonly size = input<ButtonSize>('md');
  public readonly type = input<'button' | 'submit' | 'reset'>('button');
  public readonly disabled = input(false);
  public readonly expanded = input<boolean | undefined>(undefined);
  /** Toggle state, forwarded to the native button as aria-pressed. */
  public readonly pressed = input<boolean | undefined>(undefined);
  public readonly tabIndex = input<number | null>(null);
}
