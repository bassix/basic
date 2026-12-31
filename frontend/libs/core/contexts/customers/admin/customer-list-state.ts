import { type ParamMap, type Params } from '@angular/router';
import { type CustomerQuery } from '@basic/contexts/customers/api';
import { isKnownLocale } from '@basic/i18n';

import { CUSTOMER_VIEWS } from './customer-data';

const SIZES = [20, 25, 50, 100];
const SORTS = ['created', 'name', 'email', 'state', 'lastLogin'] as const;
export interface CustomerListState {
  readonly query: CustomerQuery;
  readonly view: (typeof CUSTOMER_VIEWS)[number];
  readonly params: Params;
}
/** Only bounded, nonpersonal filters enter the address. Customer names and addresses stay in memory. */
export function customerListState(params: ParamMap): CustomerListState {
  const size = Number(params.get('size'));
  const page = Number(params.get('page'));
  const view = CUSTOMER_VIEWS.find(view => view === params.get('view')) ?? 'all';
  const sort = SORTS.find(sort => sort === params.get('sort')) ?? 'created';
  const direction = params.get('direction') === 'desc' ? 'desc' : 'asc';
  const locale = params.get('locale');
  const query: CustomerQuery = {
    page: Number.isSafeInteger(page) && page > 0 && page <= 999999 ? page : 1,
    size: SIZES.includes(size) ? size : 25,
    sort,
    direction,
    ...(view === 'all' ? {} : { status: view }),
    ...(isKnownLocale(locale) ? { locale } : {}),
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
    },
  };
}
