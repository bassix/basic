import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideActions } from '../actions/styleguide-actions';
import { StyleguideLayout } from '../layout/styleguide-layout';

/** `/:lang/styleguide/components/actions`: buttons, the icon button, the button group and links. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideActions, StyleguideLayout],
  selector: 'bx-styleguide-actions-page',
  template: `<bx-styleguide-layout page="actions">
    @defer (on idle; hydrate on interaction) {
      <bx-styleguide-actions />
    }
  </bx-styleguide-layout>`,
})
export class ActionsPage {}
