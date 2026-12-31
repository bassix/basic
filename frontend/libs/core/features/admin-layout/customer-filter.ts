import { type ParamMap } from '@angular/router';

/** Keep malformed filters restrictive. An empty value must not disappear during serialization. */
export function customerFilter(query: ParamMap): { customer?: string; member?: string } {
  const id = (key: string): string => {
    const values = query.getAll(key);
    const value = values[0] ?? '';
    return values.length === 1 && /^[a-f0-9-]{36}$/i.test(value) ? value : 'invalid';
  };
  return {
    ...(query.has('customer') ? { customer: id('customer') } : {}),
    ...(query.has('member') ? { member: id('member') } : {}),
  };
}
