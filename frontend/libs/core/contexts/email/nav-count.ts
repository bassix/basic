import { Injector, inject, type Provider } from '@angular/core';
import { ADMIN_NAV_COUNTS, type AdminNavCount } from '@basic/features/admin-layout/admin-nav-count';
import { firstValueFrom } from 'rxjs';

export const emailNavCount: Provider = {
  provide: ADMIN_NAV_COUNTS,
  multi: true,
  useFactory: (): AdminNavCount => {
    const injector = inject(Injector);
    return {
      tone: 'error',
      kind: 'outboxFailed',
      permission: 'mail.outbox.read',
      load: async () => {
        const { OutboxApi } = await import('./api/outbox');
        return (await firstValueFrom(injector.get(OutboxApi).list({ sending: 'failed', limit: 1 })))
          .total;
      },
    };
  },
};
