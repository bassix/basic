import { Injectable, inject } from '@angular/core';
import {
  CONTACT_CONVERSATION_BATCH_SIZE,
  CONTACT_REQUEST_STATUSES,
  CONTACT_REQUESTS_MAX_LIMIT,
  type ContactActivity,
  type ContactActivityPage,
  type ContactConversationItem,
  type ContactConversationPage,
  type ContactImportStatus,
  type ContactRequestCounts,
  type ContactRequestDetail,
  type ContactRequestPage,
  type ContactRequestQuery,
  type ContactRequestStatus,
  type ContactRequestSummary,
  ContactRequestsApi,
  type ContactRequestWorkStatus,
  type ContactStaff,
  type ContactStatusOptions,
  conversationEntryKey,
} from '@basic/contexts/contact';
import { type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';

const MINUTE = 60_000;

/** name, subject, message, status, minutes ago: sample requests of the website form (R-32-23). */
const SAMPLES: readonly [string, string | null, string, ContactRequestStatus, number][] = [
  ['Mila Novak', 'Quote for a new roof', 'Could you send us a quote for our house?', 'new', 12],
  [
    'Jonas Weber',
    null,
    'Hello, we would like to book a consultation next week if possible.',
    'new',
    95,
  ],
  ['Aïcha Benali', 'Opening hours', 'Are you open on public holidays?', 'new', 300],
  ['Piotr Zieliński', 'Invoice 2026-114', 'The invoice lists one item twice.', 'new', 1_440],
  [
    'Lucía Ortega',
    null,
    'Thank you for the quick help last time, we have one more question.',
    'new',
    2_900,
  ],
  [
    'Sanne de Vries',
    'Partnership',
    'We run a local shop and would like to work with you.',
    'new',
    4_400,
  ],
  ['Tom Becker', 'Appointment', 'Please call me back about the appointment.', 'new', 7_200],
  [
    'Emma Laurent',
    'Brochure',
    'Please send me your brochure.\nOur address:\nRue 1, Lyon',
    'read',
    8_000,
  ],
  ['Noah Fischer', 'Thanks', 'Everything worked out, thank you.', 'done', 9_000],
  [
    'Cheap Pills',
    'Offer <b>now</b>',
    'Buy now <script>alert(1)</script> at the lowest price.',
    'spam',
    600,
  ],
];

/** The fields a website form extension adds; the fake gives the first request a callback number. */
const EXTRA: Readonly<Record<number, Readonly<Record<string, unknown>>>> = {
  0: { phone: '+49 221 4710567', callback: true },
};

/**
 * The fake contact requests: sample data newest first, filtered, paged, counted and changed like the backend
 * (R-32-24). Changes live as long as the app; a reload starts with the samples again.
 */
@Injectable()
export class FakeContactRequestsApi extends ContactRequestsApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly priorStatuses = new Map<string, Exclude<ContactRequestStatus, 'trash'>>();
  private readonly activitiesByRequest = new Map<string, ContactActivity[]>();
  private readonly fakeStaff: readonly ContactStaff[] = [
    { id: '00000000-0000-4000-8000-000000000001', label: 'Alex Morgan' },
    { id: '00000000-0000-4000-8000-000000000002', label: 'Sam Taylor' },
  ];
  private requests: ContactRequestDetail[] = SAMPLES.map(
    ([name, subject, message, status, minutesAgo], index) => ({
      id: `00000000-0000-4000-9000-${String(index + 1).padStart(12, '0')}`,
      name,
      email: `${name.split(' ')[0]?.toLowerCase() ?? 'visitor'}@example.com`,
      subject,
      message,
      status,
      locale: index % 3 === 1 ? 'de' : 'en',
      mailLanguage: index % 3 === 1 ? 'de' : 'en',
      greeting: `${index % 3 === 1 ? 'Guten Tag' : 'Hello'} ${name},\n\n`,
      extra: EXTRA[index] ?? {},
      assignee: null,
      createdAt: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
    }),
  ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  public list(query: ContactRequestQuery = {}): Observable<ContactRequestPage> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), CONTACT_REQUESTS_MAX_LIMIT);
    const page = Math.max(query.page ?? 1, 1);
    const needle = query.search?.trim().toLocaleLowerCase() ?? '';
    const filtered = this.requests.filter(request => {
      if (query.assignment === 'unassigned' && request.assignee !== null) return false;
      if (query.assignment === 'mine' && request.assignee?.id !== this.fakeStaff[0]?.id)
        return false;
      if (
        needle !== '' &&
        ![request.name, request.email, request.subject ?? '', request.message].some(value =>
          value.toLocaleLowerCase().includes(needle),
        )
      )
        return false;
      if (query.from !== undefined && request.createdAt.slice(0, 10) < query.from) return false;
      return query.to === undefined || request.createdAt.slice(0, 10) <= query.to;
    });
    const matching = filtered.filter(request => {
      if (request.status === 'trash') return query.status === 'trash';
      if (query.status === 'activity')
        return request.status === 'new' || (!!request.unreadReply && request.status !== 'spam');
      if (query.status === 'open') return ['new', 'read'].includes(request.status);
      return (
        query.status === undefined || query.status === 'all' || request.status === query.status
      );
    });
    if (query.status === 'activity') {
      matching.sort(
        (a, b) =>
          Number(!!b.unreadReply) - Number(!!a.unreadReply) ||
          (b.replyUpdatedAt ?? '').localeCompare(a.replyUpdatedAt ?? '') ||
          b.createdAt.localeCompare(a.createdAt) ||
          a.id.localeCompare(b.id),
      );
    } else this.sortRequests(matching, query);
    const counts = Object.fromEntries(
      CONTACT_REQUEST_STATUSES.map(status => [
        status,
        filtered.filter(request => request.status === status).length,
      ]),
    ) as ContactRequestCounts;

    return fakeResponse(
      {
        items: matching.slice((page - 1) * limit, page * limit).map(summary),
        total: matching.length,
        page,
        pages: Math.max(1, Math.ceil(matching.length / limit)),
        counts: { ...counts, open: counts.new + counts.read },
      },
      this.options,
    );
  }

  public get(id: string): Observable<ContactRequestDetail> {
    const request = this.find(id);

    return request === undefined ? this.refuse(404) : fakeResponse(request, this.options);
  }

  public setStatus(
    id: string,
    status: ContactRequestWorkStatus,
    options?: ContactStatusOptions,
  ): Observable<ContactRequestDetail> {
    const request = this.find(id);

    if (request === undefined) {
      return this.refuse(404);
    }

    if (
      options?.openedFrom &&
      request.status !== 'trash' &&
      request.status !== 'spam' &&
      request.status !== options.openedFrom
    ) {
      return fakeResponse(request, this.options);
    }

    return request.status === 'trash'
      ? this.refuse(409)
      : request.status === 'spam'
        ? fakeFailure(
            new ApiError(422, {
              code: 'validation',
              violations: [{ field: 'status', code: 'invalid' }],
            }),
            this.options,
          )
        : fakeResponse(
            this.change(
              status !== 'new' && options?.seenAt && options.seenAt === request.replyUpdatedAt
                ? { ...request, unreadReply: false, replyWarning: false }
                : request,
              status,
            ),
            this.options,
          );
  }

  public trash(id: string): Observable<ContactRequestDetail> {
    const request = this.find(id);
    if (!request) return this.refuse(404);
    if (request.status === 'trash') return this.refuse(409);
    this.priorStatuses.set(id, request.status);
    return fakeResponse(this.change(request, 'trash', 'trash'), this.options);
  }

  public restore(id: string): Observable<ContactRequestDetail> {
    const request = this.find(id);
    const prior = this.priorStatuses.get(id);
    if (!request) return this.refuse(404);
    if (request.status !== 'trash' || !prior) return this.refuse(409);
    this.priorStatuses.delete(id);
    return fakeResponse(this.change(request, prior, 'restore'), this.options);
  }

  public remove(id: string): Observable<void> {
    if (this.find(id) === undefined) {
      return this.refuse(404);
    }

    if (this.find(id)?.status !== 'trash') return this.refuse(409);
    this.requests = this.requests.filter(request => request.id !== id);
    this.priorStatuses.delete(id);
    this.activitiesByRequest.delete(id);

    return fakeResponse(undefined, this.options);
  }

  public markSpam(id: string): Observable<ContactRequestDetail> {
    const request = this.find(id);
    return request === undefined
      ? this.refuse(404)
      : request.status === 'trash'
        ? this.refuse(409)
        : fakeResponse(this.change(request, 'spam'), this.options);
  }

  public release(id: string): Observable<ContactRequestDetail> {
    const request = this.find(id);

    if (request === undefined) {
      return this.refuse(404);
    }

    return request.status === 'spam'
      ? fakeResponse(this.change(request, 'new'), this.options)
      : this.refuse(409);
  }

  public staff(): Observable<readonly ContactStaff[]> {
    return fakeResponse(this.fakeStaff, this.options);
  }

  public assign(id: string, assigneeId: string | null): Observable<ContactRequestDetail> {
    const request = this.find(id);
    if (request === undefined) return this.refuse(404);
    if (request.status === 'trash') return this.refuse(409);
    const assignee =
      assigneeId === null ? null : this.fakeStaff.find(item => item.id === assigneeId);
    if (assigneeId !== null && assignee === undefined) return this.refuse(422);
    const changed = { ...request, assignee: assignee ?? null };
    if (request.assignee?.id !== changed.assignee?.id) {
      this.activitiesByRequest.set(id, [
        ...(this.activitiesByRequest.get(id) ?? []),
        {
          id: globalThis.crypto.randomUUID(),
          kind: 'assignment',
          message: null,
          status: null,
          author: this.fakeStaff[0] ?? null,
          assigned: changed.assignee !== null,
          assignee: changed.assignee,
          createdAt: new Date().toISOString(),
        },
      ]);
    }
    this.requests = this.requests.map(item => (item.id === id ? changed : item));
    return fakeResponse(changed, this.options);
  }

  public conversation(id: string, before?: string): Observable<ContactConversationPage> {
    const request = this.find(id);
    if (!request) return this.refuse(404);
    const incoming = this.incoming.get(id) ?? [];
    const thread = [...incoming, ...(this.activitiesByRequest.get(id) ?? [])];
    const place =
      before === undefined
        ? thread.length
        : thread.findIndex(entry => conversationEntryKey(entry) === before);
    if (place < 0) return this.refuse(422);
    const all = thread.slice(0, place);
    return fakeResponse(
      {
        items: all.slice(-CONTACT_CONVERSATION_BATCH_SIZE).map(item => ({
          ...item,
          author: item.author ?? null,
          ...(request.unreadReply && request.replyUpdatedAt && item === incoming.at(-1)
            ? { replyUpdatedAt: request.replyUpdatedAt }
            : {}),
        })),
        total: all.length,
        page: 1,
        pages: Math.max(1, Math.ceil(all.length / CONTACT_CONVERSATION_BATCH_SIZE)),
      },
      this.options,
    );
  }

  public activities(id: string, page = 1): Observable<ContactActivityPage> {
    if (this.find(id) === undefined) return this.refuse(404);
    const all = [...(this.activitiesByRequest.get(id) ?? [])].reverse();
    return fakeResponse(
      {
        items: all.slice((page - 1) * 20, page * 20),
        total: all.length,
        page,
        pages: Math.max(1, Math.ceil(all.length / 20)),
      },
      this.options,
    );
  }

  public addNote(
    id: string,
    input: { readonly id: string; readonly message: string },
  ): Observable<ContactActivity> {
    if (this.find(id) === undefined) return this.refuse(404);
    if (this.find(id)?.status === 'trash') return this.refuse(409);
    if (!input.message.trim() || input.message.length > 5000) return this.refuse(422);
    const entries = this.activitiesByRequest.get(id) ?? [];
    const existing = entries.find(item => item.id === input.id);
    if (existing !== undefined) return fakeResponse(existing, this.options);
    const note: ContactActivity = {
      id: input.id,
      kind: 'note',
      message: input.message,
      status: null,
      author: this.fakeStaff[0] ?? null,
      createdAt: new Date().toISOString(),
    };
    this.activitiesByRequest.set(id, [...entries, note]);
    return fakeResponse(note, this.options);
  }

  public mailbox: Pick<ContactImportStatus, 'state' | 'lastCheckedAt' | 'serverFault'> = {
    state: 'starting',
    lastCheckedAt: null,
  };
  private readonly incoming = new Map<string, readonly ContactConversationItem[]>();

  public receive(id: string, replyUpdatedAt: string, answer?: ContactConversationItem): void {
    this.requests = this.requests.map(item =>
      item.id === id
        ? { ...item, replyUpdatedAt, ...(answer ? { unreadReply: true } : { replyWarning: true }) }
        : item,
    );
    if (answer) this.incoming.set(id, [...(this.incoming.get(id) ?? []), answer]);
  }

  private sortRequests(items: ContactRequestDetail[], query: ContactRequestQuery): void {
    if (query.sort !== undefined) {
      const sign = query.direction === 'asc' ? 1 : -1;
      items.sort((a, b) => {
        const value = (item: ContactRequestDetail): string => {
          if (query.sort === 'name') return item.name;
          if (query.sort === 'email') return item.email;
          if (query.sort === 'subject') {
            const subject = item.subject?.trim() ?? '';
            if (subject.length > 0) return subject;
            return item.message;
          }
          return item.createdAt;
        };
        return sign * value(a).localeCompare(value(b)) || a.id.localeCompare(b.id);
      });
    }
  }

  public importStatus(
    page = 1,
    sort?: ContactRequestQuery['sort'],
    direction?: ContactRequestQuery['direction'],
  ): Observable<ContactImportStatus> {
    const items = this.requests.filter(
      item => item.replyWarning && item.status !== 'spam' && item.status !== 'trash',
    );
    this.sortRequests(items, { sort, direction });
    const ids = items.map(item => item.id);
    return fakeResponse(
      {
        ...this.mailbox,
        importedCount: Array.from(this.incoming.values()).reduce(
          (sum, items) => sum + items.length,
          0,
        ),
        unmatchedCount: ids.length,
        requestIds: ids.slice((page - 1) * 50, page * 50),
        page,
        pages: Math.max(1, Math.ceil(ids.length / 50)),
      },
      this.options,
    );
  }

  private find(id: string): ContactRequestDetail | undefined {
    return this.requests.find(request => request.id === id);
  }

  private change(
    request: ContactRequestDetail,
    status: ContactRequestStatus,
    kind: ContactActivity['kind'] = 'status',
  ): ContactRequestDetail {
    const changed = {
      ...request,
      status,
      restorationStatus: status === 'trash' ? this.priorStatuses.get(request.id) : null,
    };
    if (status !== request.status) {
      const entries = this.activitiesByRequest.get(request.id) ?? [];
      this.activitiesByRequest.set(request.id, [
        ...entries,
        {
          id: globalThis.crypto.randomUUID(),
          kind,
          message: null,
          status,
          author: this.fakeStaff[0] ?? null,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    this.requests = this.requests.map(item => (item.id === request.id ? changed : item));

    return changed;
  }

  private refuse<T>(status: number): Observable<T> {
    return fakeFailure(new ApiError(status), this.options);
  }
}

function summary({
  locale: _locale,
  greeting: _greeting,
  mailLanguage: _mailLanguage,
  extra: _extra,
  ...rest
}: ContactRequestDetail): ContactRequestSummary {
  return rest;
}
