import { type ParamMap, type Params } from '@angular/router';
import { type ApiError } from '@basic/api';
import { type BadgeTone } from '@basic/components';
import {
  REGISTRATION_SORTS,
  REGISTRATION_VIEWS,
  type Registration,
  type RegistrationAction,
  type RegistrationQuery,
  type RegistrationStatus,
  type RegistrationView,
} from '@basic/contexts/customers/api';

export const REGISTRATION_PERMISSION = 'customers.delete';
export const REGISTRATION_SIZES = [20, 25, 50, 100];
export const REGISTRATION_TONES: Readonly<Record<RegistrationStatus, BadgeTone>> = {
  pending: 'warning',
  expired: 'neutral',
  trash: 'neutral',
};
const ACTIONS: Readonly<Record<RegistrationStatus, readonly RegistrationAction[]>> = {
  pending: ['trash'],
  expired: ['trash', 'delete'],
  trash: ['restore', 'delete'],
};

export function registrationActions(status: RegistrationStatus): readonly RegistrationAction[] {
  return ACTIONS[status];
}

/** While the customer area is off, reading and erasure remain; everything else waits for it. */
export function registrationActionDisabled(action: RegistrationAction, area: boolean): boolean {
  return !area && action !== 'delete';
}

export function registrationViewLabel(view: RegistrationView): string {
  return view === 'all'
    ? 'admin.registrations.view.all'
    : view === 'trash'
      ? 'admin.trash.label'
      : 'admin.registrations.status.' + view;
}

export function registrationName({
  firstName,
  lastName,
}: Pick<Registration, 'firstName' | 'lastName'>): string {
  return [firstName, lastName]
    .map(part => part?.trim() ?? '')
    .filter(part => part !== '')
    .join(' ');
}

/** The sentence for a refused action; a refused restore has a reason of its own, which a reload would not change. */
export function registrationRefusal(error: ApiError, action: RegistrationAction): string {
  const reason = error.violations.find(violation => violation.field === 'email')?.code;
  if (reason === 'pending') return 'admin.registrations.restoreRefused.pending';
  if (reason === 'has_account') return 'admin.registrations.restoreRefused.hasAccount';
  if (error.code === 'version_conflict' || error.code === 'state_conflict')
    return 'admin.registrations.conflict';
  if (error.status === 404) return 'admin.registrations.missing';
  if (action === 'delete' && error.code === 'store_unavailable')
    return 'admin.registrations.deleteUnavailable';
  return error.code === 'password_confirmation_required'
    ? 'auth.devices.confirmTitle'
    : 'admin.users.failed';
}

export interface RegistrationListState {
  readonly query: RegistrationQuery;
  readonly view: RegistrationView;
  readonly params: Params;
}

/** Only bounded, nonpersonal values enter the address. The search term stays in memory. */
export function registrationListState(params: ParamMap): RegistrationListState {
  const size = Number(params.get('size'));
  const page = Number(params.get('page'));
  const view = REGISTRATION_VIEWS.find(view => view === params.get('view')) ?? 'all';
  const list = {
    page: Number.isSafeInteger(page) && page > 0 && page <= 999999 ? page : 1,
    size: REGISTRATION_SIZES.includes(size) ? size : 25,
    sort: REGISTRATION_SORTS.find(sort => sort === params.get('sort')) ?? 'created',
    direction: params.get('direction') === 'asc' ? 'asc' : 'desc',
  } as const;
  return {
    view,
    query: { ...list, ...(view === 'all' ? {} : { view }) },
    params: { ...list, view },
  };
}
