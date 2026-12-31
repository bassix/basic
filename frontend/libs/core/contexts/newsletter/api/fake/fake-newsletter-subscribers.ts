import { Injectable } from '@angular/core';
import { type Observable, of, throwError } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  type AddedSubscriber,
  type ImportReport,
  type ImportRequest,
  NewsletterSubscribersApi,
  SUBSCRIBER_STATUSES,
  subscriberLimit,
  SUBSCRIBER_BULK_CAP,
  type SubscriberBulkRequest,
  type SubscriberBulkResult,
  type SubscriberDetail,
  type SubscriberPage,
  type SubscriberQuery,
  type SubscriberRow,
  type SubscriberStatus,
} from '../newsletter-subscribers';

const LIST_IDS = [
  '018f0000-0000-7000-8000-0000000000a1',
  '018f0000-0000-7000-8000-0000000000a2',
  '018f0000-0000-7000-8000-0000000000a3',
] as const;
const LIST_KEYS = ['news', 'offers', 'events'] as const;

/** Demo lists of a subscriber: a few each, so the detail page and the list filter have something to show. */
function seedLists(index: number): { id: string; key: string | null }[] {
  return LIST_IDS.filter((_, position) => (index + position) % 3 !== 1).map(id => ({
    id,
    key: LIST_KEYS[LIST_IDS.indexOf(id)] ?? null,
  }));
}

const LOCALES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl'] as const;
const DISPLAY_NAMES: readonly (string | null)[] = ['Alex Example', null, 'Zoë Sample'];
const NAMES = [
  'ada.lovelace',
  'jürgen.müller',
  'björn.schäfer-großmann',
  'zoë.łukasiewicz',
  'søren.østergaard',
  'maría.josé.fernández-gonzález',
  'françois.lefebvre',
  'anna.kowalska',
  'giulia.rossi',
  'jan.de.vries',
];
const LONG = 'dr.hans-joachim.freiherr-von-und-zu-hohenlohe-schillingsfürst.aeusserst-langer-name';
const STATES: readonly SubscriberRow['status'][] = [
  'confirmed',
  'confirmed',
  'pending',
  'confirmed',
  'unsubscribed',
  'confirmed',
  'bounced',
  'pending',
  'confirmed',
  'blocked',
];

/** 34 demo rows: every status, long addresses, umlauts, several languages. Row 3 is a long blocked address. */
function seedRows(): SubscriberRow[] {
  return Array.from({ length: 34 }, (_, index) => {
    const status = index === 2 ? 'blocked' : (STATES[index % STATES.length] ?? 'confirmed');
    const local =
      index === 2 ? LONG : `${NAMES[index % NAMES.length]}${index > 9 ? `.${index}` : ''}`;
    const day = String(1 + (index % 28)).padStart(2, '0');
    const created = `2026-10-${day}T10:00:00+00:00`;
    return {
      id: `018f0000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`,
      email: `${local}@${index % 4 === 3 ? 'sehr-langer-firmenname-fuer-die-bruecke.example.invalid' : 'example.invalid'}`,
      name: DISPLAY_NAMES[index] ?? null,
      status,
      locale: LOCALES[index % LOCALES.length] ?? 'en',
      createdAt: created,
      confirmedAt: status === 'pending' ? null : `2026-10-${day}T10:05:00+00:00`,
      unsubscribedAt:
        status === 'unsubscribed' ? `2026-11-0${(index % 8) + 1}T09:00:00+00:00` : null,
    };
  });
}

@Injectable()
export class FakeNewsletterSubscribersApi extends NewsletterSubscribersApi {
  private rows: SubscriberRow[] = seedRows();
  private readonly prior = new Map<string, Exclude<SubscriberStatus, 'trash'>>();

  private readonly memberships = new Map<string, { id: string; key: string | null }[]>(
    seedRows().map((row, index) => [row.id, seedLists(index)]),
  );

  public list(query: SubscriberQuery): Observable<SubscriberPage> {
    const matching = this.rows.filter(
      row =>
        (!query.locale || row.locale === query.locale) &&
        (!query.search || row.email.includes(query.search.toLowerCase())) &&
        (!query.list ||
          (this.memberships.get(row.id) ?? []).some(list => list.id === query.list)) &&
        (!query.from || row.createdAt.slice(0, 10) >= query.from) &&
        (!query.to || row.createdAt.slice(0, 10) <= query.to),
    );
    const items = matching.filter(row =>
      query.status ? row.status === query.status : row.status !== 'trash',
    );
    const count = (rows: readonly SubscriberRow[]): SubscriberPage['counts'] =>
      Object.fromEntries(
        SUBSCRIBER_STATUSES.map(status => [status, rows.filter(r => r.status === status).length]),
      ) as SubscriberPage['counts'];
    const limit = subscriberLimit(query.limit);
    const pages = Math.max(1, Math.ceil(items.length / limit));
    const page = Math.min(Math.max(query.page ?? 1, 1), pages);
    return of({
      items: items.slice((page - 1) * limit, page * limit),
      total: items.length,
      page,
      pages,
      counts: count(matching),
      totals: count(this.rows),
    });
  }

  public get(id: string): Observable<SubscriberDetail> {
    const row = this.rows.find(item => item.id === id);
    if (!row) return throwError(() => new ApiError(404));
    return of({
      subscriber: { ...row, textVersion: 'v1', restorationStatus: this.prior.get(id) },
      consents: [
        {
          purpose: 'newsletter',
          event: 'requested',
          textVersion: 'v1',
          locale: row.locale,
          source: 'form',
          evidence: null,
          occurredAt: row.createdAt,
        },
      ],
      mails: [{ kind: 'newsletter_confirm', delivery: 'accepted' }],
      lists: this.memberships.get(id) ?? [],
    });
  }

