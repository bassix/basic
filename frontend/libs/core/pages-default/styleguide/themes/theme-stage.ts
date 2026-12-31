import { Directive, computed, inject, input } from '@angular/core';
import { type SchemeName } from '@basic/basics';
import { PICTURE_SCHEME } from '@basic/components';

import { presetOf, themeVariables } from '../styleguide-data';

/**
 * Shows the children of an element in ANOTHER theme and scheme than the page. The token CSS is scoped to
 * `html[data-theme][data-scheme]`, so a nested element cannot get a theme from the stylesheet; the directive sets every
 * `--bx-<role>` variable of the theme and scheme on its host instead (the bx components follow the inherited variables)
 * plus `color-scheme`, the background and the text colour of the theme. `data-theme` and `data-scheme` mark the stage
 * for tests and tools; they do not select any rule.
 * Picture blocks inherit the same local scheme without changing the visitor's global appearance or cookie.
 */
@Directive({
  host: {
    '[attr.data-theme]': 'bxThemeStage()',
    '[attr.data-scheme]': 'bxThemeScheme()',
    '[style]': 'style()',
  },
  selector: '[bxThemeStage]',
  providers: [{ provide: PICTURE_SCHEME, useFactory: () => inject(ThemeStage).bxThemeScheme }],
})
export class ThemeStage {
  /** The id of the theme (`basic`, `indigo`, `terracotta`, `sunset`). */
  public readonly bxThemeStage = input.required<string>();
  public readonly bxThemeScheme = input.required<SchemeName>();

  protected readonly style = computed(() => ({
    ...themeVariables(presetOf(this.bxThemeStage()), this.bxThemeScheme()),
    'color-scheme': this.bxThemeScheme(),
    'background-color': 'var(--bx-background)',
    color: 'var(--bx-on-background)',
  }));
}
