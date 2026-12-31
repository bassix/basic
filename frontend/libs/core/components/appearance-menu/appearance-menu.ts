import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';
import { MenuButton } from '../menu-button/menu-button';
import { ThemeService } from '../theme-toggle/theme-service';

import { AppearanceOptions } from './appearance-options/appearance-options';

/**
 * Compact appearance switcher for the header bar: a menu button with the palette icon opens a menu with two groups,
 * the scheme (System, Light, Dark) and the theme (swatches and names). A choice applies at once and is remembered
 * through the root-provided ThemeService (cookies `bx_scheme` and `bx_theme`); System follows `prefers-color-scheme`.
 * Project appearance-label and appearance-icon to replace the trigger slots, or use the label, icon and text inputs.
 * A pinned scheme offers no appearance control.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, MenuButton, AppearanceOptions, TranslocoPipe],
  selector: 'bx-appearance-menu',
  styleUrl: './appearance-menu.scss',
  templateUrl: './appearance-menu.html',
})
export class AppearanceMenu {
  public readonly label = input<string>();
  public readonly icon = input<IconName>('palette');
  public readonly text = input<string>();
  /** Which edge of the button the menu lines up with; "end" at the right edge of a page (the header). */
  public readonly align = input<'start' | 'end'>('end');
  /** Where the menu opens: below the button, or above it in the page footer. */
  public readonly placement = input<'below' | 'above'>('below');

  // Both the deferred choices and the recovery button provide a menu item.
  protected readonly entry = viewChild('entry');
  protected readonly loading = viewChild('loading');
  protected readonly theme = inject(ThemeService);
  private readonly document = inject(DOCUMENT);

  protected reload(): void {
    this.document.location.reload();
  }
}
