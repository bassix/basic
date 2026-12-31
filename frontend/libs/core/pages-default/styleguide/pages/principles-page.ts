import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguidePrinciples } from '../principles/styleguide-principles';

/**
 * `/:lang/styleguide/principles`: the principles of design/principles.md, and the UI checklist.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideLayout, StyleguidePrinciples],
  selector: 'bx-styleguide-principles-page',
  template: `<bx-styleguide-layout page="principles">
    <bx-styleguide-principles />
  </bx-styleguide-layout>`,
})
export class PrinciplesPage {}
