import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient, type ApiMutationOptions } from '../../../api/api-client';

/** One list (R-30-21): a key, a name per language, public (offered on the sign-up form) or private. */
export interface NewsletterListRow {
  readonly id: string;
  readonly key: string;
  readonly names: Readonly<Record<string, string>>;
  readonly public: boolean;
  /** Everyone on the list, whatever their status. */
  readonly members: number;
  /** The members a campaign can reach: only `confirmed` people. */
  readonly confirmed: number;
}

/** The five filters a segment can hold; nothing behavioural exists. */
export interface SegmentCriteria {
  readonly list?: string;
  readonly locale?: string;
  readonly source?: string;
  readonly from?: string;
  readonly to?: string;
}

export interface NewsletterSegmentRow {
  readonly id: string;
  readonly name: string;
  readonly criteria: SegmentCriteria;
  /** How many confirmed subscribers the saved filter reaches now. */
  readonly confirmed: number;
}

export interface ListsOverview {
  readonly lists: readonly NewsletterListRow[];
  readonly segments: readonly NewsletterSegmentRow[];
}

export interface ListDraft {
  readonly key: string;
  readonly names: Readonly<Record<string, string>>;
  readonly public: boolean;
}

export interface SegmentDraft {
  readonly name: string;
  readonly criteria: SegmentCriteria;
}

const BASE = '/api/admin/newsletter';

/** The Lists tab of the admin (R-30-20, R-30-21); changing needs `newsletter.subscribers.write`. */
export abstract class NewsletterListsApi {
  public abstract overview(): Observable<ListsOverview>;
  public abstract saveList(id: string | null, draft: ListDraft): Observable<NewsletterListRow>;
  public abstract deleteList(id: string, options?: ApiMutationOptions): Observable<void>;
  public abstract saveSegment(
    id: string | null,
    draft: SegmentDraft,
  ): Observable<NewsletterSegmentRow>;
  public abstract deleteSegment(id: string, options?: ApiMutationOptions): Observable<void>;
}

@Injectable()
export class HttpNewsletterListsApi extends NewsletterListsApi {
  private readonly api = inject(ApiClient);

  public overview(): Observable<ListsOverview> {
    return this.api.get<ListsOverview>(`${BASE}/lists`, {}, { cache: false });
  }

  public saveList(id: string | null, draft: ListDraft): Observable<NewsletterListRow> {
    return id
      ? this.api.put<NewsletterListRow>(`${BASE}/lists/${encodeURIComponent(id)}`, draft)
      : this.api.post<NewsletterListRow>(`${BASE}/lists`, draft);
  }

  public deleteList(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.delete(`${BASE}/lists/${encodeURIComponent(id)}`, {}, options);
  }

  public saveSegment(id: string | null, draft: SegmentDraft): Observable<NewsletterSegmentRow> {
    return id
      ? this.api.put<NewsletterSegmentRow>(`${BASE}/segments/${encodeURIComponent(id)}`, draft)
      : this.api.post<NewsletterSegmentRow>(`${BASE}/segments`, draft);
  }

  public deleteSegment(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.delete(`${BASE}/segments/${encodeURIComponent(id)}`, {}, options);
  }
}
