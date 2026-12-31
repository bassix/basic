import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { BRAND_CONFIG } from './brand-config';
import { ICON_PATHS, type IconName } from './icons';

/**
 * An icon of the starter (Material Symbols Rounded, weight 300) as an inline SVG that takes the text color.
 * Decorative by default (`aria-hidden`): the surrounding text or the `aria-label` of the control names the action.
 * Give `label` only for an icon that stands alone and carries meaning; then it is an image with that name.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-icon',
  styleUrl: './icon.scss',
  templateUrl: './icon.html',
})
export class Icon {
  /**
   * Name of the icon: a key of `ICON_PATHS` or of `icons` in the build-out's `libs/project/brand/brand.json`
   * (the starter's win; an unknown name draws nothing).
   */
  public readonly name = input.required<IconName | (string & Record<never, never>)>();
  /** Accessible name of a meaningful icon; leave empty for a decorative one. */
  public readonly label = input<string>();

  protected readonly path = computed(() => {
    const name = this.name();

    return Object.hasOwn(ICON_PATHS, name)
      ? ICON_PATHS[name as keyof typeof ICON_PATHS]
      : Object.hasOwn(this.brand.icons, name)
        ? this.brand.icons[name]
        : null;
  });

  private readonly brand = inject(BRAND_CONFIG);
}
