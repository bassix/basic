import type { ProjectModuleDescriptor } from '@basic/features/admin-layout/project-modules';

export const PROJECT_ADMIN_MODULES: readonly ProjectModuleDescriptor[] = [
  {
    name: 'openinghours',
    icon: 'view_list',
    services: ['calendar'],
    publicRoute: 'open',
    pages: [
      {
        path: '',
        title: 'project.openinghours.name',
        layout: 'form',
        permission: 'project.openinghours.read',
        loadComponent: () => import('./openinghours/status/status').then(m => m.Status),
      },
    ],
    settings: {
      schema: { open: ['bool', false] },
      title: 'project.openinghours.settings',
      loadComponent: () => import('./openinghours/settings/settings').then(m => m.Settings),
    },
    attention: {
      tone: 'info',
      load: api => import('./openinghours/status/status').then(m => m.countClosed(api)),
    },
    dashboardTile: {
      slot: 'overview',
      order: 100,
      permission: 'project.openinghours.read',
      loadComponent: () => import('./openinghours/status/status').then(m => m.Status),
    },
  },
];
