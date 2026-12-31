import { type LegalDocument, type LegalText, type StaffAccount, toApiError } from '@basic/api';
import { type BadgeTone, type ProblemDetails } from '@basic/components';

/** The actions of the legal documents (SR-07): the controls appear only with them, the server decides anyway. */
export const LEGAL_ACTIONS = {
  write: 'legal.write',
  publish: 'legal.publish',
} as const;

/** What the website shows of a document: its own draft waits, a published revision is live, or the starter text. */
export type LegalState = 'draft' | 'published' | 'starter';

export function legalState(document: LegalDocument): LegalState {
  return document.draft !== null ? 'draft' : document.published !== null ? 'published' : 'starter';
}

export const LEGAL_STATE_TONES: Readonly<Record<LegalState, BadgeTone>> = {
  draft: 'warning',
  published: 'success',
  starter: 'neutral',
};

/** Keep the source unchanged except for moving its first page heading into the editor's title field. */
export function templateText(markdown: string): LegalText {
  const heading = /^ {0,3}# +([^\r\n]+)(?:\r?\n|$)(?:\r?\n)?/m.exec(markdown);

  return {
    title: heading?.[1]?.replace(/ +#+ *$/, '').trim() ?? '',
    body: heading === null ? markdown : markdown.replace(heading[0], ''),
  };
}

/**
 * Who wrote a revision: the signed-in person themselves, the name of the account for those who may read the user list,
 * "deleted user" when that list holds no such account (revisions keep the id of a deleted account, SR-08), or "another
 * staff member" for those who may not read the list. `users` is null without `users.read`.
 */
export function authorOf(
  authorId: string,
  meId: string | undefined,
  users: readonly StaffAccount[] | null,
): { readonly key: string; readonly name?: string } {
  if (authorId === meId) {
    return { key: 'admin.legal.author.you' };
  }
  if (users === null) {
    return { key: 'admin.legal.author.other' };
  }

  const account = users.find(user => user.id === authorId);

  return account === undefined
    ? { key: 'admin.legal.author.deleted' }
    : { key: 'admin.legal.author.named', name: account.displayName ?? account.email };
}

/** A failed load as the error state shows it: an unknown document, or the generic failure with a retry. */
export function legalProblem(error: unknown, translate: (key: string) => string): ProblemDetails {
  const { status } = toApiError(error);
  const kind = status === 404 ? 'notFound' : 'failed';

  return {
    title: translate(`admin.legal.${kind}.title`),
    detail: translate(`admin.legal.${kind}.text`),
    ...(status > 0 ? { status } : {}),
  };
}
