import { type ProjectAdminModule } from '@basic/features/admin-layout/project-modules';

/**
 * The admin pages of this project's own modules (R-42-13; docs/extension-points.md "Project modules"). One descriptor
 * per module that `backend/config/project/modules.yaml` declares:
 *
 *   {
 *     name: 'services',
 *     icon: 'view_list',
 *     pages: [
 *       {
 *         path: '',
 *         title: 'project.services.title',
 *         layout: 'workspace',
 *         permission: 'project.services.read',
 *         loadComponent: () =>
 *           import('./services/services-page/services-page').then(m => m.ServicesPage),
 *       },
 *     ],
 *   },
 *
 * This file belongs to the admin's initial chunk: import types only and keep every component import inside its
 * `loadComponent`. The texts live in `libs/project/i18n/<lang>/admin.json` below the module's name.
 */
export const PROJECT_ADMIN_MODULES: readonly ProjectAdminModule[] = [];
