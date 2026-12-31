import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';

/**
 * The written guides of the style guide, one per page: the layer order with the `@apply` rule (Basics), the manual
 * "Add your own component" (Components).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-guides',
  styleUrls: ['./styleguide-guides.scss'],
  templateUrl: './styleguide-guides.html',
})
export class StyleguideGuides {
  /** The guide this place shows. */
  public readonly guide = input.required<'layers' | 'ownComponent'>();

  protected readonly steps = [
    'folder',
    'selector',
    'stylesheet',
    'texts',
    'spec',
    'entry',
  ] as const;
  protected readonly layersCode = `/* styles.scss of the app */
@layer theme, base, components, utilities;
@import 'tailwindcss/preflight.css' layer(base);
@import 'libs/project/basics-generated/base.css';

/* teaser.scss: allowed */
@reference "#basic.css";

.teaser {
  @apply rounded-md bg-surface-container p-4 text-on-surface;
}

/* teaser.scss: rejected by yarn lint:styles */
.teaser {
  color: blue;
  padding: 17px;
  @apply bg-[red];
}`;
  protected readonly componentCode = `libs/core/components/teaser/
  teaser.ts        // @Component({ selector: 'bx-teaser', changeDetection: OnPush, ... })
  teaser.html
  teaser.scss      // @reference "#basic.css"; then selectors with @apply only
  teaser.spec.ts   // states and accessible name
// plus: libs/core/i18n/<locale>/core.json (seven languages) and a bx-styleguide-section entry`;
}
