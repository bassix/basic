import { type Routes } from '@angular/router';
import { type BadgeTone, type TableColumn, type TableEntryRow } from '@basic/components';
import {
  type AdminComment,
  type CommentAction,
  type CommentView,
  type CommentStatus,
} from '@basic/contexts/comments/api';
import { trashActionText } from '@basic/features/admin-layout/admin-trash';

/** Link customer attribution only when its detail route and the reader's permission are present. */
export function customerCommentLink(
  accountId: string | null,
  mayRead: boolean,
  routes: Routes,
): readonly string[] | null {
  const registered = (items: Routes, prefix = ''): boolean =>
    items.some(route => {
      const path = [prefix, route.path ?? ''].filter(Boolean).join('/');
      return path === 'customers/legacy/:id' || registered(route.children ?? [], path);
    });
  return accountId !== null && mayRead && registered(routes)
    ? ['/customers/legacy', accountId]
    : null;
}

export const COMMENT_TONES: Readonly<Record<CommentStatus, BadgeTone>> = {
  pending: 'warning',
  approved: 'success',
  spam: 'error',
  trash: 'neutral',
};

const ACTIONS: Readonly<Record<CommentStatus, readonly CommentAction[]>> = {
  pending: ['approve', 'spam', 'trash'],
  approved: ['unapprove', 'spam', 'trash'],
  spam: ['not_spam', 'trash'],
  trash: ['restore', 'delete'],
};

export function commentActions(
  row: AdminComment,
  moderate: boolean,
  erase: boolean,
): readonly CommentAction[] {
  return ACTIONS[row.status].filter(action => (action === 'delete' ? erase : moderate));
}

export function commentActionKey(action: CommentAction): string {
  switch (action) {
    case 'trash':
      return trashActionText('move');
    case 'restore':
      return trashActionText('restore');
    case 'delete':
      return trashActionText('purge');
    default:
      return 'admin.comments.action.' + action;
  }
}

export function commentRows(
  items: readonly AdminComment[],
  text: (key: string) => string,
): TableEntryRow[] {
  return items.map(row => ({
    selectionId: row.id,
    id: row.id,
    name: row.name,
    email: row.email ?? '',
    message: row.message,
    postTitle: row.postGone ? text('postGone') : row.postTitle,
    locale: row.locale,
    received: row.createdAt,
    state: text('status.' + row.status),
    tone: COMMENT_TONES[row.status],
    href: row.kind === 'customer' ? '' : '/comments/' + row.id,
  }));
}

export function commentColumns(view: CommentView, text: (key: string) => string): TableColumn[] {
  return [
    { key: 'name', label: text('author'), detailKey: 'email' },
    { key: 'message', label: text('message'), wide: true },
    { key: 'postTitle', label: text('post') },
    { key: 'received', label: text('received'), type: 'date' },
    ...(view === 'all'
      ? [{ key: 'state', label: text('state'), type: 'badge' as const, toneKey: 'tone' }]
      : []),
    { key: 'actions', label: text('actions'), type: 'action' },
  ];
}

/** A reply needs a live post, a moderatable state and the caller's current authority. */
export function canReplyToComment(
  row: AdminComment,
  canModerate: boolean,
  active: boolean,
): boolean {
  return !row.postGone && ['pending', 'approved'].includes(row.status) && canModerate && active;
}
