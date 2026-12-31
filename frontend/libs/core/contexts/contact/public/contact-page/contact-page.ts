import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PublicContacts, PageHead, injectLocale } from '@basic/components';
import { NewsletterSection } from '@basic/contexts/newsletter';
import { ContactNoscript, FOOTER_OPTIONS } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { CONTACT_TEXTS } from '../../contact-texts';
import { ContactForm } from '../contact-form/contact-form';
import { CONTACT_SIDEBAR } from '../contact-sidebar';

/**
 * The contact page (`/:lang/contact`, R-31-11): the head of a content page (breadcrumb, the one heading, the lead),
 * the note that the message goes by e-mail to the operator, the form and, below it, the operator's contact values as
 * `bx-public-contacts` (decoded after hydration, R-95-03). The texts come from `contact.page.*` of the Contact scope;
 * title and description from the route data. A build-out may add a sidebar block beside the form.
 * The newsletter participates in initial hydration so its SSR availability comes from the transfer cache before
 * it expires. Deferring this section until scrolling can refetch it and move the footer below it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CONTACT_TEXTS],
  imports: [
    NewsletterSection,
    ContactForm,
    NgComponentOutlet,
    PublicContacts,
    ContactNoscript,
    PageHead,
    TranslocoPipe,
  ],
  selector: 'bx-contact-page',
  styleUrl: './contact-page.scss',
  templateUrl: './contact-page.html',
})
export class ContactPage {
  protected readonly newsletter = (
    inject(FOOTER_OPTIONS).newsletter?.placements ?? ['home', 'contact']
  ).includes('contact');
  protected readonly locale = injectLocale();
  /** Null in the starter; a build-out's block beside the form (`CONTACT_SIDEBAR`). */
  protected readonly sidebar = inject(CONTACT_SIDEBAR);
}
