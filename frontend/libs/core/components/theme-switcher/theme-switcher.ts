import { ChangeDetectionStrategy, Component, booleanAttribute, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { UniqueId } from '../form-field/unique-id';
import { ThemeService } from '../theme-toggle/theme-service';

import { THEME_SWATCHES, ThemeSwatch } from './theme-swatch';

/**
 * Theme switcher: a group of native radio buttons (arrow keys, focus and touch come from the browser), one per theme,
 * each with a swatch pair and the theme name. A change applies the theme and writes the `bx_theme` cookie through the
 * root-provided ThemeService. Like the theme toggle it belongs in the page shell, outside routed content. A project
 * with a single theme (one brand, light and dark) shows nothing: the theme toggle is its whole appearance choice.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ThemeSwatch, TranslocoPipe],
  selector: 'bx-theme-switcher',
  styleUrl: './theme-switcher.scss',
  templateUrl: './theme-switcher.html',
})
export class ThemeSwitcher {
  /** Hides the names visually (the swatches stay; the names remain the accessible names), for the header bar. */
  public readonly compact = input(false, { transform: booleanAttribute });

  protected readonly theme = inject(ThemeService);
  protected readonly options = THEME_SWATCHES;
  /** One radio group per switcher: the header, the menu and the footer each have one. */
  protected readonly group = inject(UniqueId).next('bx-theme-switcher');
}
