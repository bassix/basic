import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { NewsletterOffer } from './newsletter-offer';
import { NewsletterSignup } from './newsletter-signup';

/** Availability participates in SSR; the form loads its token only near the viewport. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-newsletter-section',
  host: { '[class.available]': 'offered()', '[attr.data-lists]': 'lists()' },
  imports: [NewsletterSignup, TranslocoPipe],
  templateUrl: './newsletter-section.html',
  styleUrl: './newsletter-section.scss',
})
export class NewsletterSection {
  public readonly sectionId = input('newsletter');
  private readonly offer = inject(NewsletterOffer);
  /**
   * The server render keeps its answer on the host (`available`, `data-lists`). A section that hydrates on its
   * viewport waits for the shared offer after the transfer cache is gone: until the answer is there it stays as the
   * server drew it, instead of disappearing and pushing the page up and down. An inactive module never loads.
   */
  private readonly served = (() => {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

    return {
      offered: host.classList.contains('available'),
      lists: Number(host.getAttribute('data-lists')) || 0,
    };
  })();
  protected readonly lists = computed(() =>
    this.offer.loading() ? this.served.lists : this.offer.lists().length,
  );
  protected readonly offered = computed(() =>
    this.offer.loading() ? this.served.offered : this.offer.available(),
  );
}
