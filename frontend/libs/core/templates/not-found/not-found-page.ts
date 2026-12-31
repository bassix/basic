import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { PublicModuleState } from '@basic/api';
import {
  ContactCta,
  closingAvailable,
  injectLocale,
  injectPageFrame,
  PageHead,
  showsClosing,
} from '@basic/components';
import { pageSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { NotFoundMetadata } from './not-found-seo';

/**
 * The page for an address that does not exist: the head of a content page (one heading and one sentence) and two ways
 * on, the start page and the contact form.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContactCta, PageHead, RouterLink, TranslocoPipe],
  selector: 'bx-not-found-page',
  styleUrl: './not-found-page.scss',
  templateUrl: './not-found-page.html',
})
export class NotFoundPage {
  constructor() {
    inject(DestroyRef).onDestroy(inject(NotFoundMetadata).register());
  }

  protected readonly contactActive = toSignal(inject(PublicModuleState).publicActive('contact'), {
    initialValue: false,
  });
  protected readonly frame = injectPageFrame();
  protected readonly closingVisible = computed(
    () =>
      showsClosing(this.frame.closing, 'not-found') &&
      closingAvailable(this.frame.closing, this.contactActive()),
  );
  protected readonly eyebrowKey =
    typeof this.frame.head?.eyebrow === 'object' ? this.frame.head.eyebrow.key : null;
  protected readonly locale = injectLocale();
  protected readonly contact = computed(() =>
    ['', this.locale(), ...pageSegments('contact', this.locale())].join('/'),
  );
}
