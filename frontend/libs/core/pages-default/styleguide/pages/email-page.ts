import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideShellsEmail } from '../shells-email/styleguide-shells-email';

/** The production email previews, delivery tokens and client limitations in one place. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideLayout, StyleguideShellsEmail],
  selector: 'bx-styleguide-email-page',
  template: `<bx-styleguide-layout page="email"><bx-styleguide-shells-email /></bx-styleguide-layout>`,
})
export class EmailPage {}
