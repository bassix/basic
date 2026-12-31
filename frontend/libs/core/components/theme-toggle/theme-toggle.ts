import { ChangeDetectionStrategy, Component, booleanAttribute, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { ThemeService } from './theme-service';

/**
 * Switch between the light and the dark scheme: a real button whose `aria-pressed` is true while the dark scheme is
 * active. The label ("Dark theme") stays the same and the visible state (On/Off) follows, as the pressed-button pattern
 * requires. The state lives in the root-provided ThemeService, so the button belongs in the page shell, outside routed
 * content: a route change neither hides it nor resets the scheme.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.touch]': 'touch()' },
  imports: [TranslocoPipe],
  selector: 'bx-theme-toggle',
  styleUrl: './theme-toggle.scss',
  templateUrl: './theme-toggle.html',
})
export class ThemeToggle {
  /** Hides the On/Off text below the xl breakpoint (the header bar); the state stays in `aria-pressed`. */
  public readonly compact = input(false, { transform: booleanAttribute });
  /** Below `lg` a touch target of 44 px (the admin's navigation drawer). */
  public readonly touch = input(false, { transform: booleanAttribute });

  protected readonly theme = inject(ThemeService);
}
