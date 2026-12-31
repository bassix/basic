import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { UniqueId } from '../../form-field/unique-id';
import { MenuRadio } from '../../menu-button/menu-radio';
import { THEME_SWATCHES, ThemeSwatch } from '../../theme-switcher/theme-swatch';
import { type SchemeChoice } from '../../theme-toggle/scheme';
import { ThemeService } from '../../theme-toggle/theme-service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MenuRadio, ThemeSwatch, TranslocoPipe],
  selector: 'bx-appearance-options',
  styleUrl: './appearance-options.scss',
  templateUrl: './appearance-options.html',
})
export class AppearanceOptions {
  protected readonly theme = inject(ThemeService);
  protected readonly choices: readonly SchemeChoice[] = ['system', 'light', 'dark'];
  protected readonly options = THEME_SWATCHES;
  protected readonly uid = inject(UniqueId).next('bx-appearance-menu');
}
