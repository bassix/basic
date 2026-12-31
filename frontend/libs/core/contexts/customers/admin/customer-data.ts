import { toApiError } from '@basic/api';
import {
  type BadgeTone,
  type SelectOption,
  type TableColumn,
  type TableEntryRow,
} from '@basic/components';
import { type CustomerAccount, type CustomerAction } from '@basic/contexts/customers/api';

import { outcomeUnknown } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

export const CUSTOMER_VIEWS = ['all', 'active', 'pending', 'deactivated', 'trash'] as const;
export const CUSTOMER_TONES: Readonly<Record<CustomerAccount['status'], BadgeTone>> = {
  active: 'success',
  pending: 'warning',
  deactivated: 'neutral',
  trash: 'neutral',
};
export const CUSTOMER_ACTIONS: Readonly<Record<CustomerAction, string>> = {
  deactivate: 'customers.write',
  reactivate: 'customers.write',
  invite: 'customers.write',
  trash: 'customers.delete',
  restore: 'customers.delete',
  delete: 'customers.delete',
};
export { accountActionLabel as customerActionLabel } from '@basic/contexts/accounts/forms';
export function customerName(account: Pick<CustomerAccount, 'displayName' | 'email'>): string {
  const name = account.displayName?.trim() ?? '';
  return name === '' ? account.email : name;
}
export function alsoStaff(account: CustomerAccount): boolean {
  return account.profiles.some(profile => profile !== 'ROLE_CUSTOMER');
}
export function customerActions(
  account: CustomerAccount,
  invitations = true,
): readonly CustomerAction[] {
  if (account.status === 'trash') return ['restore', 'delete'];
  return [
    ...(invitations && account.status === 'pending' && !account.registered
      ? ['invite' as const]
      : []),
    account.status === 'deactivated' ? 'reactivate' : 'deactivate',
    'trash',
  ];
}
/** The module retains reading and erasure; other writes remain unavailable. */
export function customerActionDisabled(action: CustomerAction, active: boolean): boolean {
  return !active && action !== 'trash' && action !== 'delete';
}
/** A write that failed, as a text: a refusal, or that nobody knows what became of it. */
export function customerFailure(error: unknown, accounts = true): string {
  return outcomeUnknown(error)
    ? 'admin.selection.reason.unknown'
    : customerRefusal(toApiError(error).code, accounts);
}
export function customerRefusal(code: string | undefined, accounts = true): string {
  if (!accounts && code === 'version_conflict') return 'admin.people.conflict';
  return code === 'password_confirmation_required'
    ? 'auth.devices.confirmTitle'
    : code === 'staff_access'
      ? 'admin.customers.staffRefusal'
      : code === 'own_account'
        ? 'admin.users.ownAccount.text'
        : code === 'last_admin'
          ? 'admin.users.lastAdmin.deactivate'
          : code === 'version_conflict'
            ? 'admin.customers.conflict'
            : code === 'registration_closed'
              ? 'admin.customers.invite.off'
              : 'admin.users.failed';
}

/** The window of the export is an hour; without a header the notice names a minute. */
export const EXPORT_RETRY_SECONDS = 60;

/** What a file for one person does not hold: entries older than the address staff gave the person (issue 3050). */
export interface LeftOut {
  readonly before: string;
  readonly records: number;
}
export function leftOut(data: unknown): LeftOut | null {
  const missing = (data as { readonly leftOut?: Partial<LeftOut> } | null)?.leftOut;
  return typeof missing?.before === 'string' && typeof missing.records === 'number'
    ? { before: missing.before, records: missing.records }
    : null;
}

/** Saves the answer of a data export as a file of the browser. */
export function saveExport(document: Document, data: unknown, name: string): void {
  const view = document.defaultView;
  if (!view) return;
  const url = view.URL.createObjectURL(
    new Blob([JSON.stringify(data)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    view.URL.revokeObjectURL(url);
  }
}

export function customerColumns(t: (key: string) => string): readonly TableColumn[] {
  return [
    { key: 'customer', label: t('admin.customers.customer'), width: 'name', sortable: true },
    { key: 'status', label: t('admin.users.sort.state') },
    { key: 'locale', label: t('admin.users.field.locale') },
    { key: 'created', label: t('admin.users.sort.created'), type: 'date', sortable: true },
    { key: 'lastLogin', label: t('admin.users.sort.lastLogin'), sortable: true },
    {
      key: 'actions',
      label: t('admin.customers.actions'),
      type: 'action',
      width: 'menu',
      cardHeading: true,
    },
  ];
}
export function customerSortOptions(
  t: (key: string) => string,
  direction = false,
): readonly SelectOption[] {
  const keys = direction ? ['asc', 'desc'] : ['created', 'name', 'email', 'state', 'lastLogin'];
  return keys.map(value => ({ value, label: t('admin.users.sort.' + value) }));
}

export function customerRows(
  accounts: readonly CustomerAccount[],
  t: (key: string) => string,
  language: (locale: string) => string,
): readonly TableEntryRow[] {
  return accounts.map(account => ({
    id: account.id,
    selectionId: account.id,
    name: customerName(account),
    customer: customerName(account),
    href: '/customers/' + account.id,
    status: t(
      account.status === 'trash' ? 'admin.trash.label' : 'admin.users.state.' + account.status,
    ),
    locale: language(account.locale),
    created: account.createdAt,
    lastLogin: account.lastLoginAt ?? '',
    actions: '',
  }));
}
