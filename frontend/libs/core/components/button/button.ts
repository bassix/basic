import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';
import { preventLiveDefault } from '../prevent-live-default';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

/**
 * A button: a thin wrapper around the native `button`, so Enter, Space, focus and form submit come from the browser.
 * One `primary` button per view; `secondary` and `tertiary` for the other actions, `danger` for what cannot be
 * undone.
 * - `disabled` sets the native attribute (not focusable, not announced as available).
 * - `loading` keeps the button focusable and sets `aria-busy`; clicks and submits are ignored and the loading text is
 *   announced politely, so a double click cannot send twice.
 * - `pressed` makes it a toggle button: `true` and `false` set `aria-pressed="true"`/`"false"` on the native button,
 *   `undefined` (the default) sets no attribute; the pressed look is the secondary container color.
 * - For an icon-only button use `bx-icon-button`, which requires the accessible name. The `data-state` attribute
 *   forces a state for the style guide ("hover", "focus", "active"); real pages leave it out.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-variant]': 'variant()',
    '[attr.data-size]': 'size()',
    '[class.bx-needs-js]': 'needsJavaScript()',
  },
  imports: [Icon, TranslocoPipe],
  selector: 'bx-button',
  styleUrl: './button.scss',
  templateUrl: './button.html',
})
export class Button {
  public readonly variant = input<ButtonVariant>('primary');
  public readonly size = input<ButtonSize>('md');
  /** Hide a script-only action when scripting is disabled, without a hydration layout change. */
  public readonly needsJavaScript = input(false);
  /** Type of the native button; `submit` submits the surrounding form. */
  public readonly type = input<'button' | 'submit' | 'reset'>('button');
  public readonly icon = input<IconName>();
  /** Puts the icon after the text instead of before it. */
  public readonly iconEnd = input(false);
  public readonly loading = input(false);
  public readonly disabled = input(false);
  /** Pressed state of a toggle button, forwarded as `aria-pressed`; leave it undefined for an ordinary button. */
  public readonly pressed = input<boolean | undefined>(undefined);
  /** Expanded state of the controlled content; omitted for ordinary buttons. */
  public readonly controls = input<string>();
  public readonly expanded = input<boolean | undefined>(undefined);
  /** Accessible name; needed when the button has no text. */
  public readonly label = input<string>();
  public readonly describedBy = input<string>();
  /** Composite controls can keep pointer buttons outside their own roving Tab order, including in SSR. */
  public readonly tabIndex = input<number | null>(null);

  protected guard(event: Event): void {
    if (this.loading()) {
      preventLiveDefault(event);
      event.stopPropagation();
    }
  }
}
