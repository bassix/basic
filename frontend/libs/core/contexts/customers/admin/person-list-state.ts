import { type ParamMap, type Params } from '@angular/router';
import {
  CUSTOMER_KINDS,
  PERSON_SORTS,
  PERSON_VIEWS,
  type PersonQuery,
} from '@basic/contexts/customers/api';
import { isKnownLocale } from '@basic/i18n';

const SIZES = [20, 25, 50, 100];
export interface PersonListState {
  readonly query: PersonQuery;
  readonly view: (typeof PERSON_VIEWS)[number];
  readonly params: Params;
}
/** Only bounded, nonpersonal filters enter the address. Names and e-mail addresses stay in memory. */
export function personListState(params: ParamMap, accounts = true): PersonListState {
  const size = Number(params.get('size'));
  const page = Number(params.get('page'));
  const view =
    PERSON_VIEWS.find(view => view === params.get('view') && (accounts || view === 'trash')) ??
    'all';
  const sort =
    PERSON_SORTS.find(sort => sort === params.get('sort') && (accounts || sort !== 'lastLogin')) ??
    'created';
  const direction = params.get('direction') === 'desc' ? 'desc' : 'asc';
  const locale = params.get('locale');
  const kind = CUSTOMER_KINDS.find(kind => kind === params.get('kind'));
  const query: PersonQuery = {
    page: Number.isSafeInteger(page) && page > 0 && page <= 999999 ? page : 1,
    size: SIZES.includes(size) ? size : 25,
    sort,
    direction,
    ...(view === 'all' ? {} : { view }),
    ...(isKnownLocale(locale) ? { locale } : {}),
    ...(kind ? { kind } : {}),
  };
  return {
    view,
    query,
    params: {
      page: query.page,
      size: query.size,
      view,
      sort,
      direction,
      ...(query.locale ? { locale: query.locale } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
    },
  };
}
