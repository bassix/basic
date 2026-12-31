import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Icon } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type ListingViewName } from './listing-view';

/** Two icon buttons (`aria-pressed`) that switch a listing between the list and the grid layout. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe],
  selector: 'bx-view-switch',
  host: { '[attr.data-variant]': "variant() === 'separate' ? 'separate' : null" },
  styleUrl: './view-switch.scss',
  templateUrl: './view-switch.html',
})
export class ViewSwitch {
  public readonly variant = input<'default' | 'separate'>('default');
  public readonly value = input.required<ListingViewName>();
  public readonly changed = output<ListingViewName>();
}
