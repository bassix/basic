import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Native navigation with the accepted Button recipes; RouterLink belongs on this anchor. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-variant]': 'variant()' },
  // The approved navigation control must be the native anchor, including when RouterLink is attached.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'a[bx-action-bar-link]',
  styleUrl: './action-bar-link.scss',
  templateUrl: './action-bar-link.html',
})
export class ActionBarLink {
  public readonly variant = input<'secondary' | 'tertiary'>('tertiary');
}
