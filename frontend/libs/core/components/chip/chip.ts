import { NgTemplateOutlet } from '@angular/common';
import { booleanAttribute, ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';

/**
 * A chip: a short label for a value, a filter or a tag. A removable chip has a real button named "Remove <label>"
 * that emits `removed`; the owner of the list removes the chip and moves focus to the next one. Put chips in a `ul`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslocoPipe, RouterLink, NgTemplateOutlet],
  selector: 'bx-chip',
  host: {
    '[attr.data-size]': 'size()',
    '[attr.data-wrap]': "wrap() ? '' : null",
    '[attr.data-variant]': "variant() === 'default' ? null : variant()",
    '[attr.data-current-style]': "currentStyle() === 'tinted' ? 'tinted' : null",
  },
  styleUrl: './chip.scss',
  templateUrl: './chip.html',
})
export class Chip {
  public readonly wrap = input(false, { transform: booleanAttribute });
  public readonly size = input<'sm' | 'md' | 'lg'>('md');
  public readonly variant = input<'default' | 'tag'>('default');
  public readonly currentStyle = input<'default' | 'tinted'>('default');
  public readonly label = input.required<string>();
  public readonly href = input<string | null>(null);
  public readonly count = input<number | null>(null);
  public readonly current = input(false);
  public readonly removable = input(false);
  /** Emits when the visitor presses the remove button. */
  public readonly removed = output<void>();
}
