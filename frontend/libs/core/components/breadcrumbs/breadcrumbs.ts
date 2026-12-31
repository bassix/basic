import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Icon } from '../icon/icon';

export interface BreadcrumbItem {
  readonly label: string;
  /** Router address of the step; the last item is the current page and needs none. */
  readonly href?: string;
  /** Query parameters of the step, passed apart from the path so that the router does not encode them into it. */
  readonly query?: Readonly<Record<string, string>>;
}

/**
 * Breadcrumbs: a `nav` landmark with a name, an ordered list of the steps from the start page, and the last item marked
 * with `aria-current="page"`. The current page is text, not a link to itself.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.compact]': 'compact()',
    '[attr.data-density]': "density() === 'compact' ? 'compact' : null",
    '[attr.data-tone]': "tone() === 'dark' ? 'dark' : null",
    '[attr.data-link-tone]': "linkTone() === 'muted' ? 'muted' : null",
  },
  imports: [Icon, RouterLink],
  selector: 'bx-breadcrumbs',
  styleUrl: './breadcrumbs.scss',
  templateUrl: './breadcrumbs.html',
})
export class Breadcrumbs {
  /** Accessible name of the landmark, such as "Breadcrumb". */
  public readonly label = input.required<string>();
  public readonly items = input.required<readonly BreadcrumbItem[]>();
  /** Keeps the query string of the current URL on every link (links to the current page). */
  public readonly preserveQuery = input(false, { transform: booleanAttribute });
  /**
   * The page identity of a phone toolbar: below `lg` one line with the current page and the level above it, never the
   * start page (the navigation has it); a long label is cut visually and stays whole for assistive technology.
   */
  public readonly compact = input(false, { transform: booleanAttribute });
  /** The current page is shown separately. Keep the final parent link navigable. */
  public readonly parentsOnly = input(false, { transform: booleanAttribute });
  /** Public-page spacing only: every ancestor remains visible. */
  public readonly density = input<'default' | 'compact'>('default');
  /** `dark` sets the trail on the dark band (roles `on-band-dark-*`), for the page head with `tone: 'dark'`. */
  public readonly tone = input<'default' | 'dark'>('default');
  /** `muted`: ancestor links in a quiet colour, no underline, regular weight; combines with `tone` and `density`. */
  public readonly linkTone = input<'default' | 'muted'>('default');
}
