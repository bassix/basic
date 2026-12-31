import { Injector, inject, type Provider } from '@angular/core';
import { ADMIN_NAV_COUNTS, type AdminNavCount } from '@basic/features/admin-layout/admin-nav-count';
import { firstValueFrom } from 'rxjs';

export const commentsNavCount: Provider = {
  provide: ADMIN_NAV_COUNTS,
  multi: true,
  useFactory: (): AdminNavCount => {
    const injector = inject(Injector);
    return {
      tone: 'info',
      kind: 'commentsPending',
      module: 'comments',
      permission: 'comments.read',
      load: async () => {
        const { AdminCommentsApi } = await import('./api/admin-comments');
        const comments = injector.get(AdminCommentsApi);
        return (await firstValueFrom(comments.list({ view: 'pending', pageSize: 1 }))).counts
          .pending;
      },
    };
  },
};