  public bulkLists(request: SubscriberBulkRequest): Observable<SubscriberBulkResult> {
    if (request.action === 'add' && !request.consentConfirmed) {
      return throwError(() => new ApiError(422));
    }
    if (!LIST_IDS.some(id => id === request.list)) return throwError(() => new ApiError(422));
    const ids = request.allMatching
      ? this.rows
          .filter(row => {
            const filter = request.filter ?? {};
            return (
              (!filter['status'] || row.status === filter['status']) &&
              (!filter['locale'] || row.locale === filter['locale']) &&
              (!filter['search'] || row.email.includes(String(filter['search']).toLowerCase())) &&
              (!filter['list'] ||
                this.memberships.get(row.id)?.some(list => list.id === filter['list'])) &&
              (!filter['from'] || row.createdAt.slice(0, 10) >= String(filter['from'])) &&
              (!filter['to'] || row.createdAt.slice(0, 10) <= String(filter['to']))
            );
          })
          .map(row => row.id)
      : [...new Set(request.ids ?? [])];
    if (ids.length > SUBSCRIBER_BULK_CAP) {
      return throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'ids', code: 'too_many_rows' }],
          }),
      );
    }
    const result = {
      changed: 0,
      skipped: 0,
      unchanged: 0,
      failed: 0,
      rows: [] as SubscriberBulkResult['rows'][number][],
    };
    for (const id of ids) {
      const row = this.rows.find(item => item.id === id);
      if (row?.status !== 'confirmed') {
        result.skipped++;
        result.rows.push({
          id: row?.id ?? null,
          outcome: 'skipped',
          reason: row ? 'ineligible' : 'unavailable',
        });
        continue;
      }
      const before = this.memberships.get(id) ?? [];
      const member = before.some(list => list.id === request.list);
      if ((request.action === 'add') === member) {
        result.unchanged++;
        result.rows.push({ id, outcome: 'unchanged', reason: 'unchanged' });
        continue;
      }
      this.memberships.set(
        id,
        request.action === 'add'
          ? [
              ...before,
              {
                id: request.list,
                key: LIST_KEYS[LIST_IDS.findIndex(id => id === request.list)] ?? request.list,
              },
            ]
          : before.filter(list => list.id !== request.list),
      );
      result.changed++;
      result.rows.push({ id, outcome: 'changed', reason: 'changed' });
    }
    return of(result);
  }

  public add(email: string, locale: string, lists: readonly string[]): Observable<AddedSubscriber> {
    if (this.rows.some(row => row.email === email.toLowerCase())) {
      return throwError(
        () =>
          new ApiError(409, {
            violations: [{ field: 'email', code: 'known' }],
          }),
      );
    }
    const id = `018f0000-0000-7000-8000-${String(this.rows.length + 1).padStart(12, '0')}`;
    this.rows = [
      ...this.rows,
      {
        id,
        email: email.toLowerCase(),
        name: null,
        status: 'pending',
        locale,
        createdAt: '2026-11-14T10:00:00+00:00',
        confirmedAt: null,
        unsubscribedAt: null,
      },
    ];
    this.memberships.set(
      id,
      lists.map(list => ({ id: list, key: list })),
    );
    return of({ id, status: 'pending', mailed: true });
  }

  public setLists(id: string, lists: readonly string[]): Observable<SubscriberDetail> {
    this.memberships.set(
      id,
      lists.map(list => ({ id: list, key: list })),
    );
    return this.get(id);
  }

  public block(id: string, _reason: string): Observable<SubscriberDetail> {
    this.rows = this.rows.map(row => (row.id === id ? { ...row, status: 'blocked' } : row));
    return this.get(id);
  }

  public accessExport(): Observable<Blob> {
    return of(new Blob(['{}'], { type: 'application/json' }));
  }

  public exportCsv(): Observable<Blob> {
    return of(new Blob(['"email"\r\n'], { type: 'text/csv' }));
  }

  public importCsv(request: ImportRequest): Observable<ImportReport> {
    const rows = Math.max(0, request.csv.split('\n').filter(line => line.trim()).length - 1);
    return of({
      mode: request.mode,
      rows,
      created: rows,
      mailed: rows,
      waiting: 0,
      waitingHours: 0,
      skipped: 0,
      reasons: {},
      skippedRows: [],
    });
  }

  public trash(id: string): Observable<void> {
    const row = this.rows.find(row => row.id === id);
    if (!row) return throwError(() => new ApiError(404));
    if (row.status !== 'trash') {
      this.prior.set(id, row.status);
      this.rows = this.rows.map(item => (item.id === id ? { ...item, status: 'trash' } : item));
    }
    return of(undefined);
  }

  public restore(id: string): Observable<void> {
    const row = this.rows.find(row => row.id === id);
    if (!row) return throwError(() => new ApiError(404));
    const status = this.prior.get(id);
    if (row.status !== 'trash' || !status) return throwError(() => new ApiError(409));
    this.rows = this.rows.map(item => (item.id === id ? { ...item, status } : item));
    this.prior.delete(id);
    return of(undefined);
  }

  public erase(id: string): Observable<void> {
    const row = this.rows.find(row => row.id === id);
    if (!row) return throwError(() => new ApiError(404));
    if (row.status !== 'trash') return throwError(() => new ApiError(409));
    this.rows = this.rows.filter(row => row.id !== id);
    this.prior.delete(id);
    return of(undefined);
  }
}
