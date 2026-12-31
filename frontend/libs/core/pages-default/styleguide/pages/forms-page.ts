import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideFormExamples } from '../form-examples/styleguide-form-examples';
import { StyleguideForms } from '../forms/styleguide-forms';
import { StyleguideUpload } from '../forms/styleguide-upload';
import { StyleguideLayout } from '../layout/styleguide-layout';

/** `/:lang/styleguide/forms`: fields, choices, the search field and complete example forms. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideFormExamples, StyleguideForms, StyleguideLayout, StyleguideUpload],
  selector: 'bx-styleguide-forms-page',
  template: `<bx-styleguide-layout page="forms">
    <bx-styleguide-forms />
    <bx-styleguide-form-examples />
    <bx-styleguide-upload />
    <bx-styleguide-forms optionExamples />
  </bx-styleguide-layout>`,
})
export class FormsPage {}
