import { HttpEventType } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { ApiClient, type FormToken } from '@basic/api';
import { type Locale } from '@basic/i18n';
import { type Observable, filter, map } from 'rxjs';

/** The body of `POST /api/contact` (R-31-02). */
export interface ContactRequest extends FormToken {
  readonly challenge?: string;
  readonly name: string;
  readonly email: string;
  readonly subject?: string;
  readonly message: string;
  /** Legacy transport field, required only by the public contact policy. Never persisted. */
  readonly consent?: boolean;
  readonly locale: Locale;
  /** The honeypot: sent as the field was left, empty by a visitor. */
  readonly hp: string;
  /** Values of the fields a build-out added (`CONTACT_FORM_FIELDS`). */
  readonly extra?: Readonly<Record<string, string>>;
  /** The upload tokens of the files attached through `ContactApi.upload` (while the build-out accepts them). */
  readonly attachments?: readonly string[];
}

/** The answer to an upload: the single-use token `POST /api/contact` names, and the sanitized name to show. */
export interface ContactAttachmentReceipt {
  readonly token: string;
  readonly name: string;
  readonly bytes: number;
}

/** What an upload reports: the share sent so far (0 to 1), then the receipt. */
export type ContactAttachmentEvent =
  | { readonly kind: 'progress'; readonly share: number }
  | { readonly kind: 'done'; readonly receipt: ContactAttachmentReceipt };

export interface ContactReceipt {
  readonly status: 'accepted';
}

/**
 * The field rules of the contact form, the same as the API's (`docs/api/openapi.json`, pinned by `contact.spec.ts`):
 * the form validates with them before it sends, the error texts name them.
 */
export const CONTACT_LIMITS = {
  name: { min: 2, max: 100 },
  subject: { max: 150 },
  message: { min: 10, max: 5000 },
} as const;

/**
 * The stateless CSRF field of the server-rendered form (`docs/security.md`): the no-JS adapter `POST /contact` checks
 * it with Symfony's `SameOriginCsrfTokenManager`, whose token for a stateless id is the cookie name.
 */
export const CONTACT_CSRF_FIELD = { name: '_token', value: 'csrf-token' } as const;

/** The contact form's two requests (R-31-10). */
@Injectable({ providedIn: 'root' })
export class ContactApi {
  private readonly api = inject(ApiClient);

  /**
   * A form token: a first one, or with `previous` a refresh that keeps `ts0`. Never through the transfer cache (the
   * answer is `no-store`, which it refuses anyway); the form hands the token of the render over itself.
   */
  public token(previous?: FormToken): Observable<FormToken> {
    return this.api.get<FormToken>(
      '/api/forms/token',
      { form: 'contact', ...previous },
      { cache: false },
    );
  }

  public send(request: ContactRequest): Observable<ContactReceipt> {
    return this.api.post<ContactReceipt>('/api/contact', request);
  }

  /**
   * One attachment (`POST /api/contact/attachments`, multipart): the file, the form token and the empty honeypot. The
   * server stores nothing the content check refuses, and the token it answers works once, for this form session.
   */
  public upload(file: File, token: FormToken): Observable<ContactAttachmentEvent> {
    return this.api
      .upload<ContactAttachmentReceipt>('/api/contact/attachments', file, {
        hp: '',
        ts0: String(token.ts0),
        ts: String(token.ts),
        nonce: token.nonce,
        sig: token.sig,
      })
      .pipe(
        filter(
          event =>
            event.type === HttpEventType.UploadProgress || event.type === HttpEventType.Response,
        ),
        map((event): ContactAttachmentEvent => {
          if (event.type === HttpEventType.Response) {
            if (event.body === null) {
              throw new Error('The upload answer is empty.');
            }

            return { kind: 'done', receipt: event.body };
          }

          return {
            kind: 'progress',
            share: event.total ? Math.min(1, event.loaded / event.total) : 0,
          };
        }),
      );
  }
}
