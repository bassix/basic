import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { injectLocale } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type StyleguidePageEntry } from '../styleguide-pages';

/** Pages of the style guide as a list of cards: the name of each page as a link and its lead. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  selector: 'bx-styleguide-cards',
  styleUrl: './styleguide-cards.scss',
  templateUrl: './styleguide-cards.html',
})
export class StyleguideCards {
  public readonly pages = input.required<readonly StyleguidePageEntry[]>();
  /** The label of the list for screen readers. */
  public readonly label = input.required<string>();

  protected readonly locale = injectLocale();
}
