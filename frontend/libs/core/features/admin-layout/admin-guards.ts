import { DOCUMENT } from '@angular/common';
import { inject } from '@angular/core';
import {
  type CanActivateChildFn,
  type CanActivateFn,
  RedirectCommand,
  Router,
} from '@angular/router';
import { canEnterAdmin, ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';

import { policyFor } from './admin-modules';
import { pageOf } from './admin-page';

/**
 * The frame requires the central admin-entry permission (R-32-13): the guard reads `GET /api/me` once and sends
 * an anonymous visitor to the sign-in page with the requested page as `returnTo`.
 */
export const adminSignedIn: CanActivateFn = async (_route, state) => {
  const session = inject(AdminSession);
  const router = inject(Router);
  const document = inject(DOCUMENT);
  const language = inject(AdminLanguage);
  const account = session.me() ?? (await session.load());

  if (canEnterAdmin(account)) return true;

  if (account?.profiles.includes('ROLE_CUSTOMER')) {
    document.defaultView?.location.replace(language.website());
    return false;
  }

  return router.createUrlTree(['/login'], {
    queryParams: state.url === '/' ? {} : { returnTo: state.url },
  });
};

/**
 * A page opens only when the account holds the action its route and every route above it declare (`adminPage`,
 * R-32-32); otherwise the notice page renders in its place under the same address. The page's component is never
 * created, so it never requests its data (R-95-35a).
 */
export const adminPermitted: CanActivateChildFn = (route, state) => {
  const session = inject(AdminSession);
  const modules = inject(ModuleState);
  const pages = route.pathFromRoot.map(step => pageOf(step.routeConfig));
  const router = inject(Router);
  const contentV4 = session.me()?.contentModel === 'v4';
  const permitted = pages.every(
    page =>
      session.can(contentV4 ? (page?.permissionV4 ?? page?.permission) : page?.permission) ||
      page?.alternativePermissions?.some(action => session.can(action)) === true,
  );

  const off =
    pages.find(page => {
      if (!page?.module) return false;
      const policy = policyFor(page.module);
      if (policy?.requiresContentModel && !contentV4) return true;
      if (modules.active(page.module)) return false;
      // Retained grants cover individual data-protection duties only.
      const retained = policy?.retained;
      return !(
        permitted &&
        retained &&
        page.retained !== false &&
        page.permission === retained.read &&
        (!retained.grant || session.can(retained.grant))
      );
    })?.module ??
    pages.find(page => page?.requiresModule && !modules.active(page.requiresModule))
      ?.requiresModule;

  if (off !== undefined) {
    return new RedirectCommand(
      router.createUrlTree(['/unavailable'], { queryParams: { module: off } }),
      { browserUrl: state.url },
    );
  }

  return permitted
    ? true
    : new RedirectCommand(router.createUrlTree(['/forbidden']), { browserUrl: state.url });
};

/**
 * The bare address of a group of pages (`/settings`) opens the first page of the group the account may read, in the
 * order given; without any, the notice page. No page of the group needs an unrelated permission to be reached
 * (issue 968), so the choice is made here, not by a parent route.
 */
export function firstPermitted(
  pages: readonly {
    readonly path: string;
    readonly permission: string;
    readonly module?: string;
  }[],
): CanActivateFn {
  return ({ queryParams, fragment }) => {
    const session = inject(AdminSession);
    const router = inject(Router);
    const modules = inject(ModuleState);
    const page = pages.find(
      candidate => session.can(candidate.permission) && modules.active(candidate.module),
    );

    return router.createUrlTree([page?.path ?? '/forbidden'], {
      queryParams,
      fragment: fragment ?? undefined,
    });
  };
}
