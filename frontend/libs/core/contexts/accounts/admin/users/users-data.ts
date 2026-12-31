import { INVITATION_LIFETIME_MS, type StaffAccount, type StaffInvitation } from '@basic/api';
import { type BadgeTone } from '@basic/components';

/** The states of the user list (R-32-34, R-22-12), each shown as text in a badge. */
export type AccountState =
  | 'pending'
  | 'expired'
  | 'revoked'
  | 'invalidated'
  | 'deliveryFailed'
  | 'active'
  | 'trash'
  | 'deactivated';

export const STATE_TONES: Readonly<Record<AccountState, BadgeTone>> = {
  pending: 'info',
  expired: 'warning',
  revoked: 'neutral',
  invalidated: 'warning',
  deliveryFailed: 'error',
  active: 'success',
  deactivated: 'neutral',
  trash: 'neutral',
};

/** After this long in the queue the mail is taken as stuck: no mail transport works (R-32-31 step 4). */
export const QUEUED_TOO_LONG_MS = 15 * 60 * 1000;

/** The state of an account: its status, or for a `pending` account what became of its newest invitation. */
export function accountState({ status, invitation }: StaffAccount): AccountState {
  if (status !== 'pending' || invitation === null) {
    return status;
  }

  if (invitation.state !== 'open') {
    return invitation.state;
  }

  return invitation.delivery === 'failed' ? 'deliveryFailed' : 'pending';
}

/**
 * The account as it is at this time (issue 3014): an invitation ends by the clock, also when the list was read
 * before. Badge, date, warning and actions all follow from this one record.
 */
export function accountAt(account: StaffAccount, now: number): StaffAccount {
  const { invitation } = account;

  return invitation?.state === 'open' && Date.parse(invitation.expiresAt) <= now
    ? { ...account, invitation: { ...invitation, state: 'expired' } }
    : account;
}

/** What a confirmation can ask for; the actions of the trash follow the tab and are not listed here. */
export type StatusAction = 'endSessions' | 'deactivate' | 'reactivate' | 'revoke';

/**
 * Whether the account is in a state that has this action (issue 3014). The buttons, an open question and the sending
 * all ask here.
 */
export function offers(action: StatusAction, { status, invitation }: StaffAccount): boolean {
  const usable = status !== 'deactivated' && status !== 'trash';

  switch (action) {
    case 'revoke':
      return usable && invitation?.state === 'open';
    case 'endSessions':
      return status === 'active';
    case 'deactivate':
      return usable;
    case 'reactivate':
      return status === 'deactivated';
  }
}

/** What is true now about the account a dialog was opened for. */
export interface Standing {
  /** The account at this time: the newer row of the list, or the opened one when the list does not have it. */
  readonly account: StaffAccount;
  /** The list was read and does not have the account any more. Without a list nobody knows, and this is false. */
  readonly gone: boolean;
  /** Whether it still has the invitation of then. Every new one ends at another time, also when both are open. */
  readonly sameInvitation: boolean;
}

/**
 * The one answer for every dialog to "is this still about the same thing" (issue 3014). The clock counts for the opened
 * account itself; a list only adds what is newer. No list (`null`) never means that something is still valid.
 */
export function standing(
  opened: StaffAccount,
  list: readonly StaffAccount[] | null,
  now: number,
): Standing {
  const row = list?.find(account => account.id === opened.id);

  return {
    account: accountAt(row ?? opened, now),
    gone: list !== null && row === undefined,
    sameInvitation: row === undefined || row.invitation?.expiresAt === opened.invitation?.expiresAt,
  };
}

/** Whether an invitation has expired or its mail has waited too long since the list was read. */
export function outdated({ invitation }: StaffAccount, readAt: number, now: number): boolean {
  if (invitation?.state !== 'open') return false;
  const ends = Date.parse(invitation.expiresAt);

  return (
    (ends <= now && ends > readAt) ||
    (deliveryStuck(invitation, now) && !deliveryStuck(invitation, readAt))
  );
}

/** Whether an open invitation's mail has waited in the queue longer than `QUEUED_TOO_LONG_MS`. */
export function deliveryStuck(invitation: StaffInvitation, now: number): boolean {
  const issued = Date.parse(invitation.expiresAt) - INVITATION_LIFETIME_MS;

  return (
    invitation.state === 'open' &&
    invitation.delivery === 'queued' &&
    now - issued > QUEUED_TOO_LONG_MS
  );
}

/** The status views of the user list, like the tabs of the inbox: every account, or those of one status. */
export const USER_VIEWS = ['all', 'active', 'pending', 'deactivated', 'trash'] as const;

export type UserView = (typeof USER_VIEWS)[number];

/** An open invitation with less than this left is about to expire. */
export const EXPIRY_SOON_MS = 12 * 60 * 60 * 1000;

/** The age of an invitation's expiry as a text key under `admin.users.expiry` and its number. */
export interface ExpiryNotice {
  readonly key: 'soonMinutes' | 'soonHours' | 'expiredHours' | 'expiredDays';
  readonly count: number;
  /** The text of the alert: it changes only when the notice starts or ends, so a screen reader hears it once. */
  readonly alert: 'soon' | 'expired';
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * What the invitation warning says at this time: nothing while more than 12 hours are left, then the minutes or hours
 * left, and once the link has expired (its state, or the clock) the hours, and from 48 hours the days, since.
 */
export function expiryNotice(invitation: StaffInvitation, now: number): ExpiryNotice | null {
  if (invitation.state !== 'open' && invitation.state !== 'expired') {
    return null;
  }

  const left = Date.parse(invitation.expiresAt) - now;

  // the state wins over the clock: an invitation the server calls expired has expired
  if (invitation.state === 'expired' && left > 0) {
    return { key: 'expiredHours', count: 0, alert: 'expired' };
  }

  if (left > EXPIRY_SOON_MS) {
    return null;
  }

  if (left > 0) {
    return left < HOUR_MS
      ? { key: 'soonMinutes', count: Math.ceil(left / MINUTE_MS), alert: 'soon' }
      : { key: 'soonHours', count: Math.ceil(left / HOUR_MS), alert: 'soon' };
  }

  const ago = -left;

  return ago < 2 * 24 * HOUR_MS
    ? { key: 'expiredHours', count: Math.floor(ago / HOUR_MS), alert: 'expired' }
    : { key: 'expiredDays', count: Math.floor(ago / (24 * HOUR_MS)), alert: 'expired' };
}

/** The name the list shows: the display name, or the address when there is none. */
export function accountName(account: StaffAccount): string {
  const name = account.displayName?.trim() ?? '';

  return name === '' ? account.email : name;
}

/** The columns of the user list that can be sorted; `created` is the order of the server (oldest first). */
export interface UserSort {
  readonly key: 'created' | 'name' | 'email' | 'state' | 'lastLogin';
  readonly direction: 'asc' | 'desc';
}
