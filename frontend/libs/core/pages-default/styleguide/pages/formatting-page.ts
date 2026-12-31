import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideFormatting } from '../formatting/styleguide-formatting';
import { StyleguideLayout } from '../layout/styleguide-layout';

/** Editorial formatting next to the rich text and CMS component topics. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideFormatting, StyleguideLayout],
  selector: 'bx-styleguide-formatting-page',
  template: `<bx-styleguide-layout page="formatting">
    <bx-styleguide-formatting />
  </bx-styleguide-layout>`,
})
export class FormattingPage {}
