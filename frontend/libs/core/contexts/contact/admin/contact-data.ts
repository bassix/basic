import { type ParamMap } from '@angular/router';
import { toApiError } from '@basic/api';
import { type BadgeTone, type ProblemDetails } from '@basic/components';
import { adminListPageSize, contactCampaignListProfile } from '@basic/features/admin-layout';
import { customerFilter } from '@basic/features/admin-layout/customer-filter';

import {
  CONTACT_REQUEST_STATUSES,
  type ContactAssignmentFilter,
  type ContactReplyStatus,
  type ContactRequestQuery,
  type ContactRequestStatus,
  type ContactRequestSummary,
} from '../api';

/** One preference across all contact request status tabs. */
export const CONTACT_INBOX_LIST_ID = 'contact-inbox';
export const CONTACT_INBOX_PROFILE = contactCampaignListProfile(20);

/** Open stays the default; New is the subset nobody has opened yet. */
export const CONTACT_INBOX_VIEWS = ['open', 'new', 'done', 'spam', 'trash'] as const;

/** The contact request list address for a status tab (`/contact/requests?status=spam`); `open` is the default. */
export function statusOf(value: string | null): ContactRequestStatus | 'open' | 'all' {
  if (value === 'all') return value;
  return CONTACT_REQUEST_STATUSES.find(status => status === value) ?? 'open';
}

/** Assignment scope from the address. */
export function assignmentOf(value: string | null): ContactAssignmentFilter {
  return value === 'mine' || value === 'unassigned' ? value : 'team';
}

/** A page number from the address: a whole number from 1, anything else is the first page. */
export function pageOf(value: string | null): number {
  return value !== null && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1;
}

/** The import queue cannot be filtered by customer. Never let it replace a scoped list. */
export function unmatchedAnswers(query: ParamMap): boolean {
  return query.get('answers') === 'unmatched' && !query.has('customer') && !query.has('member');
}

/** Only inbox state is forwarded through a detail URL; no caller-supplied return address is accepted. */
export function inboxContext(
  query: ParamMap,
  fallback: ContactRequestStatus | 'open' = 'open',
): Readonly<Record<string, string | number>> {
  const rawStatus = query.get('status');
  const status =
    rawStatus === 'open' || rawStatus === 'all'
      ? rawStatus
      : (CONTACT_REQUEST_STATUSES.find(item => item === rawStatus) ?? fallback);
  const assignment = assignmentOf(query.get('assignment'));
  const rawPage = query.getAll('page').length === 1 ? query.get('page') : null;
  const size = adminListPageSize(
    query.getAll('size').length === 1 ? query.get('size') : undefined,
    CONTACT_INBOX_PROFILE,
  );
  const rawSort = query.get('sort');
  const sort: ContactRequestQuery['sort'] =
    rawSort === 'name' || rawSort === 'email' || rawSort === 'subject' || rawSort === 'received'
      ? rawSort
      : undefined;
  const rawDirection = query.get('direction');
  const direction = rawDirection === 'asc' || rawDirection === 'desc' ? rawDirection : undefined;
  const rawSearch = query.get('search')?.trim();
  const search = rawSearch && rawSearch.length <= 200 ? rawSearch : undefined;
  const date = (key: 'from' | 'to'): string | undefined => {
    const value = query.get(key);
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
      ? value
      : undefined;
  };
  const from = date('from');
  const to = date('to');
  if (unmatchedAnswers(query))
    return {
      answers: 'unmatched',
      page: pageOf(rawPage),
      ...(size ? { size } : {}),
      ...(sort ? { sort } : {}),
      ...(direction ? { direction } : {}),
    };
  return {
    status,
    ...customerFilter(query),
    ...(assignment !== 'team' ? { assignment } : {}),
    ...(rawPage !== null && /^[1-9]\d{0,5}$/.test(rawPage) ? { page: Number(rawPage) } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(sort ? { sort } : {}),
    ...(direction ? { direction } : {}),
    ...(search ? { search } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

/** The status as text and tone, never by colour alone. */
export const STATUS_TONES: Readonly<Record<ContactRequestStatus, BadgeTone>> = {
  new: 'info',
  read: 'neutral',
  done: 'success',
  spam: 'warning',
  trash: 'neutral',
};

/** The error state of a list or a request that could not load: generic texts and the status, never the answer. */
export function inboxProblem(error: unknown, translate: (key: string) => string): ProblemDetails {
  const { status } = toApiError(error);
  const kind = status === 404 ? 'notFound' : 'error';

  return {
    title: translate(`admin.contact.${kind}.title`),
    detail: translate(`admin.contact.${kind}.text`),
    ...(status > 0 ? { status } : {}),
  };
}

/** A field of a form extension as text: strings as they are, anything else as JSON; never rendered as HTML. */
export function extraText(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
}

/** A file size for the operator: whole kilobytes below a megabyte, else megabytes with one decimal. */
export function attachmentSize(bytes: number): string {
  return bytes >= 1048576
    ? `${(Math.round((bytes / 1048576) * 10) / 10).toString()} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024)).toString()} KB`;
}

export interface RequestState {
  readonly key: string;
  readonly tone: BadgeTone;
}

/** Select the active language's cardinal form without relying on an English singular/plural rule. */
export function contactCountKey(key: string, count: number, locale: string): string {
  const category = new Intl.PluralRules(locale).select(count);
  return `${key}.${category}`;
}

/** One next step, in priority order; protected reply metadata is absent for readers without reply permission. */
export function requestState(
  request: Pick<ContactRequestSummary, 'status' | 'lastReply' | 'unreadReply'>,
): RequestState {
  const { status, lastReply } = request;
  if (status === 'trash') return { key: 'admin.trash.label', tone: STATUS_TONES.trash };
  if (status !== 'spam' && request.unreadReply)
    return { key: 'admin.contact.incoming.newAnswer', tone: 'warning' };
  if (status === 'spam' || status === 'done')
    return { key: `admin.contact.state.${status}`, tone: STATUS_TONES[status] };
  if (lastReply?.direction === 'outgoing') {
    if (lastReply.status === 'failed' || lastReply.status === 'cancelled')
      return { key: 'admin.contact.state.replyFailed', tone: 'error' };
    if (lastReply.status === 'unknown' || lastReply.status === 'unavailable')
      return { key: 'admin.contact.state.replyUnknown', tone: 'warning' };
    return { key: 'admin.contact.state.answered', tone: 'success' };
  }
  if (lastReply?.direction === 'incoming')
    return { key: 'admin.contact.state.customerReplied', tone: 'warning' };
  return status === 'new'
    ? { key: 'admin.contact.state.new', tone: STATUS_TONES.new }
    : { key: 'admin.contact.state.needsReply', tone: 'neutral' };
}

/** Sending outcomes share one meaning in every conversation card. */
export const REPLY_TONES: Readonly<Record<ContactReplyStatus, BadgeTone>> = {
  queued: 'info',
  sending: 'info',
  accepted: 'success',
  failed: 'error',
  cancelled: 'error',
  unknown: 'warning',
  unavailable: 'warning',
  received: 'neutral',
};
