import { Injectable, inject, signal } from '@angular/core';
import { ApiClient, type ApiMutationOptions, type ApiParams } from '@basic/api';
import { map, type Observable } from 'rxjs';

/** The processing states of a contact request (R-32-24); `spam` is the quarantine. */
export type ContactRequestStatus = 'new' | 'read' | 'done' | 'spam' | 'trash';

/** The states a person sets by hand; a request leaves `spam` only through the release. */
export type ContactRequestWorkStatus = Exclude<ContactRequestStatus, 'spam' | 'trash'>;

export interface ContactStatusOptions extends ApiMutationOptions {
  readonly openedFrom?: ContactRequestWorkStatus;
  readonly seenAt?: string | null;
}

/** The stored request states in their order, `new` first (R-32-24). */
export const CONTACT_REQUEST_STATUSES: readonly ContactRequestStatus[] = [
  'new',
  'read',
  'done',
  'spam',
  'trash',
];

export interface ContactStaff {
  readonly id: string;
  readonly label: string | null;
}

export type ContactAssignmentFilter = 'team' | 'mine' | 'unassigned';

export interface ContactActivity {
  readonly id: string;
  readonly kind: 'note' | 'status' | 'assignment' | 'trash' | 'restore';
  readonly assigned?: boolean;
  readonly assignee?: ContactStaff | null;
  readonly message: string | null;
  readonly status: ContactRequestStatus | null;
  readonly author?: ContactStaff | null;
  readonly createdAt: string;
}

