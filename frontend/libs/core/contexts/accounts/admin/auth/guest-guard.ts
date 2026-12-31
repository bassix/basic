import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { canEnterAdmin } from '@basic/api';

import { AdminSession } from './admin-session';

/** Staff go to their dashboard; a customer may explicitly replace the shared session with a staff sign-in. */
export const guestOnly: CanActivateFn = async () => {
  const session = inject(AdminSession);
  const router = inject(Router);
  const account = session.me() ?? (await session.load());

  if (account === null) {
    return true;
  }

  if (canEnterAdmin(account)) {
    return router.createUrlTree(['/']);
  }

  return true;
};
