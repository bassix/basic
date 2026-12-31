import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';

/**
 * A child page as a card: image (projected with the `image` attribute), title as the link, teaser. The whole card is
 * the click target of the title link; the link is the only focus stop. Used by the Group overview and by the
 * subpages of a Page, so both look the same. The owner sets the heading level below its own section heading.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, RouterLink, TranslocoPipe],
  selector: 'bx-page-card',
  styleUrl: './page-card.scss',
  templateUrl: './page-card.html',
})
export class PageCard {
  /** Section navigation without an image band or a separate call to action. */
  public readonly compact = input(false, { transform: booleanAttribute });
  public readonly heading = input.required<string>();
  public readonly href = input.required<string>();
  public readonly teaser = input('');
  /** Level of the heading (2 to 4). */
  public readonly level = input<2 | 3 | 4>(3);
}
