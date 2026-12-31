import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

const readStatistics = 'insights.visitors';
const settings = {
  path: 'statistics/settings',
  permission: 'settings.security.read',
  title: 'admin.moduleSettings.statistics',
  pathMatch: 'full',
  loadComponent: () =>
    import('./admin/statistics-settings/statistics-settings').then(m => m.StatisticsSettingsPage),
  confirmLeave: true,
  layout: 'form',
} as const;

export const statisticsModule: AdminModuleDescriptor = {
  handbook: 'statistics',
  id: 'statistics',
  policy: { noMail: true, deletionRequiresPassword: false },
  dashboardTile: {
    permission: readStatistics,
    slot: 'overview',
    order: 40,
    loadComponent: () =>
      import('./admin/statistics-tile/statistics-tile').then(m => m.StatisticsTile),
  },
  fields: [
    {
      route: '/' + settings.path,
      permission: settings.permission,
      labels: [
        'admin.settings.security.usage.title',
        'admin.settings.security.usage.respect',
        'admin.settings.security.usage.retention',
        'admin.settings.security.usage.privacyText',
      ],
    },
  ],
  label: 'admin.moduleNames.statistics',
  icon: 'bar_chart',
  slot: 'work',
  order: 80,
  module: 'statistics',
  entries: [
    {
      title: 'admin.moduleSettings.overview',
      route: '/statistics',
      permission: readStatistics,
      module: 'statistics',
    },
  ],
  settings,
  pages: [
    settings,
    {
      path: 'statistics',
      pathMatch: 'full',
      list: true,
      loadComponent: () =>
        import('./admin/statistics-page/statistics-page').then(m => m.StatisticsPage),
      title: 'admin.moduleNames.statistics',
      layout: 'workspace',
      permission: readStatistics,
    },
  ],
};

export const registration = { order: 80, module: statisticsModule };
