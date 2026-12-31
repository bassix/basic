import { InjectionToken } from '@angular/core';

import type { AdminCountTone, AdminNavBadgeKind } from './admin-modules';

export interface AdminNavCount {
  readonly tone: AdminCountTone;
  readonly kind: AdminNavBadgeKind;
  readonly module?: string;
  readonly permission: string;
  load(): Promise<number>;
}

export const ADMIN_NAV_COUNTS = new InjectionToken<readonly AdminNavCount[]>(
  'Admin navigation counts',
);
