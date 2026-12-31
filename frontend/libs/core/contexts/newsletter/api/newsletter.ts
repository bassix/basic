import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/** The body of `POST /api/newsletter/subscribe` (R-30-11). */
export interface NewsletterSubscription extends FormToken {
  readonly email: string;
  /** Optional plain-text name; null or blank means no name. */
  readonly name?: string | null;
  /** Always `true`: the visitor ticked the consent box. */
  readonly consent: boolean;
  /** The consent text exactly as shown next to the box; the server stores a hash of it as the text version. */
  readonly consentText: string;
  readonly locale: Locale;
  /** The honeypot: sent as the field was left, empty by a visitor. */
  readonly hp: string;
  /** The ids of the public lists the visitor ticked; left out when none. */
  readonly lists?: readonly string[];
}

/** A public list the sign-up form offers (R-30-21). */
export interface PublicNewsletterList {
  readonly id: string;
  readonly key: string;
  readonly names: Readonly<Record<string, string>>;
}

/** What the preference centre shows its owner (R-30-16): the masked address, the language and the lists on offer. */
export interface NewsletterPreferences {
  readonly address: string;
  readonly name: string | null;
  readonly status: string;
  readonly locale: string;
  readonly locales: readonly string[];
  /** The person's own one-click unsubscribe token (the preference token already proves who they are). */
  readonly unsubscribeToken: string;
  readonly lists: readonly (PublicNewsletterList & { readonly subscribed: boolean })[];
}

/** The field rules of the sign-up, the same as the API's (`docs/api/openapi.json`). */
export const NEWSLETTER_LIMITS = {
  email: { max: 254 },
  name: { max: 120 },
  consentText: { max: 4000 },
} as const;

/** The requests of the newsletter sign-up, confirmation and unsubscribe pages (R-30-11 to R-30-15). */
@Injectable({ providedIn: 'root' })
export class NewsletterApi {
  private readonly api = inject(ApiClient);

  /** A form token of the purpose `newsletter`; never cached (the answer is `no-store`). */
  public token(previous?: FormToken): Observable<FormToken> {
    return this.api.get<FormToken>(
      '/api/forms/token',
      { form: 'newsletter', ...previous },
      { cache: false },
    );
  }

  /** The public lists the sign-up form offers; empty when there are none. */
  public publicLists(): Observable<{
    readonly available: boolean;
    readonly lists: readonly PublicNewsletterList[];
  }> {
    return this.api.get('/api/newsletter/lists');
  }

  /** The preference centre of the owner of the token; 404: opens nothing, 410: expired. */
  public preferences(token: string): Observable<NewsletterPreferences> {
    return this.api.post<NewsletterPreferences>('/api/newsletter/preferences/read', { token });
  }

  /** Changes language, lists and optional name; omitting name preserves it, null or blank clears it. */
  public savePreferences(
    token: string,
    locale: string,
    lists: readonly string[],
    name?: string | null,
  ): Observable<void> {
    return this.api.post<void>('/api/newsletter/preferences', {
      token,
      locale,
      lists,
      ...(name === undefined ? {} : { name }),
    });
  }

  /** The 202 is the same for every address: it says nothing about whether the address is already subscribed. */
  public subscribe(request: NewsletterSubscription): Observable<unknown> {
    return this.api.post<unknown>('/api/newsletter/subscribe', request);
  }

  /** Confirms with the token of the mail; only this POST confirms, opening the page never does. 410: dead link. */
  public confirm(token: string): Observable<void> {
    return this.api.post<void>('/api/newsletter/confirm', { token });
  }

  /** The button of the unsubscribe page; the same 204 for a valid and an unknown token. */
  public unsubscribe(token: string): Observable<void> {
    return this.api.post<void>('/api/newsletter/unsubscribe', { token });
  }
}
