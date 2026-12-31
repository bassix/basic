import { Injectable, computed, inject } from '@angular/core';
import { type ThemeId, ThemeService } from '@basic/components';

import { DEFAULT_PRESET, type Preset, STYLEGUIDE_DATA } from './styleguide-data';

/**
 * The preset of the style guide page: one of the four themes of design/tokens.json (`basic` first). It is the real
 * theme of the page (the ThemeService, `data-theme` on `<html>`), so the style guide and the theme switcher of the
 * header stay in sync, and a choice is remembered in the `bx_theme` cookie like any other theme choice.
 */
@Injectable()
export class StyleguidePresets {
  public readonly presets: readonly Preset[] = STYLEGUIDE_DATA.presets;

  private readonly theme = inject(ThemeService);

  /** The preset of the active theme. */
  public readonly current = computed(
    () => this.presets.find(preset => preset.id === this.theme.theme()) ?? DEFAULT_PRESET,
  );

  public select(id: string): void {
    const preset = this.presets.find(item => item.id === id);

    if (preset) {
      this.theme.chooseTheme(preset.id as ThemeId);
    }
  }
}
