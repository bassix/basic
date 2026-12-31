import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ContactLink, Icon, PublicContacts } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

import { DEMO_OPERATOR_PROVIDER } from './contact-demo';

/** Components: the contact link, decoded after hydration (R-95-03, R-22-11). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContactLink, Icon, PublicContacts, StyleguideNotes, StyleguideSection, TranslocoPipe],
  // the links decode made-up values and send no request
  providers: [DEMO_OPERATOR_PROVIDER],
  selector: 'bx-styleguide-contact',
  styleUrl: './styleguide-contact.scss',
  templateUrl: './styleguide-contact.html',
})
export class StyleguideContact {
  protected readonly kinds = ['email', 'phone', 'mobile', 'whatsapp'] as const;
  protected readonly notes = ['server', 'decoded', 'name'].map(
    key => `styleguide.contact.notes.${key}`,
  );
  protected readonly code = `<bx-contact-link kind="email" />
<bx-contact-link kind="phone" />
<bx-contact-link kind="mobile" />
<bx-contact-link kind="whatsapp" />
<bx-public-contacts />

<ul data-surface="band-dark">
  <li>
    <bx-icon name="mail" />
    <bx-contact-link kind="email" linkStyle="plain" />
  </li>
</ul>`;
}
