import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  afterNextRender,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Button, Icon, PageHead, injectLocale } from '@basic/components';
import { formatDate, pageSegments } from '@basic/i18n';
import { SITE_NAME } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { CONTACT_TEXTS } from '../../contact-texts';
import { ContactSentStore } from '../contact-sent';

/**
 * The thanks page (`/:lang/contact/thanks`, R-31-11): the target after a 202 of the form and of the 303 of the
 * no-JS adapter. The head of a content page (breadcrumb, one heading, the confirmation in a polite live region) and
 * the way back. When the visitor arrives from the form inside the app, the heading takes the focus so that a screen
 * reader announces the result; a page load does not move the focus. After a send inside the app it also shows what
 * was sent, with a button to print it; the entries come from the memory of the tab (`ContactSentStore`), so a
 * reload or a direct visit shows the page without them. Printed, the page is only the summary under its heading.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CONTACT_TEXTS],
  imports: [Button, Icon, PageHead, RouterLink, TranslocoPipe],
  selector: 'bx-contact-thanks-page',
  styleUrl: './contact-thanks-page.scss',
  templateUrl: './contact-thanks-page.html',
})
export class ContactThanksPage {
  protected readonly locale = injectLocale();
  protected readonly contact = computed(() =>
    ['', this.locale(), ...pageSegments('contact', this.locale())].join('/'),
  );
  protected readonly sent = inject(ContactSentStore).take();
  protected readonly siteName = inject(SITE_NAME);
  /** Date and time of sending in the language of the page, in the visitor's own time zone. */
  protected readonly sentAt = computed(() =>
    this.sent === null
      ? ''
      : formatDate(this.sent.sentAt, this.locale(), {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZoneName: 'short',
        }),
  );

  private readonly document = inject(DOCUMENT);
  private readonly head = viewChild.required(PageHead);

  constructor() {
    const fromApp = (inject(Router).getCurrentNavigation()?.previousNavigation ?? null) !== null;

    afterNextRender(() => {
      if (fromApp) {
        this.head().focus();
      }
    });
  }

  protected print(): void {
    this.document.defaultView?.print();
  }
}
