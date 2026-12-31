/** One lifecycle and vocabulary for reversible removal from admin lists. */
export type TrashAction = 'move' | 'restore' | 'purge';

export const TRASH_TEXT = 'admin.trash.';

export function trashActions(inTrash: boolean, allowed: boolean): readonly TrashAction[] {
  return !allowed ? [] : inTrash ? ['restore', 'purge'] : ['move'];
}

export function trashActionText(action: TrashAction): string {
  return `${TRASH_TEXT}${action}`;
}

export function trashViewText(view: string): string | undefined {
  return view === 'trash' ? `${TRASH_TEXT}label` : undefined;
}
