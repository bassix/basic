import { afterNextRender, computed, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { toApiError } from '@basic/api';
import {
  CustomerSessionApi,
  type CustomerSessionSignedIn,
  type CustomerSignInRequest,
} from '@basic/contexts/customers/api';
import { firstValueFrom } from 'rxjs';

type CustomerSessionEvent = 'signed-out' | 'identity-replaced';
/** The channel of the customer area alone (plan 31, R-31-27); the staff area keeps `bx-session`. */
export const CUSTOMER_SESSION_CHANNEL = 'bx-customer-session';

/**
 * Who is signed in to the customer area, for the website (plan 31, R-31-26 and R-31-27). It reads only
 * `/api/customer/session` and tells the other tabs on its own channel, so a staff sign-in or sign-out never drops the
 * customer and the reverse. Nothing personal crosses the tab boundary: a tab that hears of a change asks the server.
 * The browser asks after the first render, never the server; a failing answer counts as signed out.
 */
@Injectable({ providedIn: 'root' })
export class CustomerSession {
  private readonly api = inject(CustomerSessionApi);
  private readonly person = signal<CustomerSessionSignedIn | null>(null);
  private readonly known = signal(false);
  private channel: BroadcastChannel | null = null;
  /** A reply that started before a sign-in, a sign-out or a message of another tab is dropped. */
  private epoch = 0;

  public readonly ready = this.known.asReadonly();
  public readonly signedIn = computed(() => this.person() !== null);
  /** The display name only; an unnamed customer has none. */
  public readonly name = computed(() => {
    const name = this.person()?.displayName?.trim() ?? '';
    return name === '' ? null : name;
  });

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof BroadcastChannel === 'undefined') return;
      this.channel = new BroadcastChannel(CUSTOMER_SESSION_CHANNEL);
      this.channel.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data === 'signed-out') this.forget();
        else if (event.data === 'identity-replaced') void this.load();
      };
    });
    destroy.onDestroy(() => this.channel?.close());
  }

  /** Asks the server who is signed in. Call it in the browser only. */
  public async load(): Promise<void> {
    const epoch = ++this.epoch;
    this.person.set(null);
    this.known.set(false);
    const answer = await firstValueFrom(this.api.get()).catch(() => null);
    if (epoch !== this.epoch) return;
    this.person.set(answer?.authenticated === true ? answer : null);
    this.known.set(true);
  }

  /** Signs in; a refusal rejects with the `ApiError` and changes nothing. */
  public async signIn(request: CustomerSignInRequest): Promise<void> {
    const answer = await firstValueFrom(this.api.signIn(request));
    this.epoch += 1;
    this.person.set(answer.authenticated ? answer : null);
    this.known.set(true);
    this.publish('identity-replaced');
  }

  /**
   * Ends the session and forgets the customer. A 401 means the server has no session any more; every other failure
   * rejects and keeps the customer, because the session may still be valid.
   */
  public async signOut(): Promise<void> {
    try {
      await firstValueFrom(this.api.signOut(), { defaultValue: undefined });
    } catch (error: unknown) {
      if (toApiError(error).status !== 401) throw error;
    }
    this.forget();
    this.publish('signed-out');
  }

  private forget(): void {
    this.epoch += 1;
    this.person.set(null);
    this.known.set(true);
  }

  private publish(event: CustomerSessionEvent): void {
    this.channel?.postMessage(event);
  }
}
