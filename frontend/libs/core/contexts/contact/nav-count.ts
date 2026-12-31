import { inject, type Provider } from '@angular/core';
import { ADMIN_NAV_COUNTS, type AdminNavCount } from '@basic/features/admin-layout/admin-nav-count';
import { firstValueFrom } from 'rxjs';

import { ContactRequestsApi } from './api';

export const contactNavCount: Provider = {
  provide: ADMIN_NAV_COUNTS,
  multi: true,
  useFactory: (): AdminNavCount => {
    const requests = inject(ContactRequestsApi);
    return {
      tone: 'info',
      kind: 'contactNew',
      module: 'contact',
      permission: 'contact.read',
      load: async () =>
        (await firstValueFrom(requests.list({ status: 'open', limit: 1 }))).counts.new,
    };
  },
};
