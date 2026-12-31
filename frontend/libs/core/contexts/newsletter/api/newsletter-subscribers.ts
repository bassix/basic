import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, type Observable, throwError } from 'rxjs';

import { ApiClient, type ApiMutationOptions, toApiError } from '../../../api/api-client';

export const SUBSCRIBER_STATUSES = [
  'pending',
  'confirmed',
  'unsubscribed',
  'bounced',
  'blocked',
  'trash',
] as const;
export type SubscriberStatus = (typeof SUBSCRIBER_STATUSES)[number];

export interface SubscriberRow {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly status: SubscriberStatus;
  readonly locale: string;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly unsubscribedAt: string | null;
}

export interface SubscriberPage {
  readonly items: readonly SubscriberRow[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  /** The subscribers per status that match the other filters. */
  readonly counts: Readonly<Record<SubscriberStatus, number>>;
  /** All subscribers per status, for the key figures. */
  readonly totals: Readonly<Record<SubscriberStatus, number>>;
}

export interface SubscriberQuery {
  readonly customer?: string;
  readonly member?: string;
  readonly page?: number;
  readonly limit?: number;
  readonly status?: string;
  readonly locale?: string;
  readonly source?: string;
  readonly from?: string;
  readonly to?: string;
  readonly search?: string;
  readonly list?: string;
}

export const SUBSCRIBER_BULK_CAP = 500;

export interface SubscriberBulkRequest {
  readonly action: 'add' | 'remove';
  readonly list: string;
  readonly consentConfirmed: boolean;
  readonly ids?: readonly string[];
  readonly allMatching?: true;
  readonly filter?: Readonly<Record<string, string | number>>;
}

export interface SubscriberBulkRow {
  readonly id: string | null;
  readonly outcome: 'changed' | 'skipped' | 'unchanged' | 'failed';
  readonly reason:
    | 'changed'
    | 'unchanged'
    | 'ineligible'
    | 'unavailable'
    | 'failed'
    | 'unattempted';
}

export interface SubscriberBulkResult {
  readonly changed: number;
  readonly skipped: number;
  readonly unchanged: number;
  readonly failed: number;
  readonly rows: readonly SubscriberBulkRow[];
}

export interface ConsentEntry {
  readonly purpose: string;
  readonly event: string;
  readonly textVersion: string;
  readonly locale: string;
  readonly source: string;
  readonly evidence: string | null;
  readonly occurredAt: string;
}

export interface SubscriberDetail {
  readonly subscriber: Omit<SubscriberRow, never> & {
    readonly textVersion: string;
    readonly restorationStatus?: Exclude<SubscriberStatus, 'trash'> | null;
  };
  readonly consents: readonly ConsentEntry[];
  readonly mails: readonly {
    readonly kind: string;
    readonly delivery: string | null;
  }[];
  /** The lists the person is on (R-30-21). */
  readonly lists: readonly {
    readonly id: string;
    readonly key: string | null;
  }[];
}

/** A person added by hand: `pending`, the double opt-in mail waits when the newsletter quota has no room. */
export interface AddedSubscriber {
  readonly id: string;
  readonly status: SubscriberStatus;
  readonly mailed: boolean;
}

export interface ImportRequest {
  readonly csv: string;
  readonly mode: 'pending' | 'confirmed';
  readonly attestation?: string;
}

export interface ImportReport {
  readonly mode: string;
  readonly rows: number;
  readonly created: number;
  readonly mailed: number;
  readonly waiting: number;
  /** Hours until the waiting rows are all mailed at the hourly quota. */
  readonly waitingHours: number;
  readonly skipped: number;
  readonly reasons: Readonly<Record<string, number>>;
  readonly skippedRows: readonly {
    readonly line: number;
    readonly reason: string;
  }[];
}

const BASE = '/api/admin/newsletter';

/** The newsletter subscribers of the admin (R-30-20 to R-30-24); every call needs an administrator action. */
export abstract class NewsletterSubscribersApi {
  public abstract list(query: SubscriberQuery): Observable<SubscriberPage>;
  public abstract get(id: string): Observable<SubscriberDetail>;
  public abstract accessExport(id: string): Observable<Blob>;
  public abstract exportCsv(query: SubscriberQuery): Observable<Blob>;
  public abstract importCsv(request: ImportRequest): Observable<ImportReport>;
  public abstract erase(id: string, options?: ApiMutationOptions): Observable<void>;
  public abstract trash(id: string, options?: ApiMutationOptions): Observable<void>;
  public abstract restore(id: string, options?: ApiMutationOptions): Observable<void>;
  public abstract add(
    email: string,
    locale: string,
    lists: readonly string[],
  ): Observable<AddedSubscriber>;
  public abstract setLists(id: string, lists: readonly string[]): Observable<SubscriberDetail>;
  public abstract block(id: string, reason: string): Observable<SubscriberDetail>;
  public abstract bulkLists(request: SubscriberBulkRequest): Observable<SubscriberBulkResult>;
}

/** Only selection filters, independent of display pagination and view state. */
export function subscriberFilterParams(query: SubscriberQuery): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  for (const key of [
    'status',
    'locale',
    'source',
    'from',
    'to',
    'search',
    'list',
    'customer',
    'member',
  ] as const) {
    const value = query[key]?.trim();
    if (value) params[key] = value;
  }
  return params;
}

