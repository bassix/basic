import { Directive, computed, input } from '@angular/core';

import colors from '../../../../design/examples/categorical.json';
import { categoricalRoles } from '../../core/basics/categorical.ts';

const CATEGORIES = ['webdesign', 'development', 'hosting', 'seo', 'content', 'accessibility'];
const roles = { light: categoricalRoles(colors, 'light'), dark: categoricalRoles(colors, 'dark') };

/** Demo-only palette variables inherit the current scheme's on-surface tone through light-dark(). */
@Directive({
  selector: '[bxDemoCategory]',
  host: { '[style]': 'style()' },
})
export class DemoCategory {
  public readonly bxDemoCategory = input('');
  protected readonly style = computed(() => {
    const index = CATEGORIES.indexOf(this.bxDemoCategory()) + 1;
    if (index === 0) return {};
    const color = (prefix: string): string =>
      'light-dark(' +
      roles.light[prefix + index]?.hex +
      ', ' +
      roles.dark[prefix + index]?.hex +
      ')';
    return {
      '--bx-demo-category-background': color('cat-'),
      '--bx-demo-category-text': color('on-cat-'),
      'background-color': 'var(--bx-demo-category-background)',
      color: 'var(--bx-demo-category-text)',
    };
  });
}
