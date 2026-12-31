import { DEFAULT_MEDIA_PAGE_SIZE, MEDIA_PAGE_SIZES } from '@basic/api';

export interface AdminListProfile {
  readonly options: readonly number[];
  readonly defaultSize: number;
}

function profile(options: readonly number[], defaultSize: number): AdminListProfile {
  if (!options.includes(defaultSize)) throw new Error('Unsupported default page size');
  return Object.freeze({ options: Object.freeze([...options]), defaultSize });
}

/** Adopters must supply their existing default; this foundation changes no list defaults. */
export function standardListProfile(defaultSize: number): AdminListProfile {
  return profile([20, 25, 50, 100], defaultSize);
}

export function contactCampaignListProfile(defaultSize: number): AdminListProfile {
  return profile([20, 25, 50], defaultSize);
}

export const CONTENT_LIST_PROFILE = profile([25, 50, 100], 25);

export const MEDIA_LIST_PROFILE = profile(MEDIA_PAGE_SIZES, DEFAULT_MEDIA_PAGE_SIZE);

/** Match Media's bounded positive-page grammar without coercing untrusted objects or strings. */
function positiveInteger(value: unknown): number | undefined {
  if (
    typeof value === 'string' &&
    /^[1-9][0-9]{0,5}$/.test(value) &&
    String(Number(value)) === value
  ) {
    return Number(value);
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 999999) {
    return value;
  }
  return undefined;
}

export function adminListPageSize(value: unknown, list: AdminListProfile): number | undefined {
  const size = positiveInteger(value);
  return size !== undefined && list.options.includes(size) ? size : undefined;
}

export interface AdminListState {
  readonly page: number;
  readonly size: number;
}

export interface AdminListResolution extends AdminListState {
  readonly sizeSource: 'explicit' | 'preference' | 'default';
}

/** Shared precedence for routed values and explicit local/input values. */
export function resolveAdminListState(
  list: AdminListProfile,
  input: { readonly page?: unknown; readonly size?: unknown },
  preference?: unknown,
): AdminListResolution {
  const explicit = adminListPageSize(input.size, list);
  const stored = adminListPageSize(preference, list);
  return {
    page: positiveInteger(input.page) ?? 1,
    size: explicit ?? stored ?? list.defaultSize,
    sizeSource:
      explicit !== undefined ? 'explicit' : stored !== undefined ? 'preference' : 'default',
  };
}

export interface AdminListRouteNames {
  readonly page: string;
  readonly size: string;
}

export interface AdminListRouteResolution {
  readonly state: AdminListResolution;
  readonly queryParams: Readonly<Record<string, unknown>>;
  readonly needsCanonicalization: boolean;
}

/** No navigation here: the routed owner can replace the URL once, preserving its fragment. */
export function normalizeAdminListRoute(
  context: Readonly<Record<string, unknown>>,
  names: AdminListRouteNames,
  list: AdminListProfile,
  preference?: unknown,
): AdminListRouteResolution {
  const page = context[names.page];
  const size = context[names.size];
  const state = resolveAdminListState(list, { page, size }, preference);
  return {
    state,
    queryParams: { ...context, [names.page]: String(state.page), [names.size]: String(state.size) },
    needsCanonicalization:
      (page !== String(state.page) && page !== state.page) ||
      (size !== String(state.size) && size !== state.size),
  };
}

/** Return both paging values atomically; unrelated lists and filters retain their values. */
export function changeAdminListSize(
  context: Readonly<Record<string, unknown>>,
  names: AdminListRouteNames,
  list: AdminListProfile,
  value: unknown,
): Readonly<Record<string, unknown>> {
  const size = adminListPageSize(value, list);
  return size === undefined ? context : { ...context, [names.page]: 1, [names.size]: size };
}

/** Filter/sort transitions reset only this list's page, retaining its effective size. */
export function resetAdminListPage(
  context: Readonly<Record<string, unknown>>,
  names: AdminListRouteNames,
  list: AdminListProfile,
  changes: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const size = adminListPageSize(context[names.size], list);
  const next: Record<string, unknown> = { ...context, ...changes, [names.page]: 1 };
  if (size === undefined) delete next[names.size];
  else next[names.size] = size;
  return next;
}
