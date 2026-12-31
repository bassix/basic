import { type ModuleState } from '@basic/api';
import { type AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type RecordKind } from '@basic/contexts/customers/api';

/** The module and the read right of the area each kind of record belongs to. */
const AREAS: Readonly<Record<RecordKind, { readonly module: string; readonly right: string }>> = {
  subscriber: { module: 'newsletter', right: 'newsletter.subscribers.read' },
  enquiry: { module: 'contact', right: 'contact.read' },
  comment: { module: 'comments', right: 'comments.read' },
};

/**
 * Whether the viewer may see records of this area at this moment (R-31-80). The account and its modules can change
 * without a new session, so an answer of the server is not enough; read inside a `computed`, this follows both.
 */
export function areaOpen(kind: RecordKind, session: AdminSession, modules: ModuleState): boolean {
  return modules.active(AREAS[kind].module) && session.can(AREAS[kind].right);
}

/** The areas open at this moment, as one value that changes when any of them opens or closes. */
export function openAreas(session: AdminSession, modules: ModuleState): readonly RecordKind[] {
  return (Object.keys(AREAS) as RecordKind[]).filter(kind => areaOpen(kind, session, modules));
}
