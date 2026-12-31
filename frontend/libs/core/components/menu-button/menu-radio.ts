import { Directive, booleanAttribute, input } from '@angular/core';

/**
 * One choice of a group inside `bx-menu-button`: put it on a link (`<a bxMenuRadio>`, a choice that is an address, such
 * as a language) or on a button. It is a `menuitemradio` whose `aria-checked` follows `checked`, and it is not in the
 * Tab order (the menu moves focus with the arrow keys). The look comes from the stylesheet of the component that owns
 * the items (`[bxMenuRadio]`), because an item is part of its template.
 */
@Directive({
  host: {
    role: 'menuitemradio',
    tabindex: '-1',
    '[attr.aria-checked]': 'checked()',
  },
  selector: '[bxMenuRadio]',
})
export class MenuRadio {
  /** Whether this is the current choice of its group. */
  public readonly checked = input(false, { transform: booleanAttribute });
}
