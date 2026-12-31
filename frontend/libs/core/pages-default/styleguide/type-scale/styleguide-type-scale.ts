import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { formatCssValue, injectLocale } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_DATA } from '../styleguide-data';
import { TypeSpecimen } from '../token-specimen';

/** Basics: the type scale with the mobile variants. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe, TypeSpecimen],
  selector: 'bx-styleguide-type-scale',
  styleUrls: ['./styleguide-type-scale.scss', './styleguide-type-scale-mobile.scss'],
  templateUrl: './styleguide-type-scale.html',
})
export class StyleguideTypeScale {
  protected readonly types = STYLEGUIDE_DATA.type;
  /** The dense styles of the admin area (`text-dense-<name>`), figures tabular where the token says so. */
  protected readonly dense = [
    'title',
    'title-compact',
    'section',
    'table',
    'label',
    'meta',
    'figure',
  ] as const;
  protected readonly typeCode = `<h2 class="title">...</h2>

.title {
  @apply text-headline-2 md:text-headline-1; /* text-headline-2-m for the smaller mobile size */
}`;

  private readonly locale = injectLocale();

  protected css(value: string): string {
    return formatCssValue(value, this.locale());
  }
}
