import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toApiError } from '@basic/api';
import { Button, injectLocale, injectPageFrame, PageHead } from '@basic/components';
import { LinkMemory } from '@basic/contexts/accounts/forms';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { UnsubscribeVisit } from './unsubscribe-visit';

type Outcome = 'idle' | 'sending' | 'done' | 'invalid' | 'failed';

/**
 * The page behind the link of a newsletter mail (R-30-13, R-30-15): `/:lang/newsletter/confirm/:token` and
 * `/:lang/newsletter/unsubscribe/:token`. Opening it changes nothing, so link scanners and prefetchers are harmless:
 * only the button posts the token. The route data `kind` names the page. A dead confirmation link (unknown, expired,
 * used) shows one notice; the unsubscribe answer is the same for every token, so the page says "done" whatever the
 * token was. Without a token, completion requires a successful send in this visit. The server answers these pages
 * `no-store`, `noindex` and `no-referrer` (the token is in the address).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, PageHead, RouterLink, TranslocoPipe],
  selector: 'bx-newsletter-token-page',
  styleUrl: './newsletter-token-page.scss',
  templateUrl: './newsletter-token-page.html',
})
export class NewsletterTokenPage {
  protected readonly locale = injectLocale();
  protected readonly head = injectPageFrame().head ?? {};
  protected readonly outcome = signal<Outcome>('idle');
  protected readonly busy = computed(() => this.outcome() === 'sending');

  private readonly api = inject(NewsletterApi);
  private readonly route = inject(ActivatedRoute).snapshot;
  protected readonly kind: 'confirm' | 'unsubscribe' =
    this.route.data['kind'] === 'unsubscribe' ? 'unsubscribe' : 'confirm';
  private readonly memory = inject(LinkMemory);
  private readonly visit = inject(UnsubscribeVisit);
  private readonly destroyRef = inject(DestroyRef);
  private readonly token = this.memory.read(
    'newsletter/' + this.kind,
    this.route.paramMap.get('token') ?? '',
    ['newsletter/' + this.kind],
  );

  constructor() {
    if (this.token === '')
      this.outcome.set(this.kind === 'unsubscribe' && this.visit.completed ? 'done' : 'invalid');
  }

  protected async act(): Promise<void> {
    if (this.busy() || this.token === '') {
      return;
    }

    this.outcome.set('sending');

    try {
      await firstValueFrom(
        this.kind === 'confirm' ? this.api.confirm(this.token) : this.api.unsubscribe(this.token),
      );
      if (this.destroyRef.destroyed) return;
      this.outcome.set('done');
      if (this.kind === 'unsubscribe') this.visit.completed = true;
      this.memory.clear('newsletter/' + this.kind, this.token);
    } catch (error: unknown) {
      if (this.destroyRef.destroyed) return;
      this.outcome.set(toApiError(error).status === 410 ? 'invalid' : 'failed');
    }
  }
}
