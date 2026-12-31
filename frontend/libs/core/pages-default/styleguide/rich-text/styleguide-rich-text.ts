import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RichText } from '@basic/components';

import { DEMO_OPERATOR_PROVIDER } from '../contact/contact-demo';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

import { RICH_TEXT_SAMPLE } from './rich-text-sample';

/** Components: the rich text of the API (R-22-04, R-95-06). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, StyleguideNotes, StyleguideSection],
  // the contact links of the sample decode made-up values and send no request
  providers: [DEMO_OPERATOR_PROVIDER],
  selector: 'bx-styleguide-rich-text',
  templateUrl: './styleguide-rich-text.html',
})
export class StyleguideRichText {
  protected readonly sample = RICH_TEXT_SAMPLE;
  protected readonly notes = ['contact', 'links', 'structure'].map(
    key => `styleguide.richText.notes.${key}`,
  );
  protected readonly code = '<bx-rich-text [html]="page.bodyHtml" />';
}