export interface ContactActivityPage {
  readonly items: readonly ContactActivity[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

interface ContactReplyContent {
  readonly textState?: 'complete' | 'shortened' | 'unreadable';
  readonly automatic?: boolean;
  readonly attachmentCount?: number;
  /** Mailbox metadata only. Names are untrusted text and never download URLs. */
  readonly attachments?: readonly {
    readonly name: string;
    readonly bytes: number;
    readonly part: string;
    readonly type?: string;
    readonly encoding?: number;
  }[];
}

export interface ContactConversationItem extends ContactReplyContent {
  readonly replyUpdatedAt?: string;
  readonly id: string;
  readonly kind: 'customerReply' | 'reply' | 'note' | 'status' | 'assignment' | 'trash' | 'restore';
  readonly cancellationReason?: 'contact_trashed' | null;
  readonly answer?: string;
  readonly quoted?: boolean;
  readonly message: string | null;
  readonly author: ContactStaff | null;
  readonly createdAt: string;
  readonly status: ContactRequestStatus | ContactReplyStatus | null;
  readonly assigned?: boolean;
  readonly assignee?: ContactStaff | null;
  readonly subject?: string;
  readonly direction?: 'incoming' | 'outgoing';
  readonly reportedFrom?: string | null;
  readonly attachmentPresent?: boolean;
  readonly attachmentSummary?: string | null;
}

/** One entry of a conversation by name: a note and a reply may share an id, so the kind belongs to it (issue 3012). */
export function conversationEntryKey(entry: Pick<ContactConversationItem, 'id' | 'kind'>): string {
  return `${entry.kind}:${entry.id}`;
}

export interface ContactConversationPage {
  readonly items: readonly ContactConversationItem[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface ContactImportStatus {
  readonly importedCount: number;
  readonly unmatchedCount: number;
  readonly state:
    | 'ok'
    | 'starting'
    | 'recovering'
    | 'recovery_failed'
    | 'catching_up'
    | 'away'
    | 'stopped'
    | 'off';
  readonly requestIds: readonly string[];
  readonly page: number;
  readonly pages: number;
  readonly mailboxUnavailable?: boolean;
  readonly lastCheckedAt?: string | null;
  /** `mail_server_silent`: the mail server does not answer, so no replies arrive for now. */
  readonly serverFault?: string | null;
}

/** One entry of `GET /api/admin/contact-requests` (R-32-24): what a list row shows, without `extra`. */
export interface ContactRequestSummary {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly subject: string | null;
  readonly message: string;
  readonly status: ContactRequestStatus;
  readonly unreadReply?: boolean;
  readonly replyWarning?: boolean;
  /** Echo verbatim. Converting to Date loses the last three fractional digits. */
  readonly replyUpdatedAt?: string | null;
  readonly restorationStatus?: Exclude<ContactRequestStatus, 'trash'> | null;
  readonly lastReply?: Pick<ContactReply, 'direction' | 'status' | 'createdAt'> | null;
  readonly assignee?: ContactStaff | null;
  /** When the website accepted the request (ISO 8601). */
  readonly createdAt: string;
}

/** A file the visitor attached (`GET …/{id}`). The name is display text: bind it as text, never as HTML. */
export interface ContactAttachment {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly bytes: number;
  /** The download for staff with `contact.read`; the server sends it as an attachment. */
  readonly url: string;
}

/** A request with every field (`GET …/{id}`): the website language, the fields of form extensions and the files. */
export interface ContactRequestDetail extends ContactRequestSummary {
  readonly locale: string;
  readonly greeting: string;
  readonly mailLanguage: string;
  readonly extra: Readonly<Record<string, unknown>>;
  /** Empty unless the build-out accepts attachments. */
  readonly attachments?: readonly ContactAttachment[];
}

/** How many requests the account may see per status, whatever the filter. */
export type ContactRequestCounts = Readonly<
  Record<ContactRequestStatus, number> & { open?: number }
>;

/** A page of the list, newest first, with the total the server counted for the filter (R-32-37). */
export interface ContactRequestPage {
  readonly items: readonly ContactRequestSummary[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly counts: ContactRequestCounts;
}

export interface ContactRequestQuery {
  readonly status?: ContactRequestStatus | 'open' | 'activity' | 'all';
  readonly customer?: string;
  readonly member?: string;
  /** 1-based. */
  readonly page?: number;
  /** Entries per page, at most `CONTACT_REQUESTS_MAX_LIMIT`. */
  readonly limit?: number;
  readonly sort?: 'name' | 'email' | 'subject' | 'received';
  readonly direction?: 'asc' | 'desc';
  readonly search?: string;
  readonly from?: string;
  readonly to?: string;
  readonly assignment?: ContactAssignmentFilter;
}

/** The largest page the server hands out (R-32-24). */
export const CONTACT_REQUESTS_MAX_LIMIT = 50;

/** Fixed incremental conversation window, independent of inbox page size. */
export const CONTACT_CONVERSATION_BATCH_SIZE = 20;

const TOPIC_WORDS = 8;

/** What a contact request is about: its subject, or the first words of the message when it has none. */
export function contactTopic(request: Pick<ContactRequestSummary, 'subject' | 'message'>): string {
  const subject = request.subject?.trim() ?? '';

  if (subject !== '') {
    return subject;
  }

  const words = request.message.trim().split(/\s+/);

  return words.length > TOPIC_WORDS
    ? `${words.slice(0, TOPIC_WORDS).join(' ')} …`
    : words.join(' ');
}

/**
 * The contact requests of the admin API (R-32-23, R-32-24): an abstract class, so it is the injection token as well.
 * Reading needs `contact.read`, a status change `contact.status`, delete and release are for administrators
 * (`contact.delete`, `contact.release`); the server decides. Failures are `ApiError`s.
 */
export abstract class ContactRequestsApi {
  public readonly revision = signal(0);

  public invalidate(): void {
    this.revision.update(value => value + 1);
  }

  public abstract list(query?: ContactRequestQuery): Observable<ContactRequestPage>;

  /** Reads one request; reading changes nothing, the inbox marks it read with `setStatus`. */
  public abstract get(id: string): Observable<ContactRequestDetail>;

  /** 422 `validation` for a spam request: it leaves the quarantine only through `release`. */
  public abstract setStatus(
    id: string,
    status: ContactRequestWorkStatus,
    options?: ContactStatusOptions,
  ): Observable<ContactRequestDetail>;

  public abstract trash(id: string, options?: ApiMutationOptions): Observable<ContactRequestDetail>;

  public abstract restore(
    id: string,
    options?: ApiMutationOptions,
  ): Observable<ContactRequestDetail>;

  public abstract remove(id: string, options?: ApiMutationOptions): Observable<void>;

  /** Moves a non-spam request into quarantine; the server schedules no mail. */
  public abstract markSpam(
    id: string,
    options?: ApiMutationOptions,
  ): Observable<ContactRequestDetail>;

  /** Moves a spam request to `new` and delivers it; 409 when it is no longer spam, 429 when the queue is full. */
  public abstract release(id: string): Observable<ContactRequestDetail>;

  public abstract staff(): Observable<readonly ContactStaff[]>;

  public abstract assign(
    id: string,
    assigneeId: string | null,
    options?: ApiMutationOptions,
  ): Observable<ContactRequestDetail>;

  /**
   * The newest entries, or with the key of an entry the ones before it. `pages` above 1 says that there are still older
   * ones. A place in the thread stays where it is while others write; a page number does not (issue 3012).
   */
  public abstract conversation(id: string, before?: string): Observable<ContactConversationPage>;

  public abstract activities(id: string, page?: number): Observable<ContactActivityPage>;

  public abstract addNote(
    id: string,
    input: { readonly id: string; readonly message: string },
  ): Observable<ContactActivity>;

  public abstract importStatus(
    page?: number,
    sort?: ContactRequestQuery['sort'],
    direction?: ContactRequestQuery['direction'],
  ): Observable<ContactImportStatus>;
}

const LIST = '/api/admin/contact-requests';

export type ContactReplyStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'unknown'
  | 'failed'
  | 'cancelled'
  | 'unavailable'
  | 'received';
export interface ContactReply extends ContactReplyContent {
  readonly id: string;
  readonly message: string;
  readonly subject: string;
  readonly status: ContactReplyStatus;
  readonly createdAt: string;
  readonly author?: ContactStaff | null;
  readonly direction: 'incoming' | 'outgoing';
  readonly reportedFrom: string | null;
  readonly attachmentPresent: boolean;
}
export interface ContactReplyPage {
  readonly items: readonly ContactReply[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}
export interface ContactReplyInput {
  readonly quote?: boolean;
  readonly id: string;
  readonly message: string;
}
export interface ContactReplyPreview {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

/** The server derives recipient and subject from the stored request; caller supplies only idempotency id and text. */
@Injectable({ providedIn: 'root' })
export class ContactRepliesApi {
  private readonly api = inject(ApiClient);

  public list(requestId: string, page = 1, limit = 20): Observable<ContactReplyPage> {
    return this.api.get<ContactReplyPage>(
      `${LIST}/${encodeURIComponent(requestId)}/replies`,
      { page, limit },
      { cache: false },
    );
  }

  public send(requestId: string, input: ContactReplyInput): Observable<ContactReply> {
    return this.api.post<ContactReply>(`${LIST}/${encodeURIComponent(requestId)}/replies`, input);
  }

  public preview(requestId: string, input: ContactReplyInput): Observable<ContactReplyPreview> {
    return this.api.post<ContactReplyPreview>(
      `${LIST}/${encodeURIComponent(requestId)}/reply-preview`,
      input,
    );
  }
}

@Injectable()
export class HttpContactRequestsApi extends ContactRequestsApi {
  private readonly api = inject(ApiClient);

  public list(query: ContactRequestQuery = {}): Observable<ContactRequestPage> {
    const params = Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined),
    ) as ApiParams;

    return this.api.get<ContactRequestPage>(LIST, params, { cache: false });
  }

  public get(id: string): Observable<ContactRequestDetail> {
    return this.api.get<ContactRequestDetail>(this.path(id), {}, { cache: false });
  }

  public setStatus(
    id: string,
    status: ContactRequestWorkStatus,
    { seenAt, openedFrom, ...options }: ContactStatusOptions = {},
  ): Observable<ContactRequestDetail> {
    const body = {
      status,
      ...(openedFrom ? { openedFrom } : {}),
      ...(status !== 'new' && seenAt ? { seenAt } : {}),
    };
    return this.api.patch<ContactRequestDetail>(this.path(id), body, options);
  }

  public trash(id: string, options: ApiMutationOptions = {}): Observable<ContactRequestDetail> {
    return this.api.post<ContactRequestDetail>(`${this.path(id)}/trash`, {}, options);
  }

  public restore(id: string, options: ApiMutationOptions = {}): Observable<ContactRequestDetail> {
    return this.api.post<ContactRequestDetail>(`${this.path(id)}/restore`, {}, options);
  }

  public remove(id: string, options: ApiMutationOptions = {}): Observable<void> {
    return this.api.delete(this.path(id), {}, options);
  }

  public markSpam(id: string, options: ApiMutationOptions = {}): Observable<ContactRequestDetail> {
    return this.api.post<ContactRequestDetail>(`${this.path(id)}/spam`, {}, options);
  }

  public release(id: string): Observable<ContactRequestDetail> {
    return this.api.post<ContactRequestDetail>(`${this.path(id)}/release`, {});
  }

  public staff(): Observable<readonly ContactStaff[]> {
    return this.api
      .get<{ readonly items: readonly ContactStaff[] }>(
        '/api/admin/contact-staff',
        {},
        { cache: false },
      )
      .pipe(map(page => page.items));
  }

  public assign(
    id: string,
    assigneeId: string | null,
    options: ApiMutationOptions = {},
  ): Observable<ContactRequestDetail> {
    return this.api.patch<ContactRequestDetail>(
      `${this.path(id)}/assignment`,
      { assigneeId },
      options,
    );
  }

  public conversation(id: string, before?: string): Observable<ContactConversationPage> {
    return this.api.get<ContactConversationPage>(
      `${this.path(id)}/conversation`,
      { limit: CONTACT_CONVERSATION_BATCH_SIZE, ...(before === undefined ? {} : { before }) },
      { cache: false },
    );
  }

  public activities(id: string, page = 1): Observable<ContactActivityPage> {
    return this.api.get<ContactActivityPage>(
      `${this.path(id)}/activities`,
      { page, limit: 20 },
      { cache: false },
    );
  }

  public addNote(
    id: string,
    input: { readonly id: string; readonly message: string },
  ): Observable<ContactActivity> {
    return this.api.post<ContactActivity>(`${this.path(id)}/notes`, input);
  }

  public importStatus(
    page?: number,
    sort?: ContactRequestQuery['sort'],
    direction?: ContactRequestQuery['direction'],
  ): Observable<ContactImportStatus> {
    return this.api.get<ContactImportStatus>(
      '/api/admin/contact-import-status',
      page === undefined ? {} : { page, ...(sort ? { sort, direction: direction ?? 'desc' } : {}) },
      { cache: false },
    );
  }

  private path(id: string): string {
    return `${LIST}/${encodeURIComponent(id)}`;
  }
}
