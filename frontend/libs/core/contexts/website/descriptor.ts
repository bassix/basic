import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

export const websiteModule: AdminModuleDescriptor = {
  routeSlot: 'beforeModules',
  platformPages: ({ adminPage, confirmLeave, movedSettings, adminRedirect }) => [
    {
      path: 'settings',
      pathMatch: 'full',
      loadComponent: () =>
        import('./admin/settings-index/settings-index').then(m => m.SettingsIndex),
      data: adminPage({
        title: 'admin.settings.area.all',
        layout: 'workspace',
        permission: 'settings.identity.read',
        alternativePermissions: [
          'settings.security.read',
          'settings.content.read',
          'operator.read',
          'legal.read',
        ],
      }),
    },
    {
      path: 'settings/website',
      canMatch: [movedSettings],
      pathMatch: 'full',
      loadComponent: () => import('./admin/settings').then(m => m.SettingsIdentity),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.settings.area.website',
        layout: 'form',
        permission: 'settings.identity.read',
        alternativePermissions: ['operator.read'],
      }),
    },
    {
      path: 'settings/design',
      pathMatch: 'full',
      loadComponent: () => import('./admin/settings').then(m => m.SettingsIdentity),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.settings.area.design',
        layout: 'form',
        permission: 'settings.identity.read',
      }),
    },
    {
      path: 'settings/legal',
      canMatch: [movedSettings],
      pathMatch: 'full',
      loadComponent: () => import('./admin/settings').then(m => m.SettingsContent),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.settings.area.legal',
        layout: 'form',
        permission: 'settings.content.read',
        alternativePermissions: ['legal.read'],
      }),
    },
    {
      path: 'settings/form-protection',
      pathMatch: 'full',
      loadComponent: () => import('./admin/settings').then(m => m.SettingsSecurity),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.settings.area.protection',
        layout: 'form',
        permission: 'settings.security.read',
      }),
    },
    {
      path: 'settings/security',
      canMatch: [
        movedSettings,
        (route, segments, snapshot) =>
          ['settings-antispam', 'settings-budgets'].includes(snapshot.fragment ?? '')
            ? adminRedirect('/settings/form-protection')(route, segments, snapshot)
            : true,
      ],
      pathMatch: 'full',
      loadComponent: () => import('./admin/settings').then(m => m.SettingsSecurity),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.settings.area.security',
        layout: 'form',
        permission: 'settings.security.read',
      }),
    },
    {
      path: 'settings/legal/:kind/:locale',
      loadComponent: () =>
        import('@basic/contexts/website/admin/legal').then(m => m.AdminLegalEditor),
      canDeactivate: [confirmLeave],
      data: adminPage({ title: 'admin.nav.legalEdit', layout: 'form', permission: 'legal.read' }),
    },
  ],
  handbook: 'website',
  id: 'settings',
  cardSettings: 'settings/website',
  manifestId: 'website',
  paletteFields: true,
  label: 'admin.nav.settings',
  icon: 'settings',
  slot: 'foot',
  order: 30,
  entries: [
    {
      title: 'admin.settings.area.all',
      route: '/settings',
      permission: 'settings.identity.read',
      alternativePermissions: [
        'settings.security.read',
        'settings.content.read',
        'operator.read',
        'legal.read',
      ],
    },
    {
      title: 'admin.settings.area.website',
      route: '/settings/website',
      permission: 'settings.identity.read',
      alternativePermissions: ['operator.read'],
    },
    {
      title: 'admin.settings.area.design',
      route: '/settings/design',
      permission: 'settings.identity.read',
    },
    {
      title: 'admin.settings.area.legal',
      route: '/settings/legal',
      permission: 'settings.content.read',
      alternativePermissions: ['legal.read'],
    },
    {
      title: 'admin.settings.area.protection',
      route: '/settings/form-protection',
      permission: 'settings.security.read',
    },
    {
      title: 'admin.settings.area.security',
      route: '/settings/security',
      permission: 'settings.security.read',
    },
  ],
};

export const registration = { order: 100, module: websiteModule };
