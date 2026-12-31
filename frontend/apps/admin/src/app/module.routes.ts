import { type Routes } from '@angular/router';
import {
  type PlatformBindings,
  type RouteSlot,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout/admin-modules';
import {
  projectAdminRoutes,
  starterAdminRoutes,
} from '@basic/features/admin-layout/project-modules';
import { PROJECT_ADMIN_MODULES } from '@project/admin';

/**
 * The pages of the build-out's own modules (R-42-13), built from their descriptors in `libs/project/admin`; children
 * of the admin frame. Every page loads with its route, so a module costs the initial bundle its descriptor only.
 */
export const MODULE_ROUTES: Routes = projectAdminRoutes(PROJECT_ADMIN_MODULES);

/** Preserve the precedence of the existing redirects and lazy child matchers. */
export function starterRoutes(bindings: PlatformBindings): Record<RouteSlot | 'optional', Routes> {
  const slots: Record<RouteSlot, Routes> = {
    beforeLegacy: [],
    beforeStructureRedirects: [],
    beforeNavigationRedirect: [],
    beforeModules: [],
    afterModules: [],
  };
  for (const home of STARTER_ADMIN_MODULES) {
    if (home.platformPages && home.routeSlot)
      slots[home.routeSlot].push(
        ...home.platformPages({
          ...bindings,
          // A nested module declares its own owner. Only supply the default on unowned pages.
          adminPage: page =>
            bindings.adminPage(page.module ? page : { ...page, handbook: home.handbook }),
        }),
      );
    if (home.nested) slots[home.nested.routeSlot].push(...home.nested.platformPages(bindings));
  }
  return { ...slots, optional: starterAdminRoutes(STARTER_ADMIN_MODULES, bindings.movedSettings) };
}
