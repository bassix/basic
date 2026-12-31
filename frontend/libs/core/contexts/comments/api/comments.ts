import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type FormToken } from '../../../api/form-token';

/** Only approved, public fields cross this boundary. */
export interface PublicComment {
  readonly id: string;
  readonly name: string;
  readonly kind: 'guest' | 'customer' | 'team';
  readonly createdAt: string;
  readonly edited: boolean;
  readonly message: string;
  readonly replies: readonly PublicComment[];
}

export interface CommentPage {
  readonly state: 'open' | 'customers' | 'closed';
  readonly count: number;
  readonly page: number;
  readonly pages: number;
  readonly items: readonly PublicComment[];
}

export interface GuestCommentRequest extends FormToken {
  readonly challenge?: string;
  readonly post: string;
  readonly locale: Locale;
  readonly parent?: string;
  readonly name: string;
  readonly email: string;
  readonly message: string;
  readonly hp: string;
}

export interface CommentReceipt {
  readonly status: 'accepted';
}

export const COMMENT_LIMITS = {
  name: { min: 1, max: 60 },
  email: { max: 254 },
  message: { min: 2, max: 2000 },
} as const;

@Injectable({ providedIn: 'root' })
export class CommentsApi {
  private readonly api = inject(ApiClient);

  public list(post: string, locale: Locale, page = 1): Observable<CommentPage> {
    return this.api.get<CommentPage>('/api/comments', { post, locale, comments: page });
  }

  public token(previous?: FormToken): Observable<FormToken> {
    return this.api.get<FormToken>(
      '/api/forms/token',
      { form: 'comment', ...previous },
      { cache: false },
    );
  }

  public send(request: GuestCommentRequest): Observable<CommentReceipt> {
    return this.api.post<CommentReceipt>('/api/comments/submissions', request);
  }

  public sendCustomer(request: Omit<GuestCommentRequest, 'email'>): Observable<CommentReceipt> {
    return this.api.post<CommentReceipt>('/api/account/comments', request);
  }
}
