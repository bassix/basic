import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient, type ApiParams } from '../../../api/api-client';

export type CommentStatus = 'pending' | 'approved' | 'spam' | 'trash';
export type CommentAction =
  | 'approve'
  | 'unapprove'
  | 'spam'
  | 'not_spam'
  | 'trash'
  | 'restore'
  | 'delete';
export type CommentView = CommentStatus | 'all';

/** Private data is confined to the authenticated admin client and never transferred from SSR. */
export interface AdminComment {
  readonly id: string;
  readonly status: CommentStatus;
  readonly name: string;
  readonly email: string | null;
  readonly kind: 'guest' | 'customer' | 'team';
  readonly accountId: string | null;
  readonly message: string;
  readonly parentName: string | null;
  readonly post: string;
  readonly postTitle: string;
  readonly address: string | null;
  readonly postGone: boolean;
  readonly locale: Locale;
  readonly createdAt: string;
  readonly statusAt: string;
  readonly statusBy: string | null;
}

export interface AdminCommentPage {
  readonly items: readonly AdminComment[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly counts: Readonly<Record<CommentView, number>>;
}

export interface AdminCommentDetail {
  readonly comment: AdminComment;
  readonly thread: readonly AdminComment[];
}

export interface CommentActionResult {
  readonly id: string;
  readonly changed: boolean;
  readonly reason: 'state_conflict' | 'post_gone' | 'forbidden' | 'unknown' | null;
}

export interface CommentReplyRequest {
  readonly message: string;
  readonly as: string;
  readonly status: CommentStatus;
  readonly approve: boolean;
}

@Injectable({ providedIn: 'root' })
export class AdminCommentsApi {
  private readonly api = inject(ApiClient);

  public list(query: ApiParams = {}): Observable<AdminCommentPage> {
    return this.api.get<AdminCommentPage>('/api/admin/comments', query, { cache: false });
  }

  public detail(id: string): Observable<AdminCommentDetail> {
    return this.api.get<AdminCommentDetail>(`/api/admin/comments/${id}`, {}, { cache: false });
  }

  public bulk(
    action: CommentAction,
    items: readonly Pick<AdminComment, 'id' | 'status'>[],
  ): Observable<{ readonly items: readonly CommentActionResult[] }> {
    return this.api.post('/api/admin/comments/bulk', { action, items }, { handleForbidden: true });
  }

  public reply(id: string, request: CommentReplyRequest): Observable<{ readonly id: string }> {
    return this.api.post(`/api/admin/comments/${id}/replies`, request, { handleForbidden: true });
  }
}
