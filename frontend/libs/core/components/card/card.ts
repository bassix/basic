import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';

import { UniqueId } from '../form-field/unique-id';
import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

export type CardVariant = 'outlined' | 'filled';

/**
 * A card groups one subject: a heading, content and, in the `actions` slot, the buttons or links that belong to it;
 * the `meta` slot puts a short note into the header beside the heading (the data timestamp of an admin card).
 * It is an `article` named by its heading. The heading level is the owner's choice (`level`), so the outline of the
 * page stays right; the heading is a `role="heading"` with `aria-level` for that reason. A 1 px outline marks the
 * `outlined` card, a tinted surface the `filled` one; neither uses a line between its parts.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-variant]': 'variant()' },
  imports: [Icon],
  selector: 'bx-card',
  styleUrl: './card.scss',
  templateUrl: './card.html',
})
export class Card {
  public readonly heading = input.required<string>();
  public readonly icon = input<IconName>();
  /** Level of the heading (2 to 6), one below the heading of the surrounding section. */
  public readonly level = input<2 | 3 | 4 | 5 | 6>(3);
  public readonly variant = input<CardVariant>('outlined');

  protected readonly id = inject(UniqueId).next('bx-card');
}
