import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { FAKE_API_MARKER, FAKE_API_OPTIONS, fakeResponse } from '../../../../api/fake/fake-api';
import { type FormToken } from '../../../../api/form-token';
import {
  CommentsApi,
  type CommentPage,
  type CommentReceipt,
  type GuestCommentRequest,
} from '../comments';

/** Synthetic public data only; submissions never join the public list. */
@Injectable()
export class FakeCommentsApi extends CommentsApi {
  public readonly marker = FAKE_API_MARKER;
  public page: CommentPage = { state: 'open', count: 0, page: 1, pages: 1, items: [] };
  private readonly options = inject(FAKE_API_OPTIONS);

  public override list(_post: string, _locale: Locale, _page = 1): Observable<CommentPage> {
    return fakeResponse(this.page, this.options);
  }

  public override token(previous?: FormToken): Observable<FormToken> {
    const now = Math.floor(Date.now() / 1000);
    return fakeResponse(
      { ts0: previous?.ts0 ?? now, ts: now, nonce: 'synthetic', sig: 'synthetic' },
      this.options,
    );
  }

  public override send(_request: GuestCommentRequest): Observable<CommentReceipt> {
    return fakeResponse({ status: 'accepted' }, this.options);
  }
}
