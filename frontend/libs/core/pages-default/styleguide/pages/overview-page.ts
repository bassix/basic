import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideCards } from '../cards/styleguide-cards';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { STYLEGUIDE_PAGES } from '../styleguide-pages';

/** `/:lang/styleguide`: the six layers of the design system with their pages, and the direction of dependencies. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideCards, StyleguideLayout, TranslocoPipe],
  selector: 'bx-styleguide-overview-page',
  styleUrl: './overview-page.scss',
  templateUrl: './overview-page.html',
})
export class OverviewPage {
  protected readonly layers = STYLEGUIDE_PAGES.filter(page => page.path !== '' && !page.parent);
  /** A layer imports only from the layers after it (ESLint import boundaries). */
  protected readonly direction = ['applications', 'features', 'templates', 'components', 'basics'];
}