/** Invalid limits use the default; positive integers are capped at the server ceiling. */
export function subscriberLimit(limit = 25): number {
  return Number.isInteger(limit) && limit > 0 ? Math.min(100, limit) : 25;
}

/** Display requests always send their effective page size. */
export function subscriberParams(query: SubscriberQuery): Record<string, string | number> {
  const params = {
    ...subscriberFilterParams(query),
    limit: subscriberLimit(query.limit),
  };
  return query.page && query.page > 1 ? { ...params, page: query.page } : params;
}

@Injectable()
export class HttpNewsletterSubscribersApi extends NewsletterSubscribersApi {
  private readonly api = inject(ApiClient);
  private readonly http = inject(HttpClient);

  public list(query: SubscriberQuery): Observable<SubscriberPage> {
    return this.api.get<SubscriberPage>(`${BASE}/subscribers`, subscriberParams(query), {
      cache: false,
    });
  }

  public get(id: string): Observable<SubscriberDetail> {
    return this.api.get<SubscriberDetail>(this.path(id), {}, { cache: false });
  }

  public accessExport(id: string): Observable<Blob> {
    return this.blob(`${this.path(id)}/export`, {});
  }

  public exportCsv(query: SubscriberQuery): Observable<Blob> {
    return this.blob(`${BASE}/export.csv`, subscriberFilterParams(query));
  }

  public importCsv(request: ImportRequest): Observable<ImportReport> {
    return this.api.post<ImportReport>(`${BASE}/imports`, request);
  }

  public erase(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.delete(this.path(id), {}, options);
  }

  public trash(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.post<void>(`${this.path(id)}/trash`, {}, options);
  }

  public restore(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.post<void>(`${this.path(id)}/restore`, {}, options);
  }

  public add(email: string, locale: string, lists: readonly string[]): Observable<AddedSubscriber> {
    return this.api.post<AddedSubscriber>(`${BASE}/subscribers`, {
      email,
      locale,
      lists,
    });
  }

  public setLists(id: string, lists: readonly string[]): Observable<SubscriberDetail> {
    return this.api.put<SubscriberDetail>(`${this.path(id)}/lists`, { lists });
  }

  public block(id: string, reason: string): Observable<SubscriberDetail> {
    return this.api.post<SubscriberDetail>(`${this.path(id)}/block`, {
      reason,
    });
  }

  public bulkLists(request: SubscriberBulkRequest): Observable<SubscriberBulkResult> {
    return this.api.post<SubscriberBulkResult>(`${BASE}/subscribers/bulk-lists`, request);
  }

  private blob(path: string, params: Record<string, string | number>): Observable<Blob> {
    return this.http
      .get(path, { params, responseType: 'blob', transferCache: false })
      .pipe(catchError((error: unknown) => throwError(() => toApiError(error))));
  }

  private path(id: string): string {
    return `${BASE}/subscribers/${encodeURIComponent(id)}`;
  }
}
