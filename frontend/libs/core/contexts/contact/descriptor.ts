import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

const readContact = 'contact.read';

const settings = {
  path: 'contact/settings',
  permission: 'settings.content.read',
  title: 'admin.moduleSettings.contact',
  pathMatch: 'full',
  loadComponent: () =>
    import('./admin/contact-settings/contact-settings').then(m => m.ContactSettingsPage),
  confirmLeave: true,
  layout: 'form',
} as const;

export const contactModule: AdminModuleDescriptor = {
  handbook: 'contact',
  id: 'contact',
  policy: { retained: { read: readContact, grant: 'contact.delete' }, enquiries: true },
  dashboardTile: {
    permission: readContact,
    slot: 'messages',
    loadingLabels: [
      'admin.dashboard.kpi.contact.new',
      'admin.dashboard.kpi.contact.read',
      'admin.dashboard.kpi.contact.week',
    ],
    order: 20,
    loadComponent: () => import('./admin/contact-tile/contact-tile').then(m => m.ContactTile),
  },
  refreshPrefix: 'contact',
  label: 'admin.moduleNames.contact',
  icon: 'badge',
  slot: 'work',
  order: 40,
  module: 'contact',
  search: [
    {
      group: 'palette.enquiries',
      provider: 'contact',
      fallback: true,
      list: '/contact/requests',
      parameter: 'search',
    },
  ],
  actions: [
    {
      label: 'palette.form',
      icon: 'badge',
      permission: readContact,
      route: 'contact',
      list: '/contact/requests',
      external: { page: 'contact', fragment: '#contact-form' },
    },
  ],
  operatorField: 'admin.operator.field.contactRecipients',
  fields: [
    {
      route: '/' + settings.path,
      permission: settings.permission,
      labels: [
        'admin.moduleSettings.notifications',
        'admin.settings.content.confirmation',
        'admin.settings.content.notifyOperator',
        'admin.settings.content.retentionDays',
      ],
    },
  ],
  entries: [
    {
      title: 'admin.nav.contact',
      route: '/contact/requests',
      permission: readContact,
      module: 'contact',
      count: 'contactNew',
    },
  ],

  settings,
  pages: [
    settings,
    {
      path: 'contact/requests',

      title: 'admin.nav.contact',
      list: true,
      layout: 'workspace',
      permission: readContact,

      children: [
        {
          path: '',
          loadComponent: () => import('./admin').then(m => m.AdminContactInbox),
        },
        {
          path: ':id',
          confirmLeave: true,
          loadComponent: () => import('./admin').then(m => m.AdminContactDetail),
          title: 'admin.nav.detail',
          layout: 'workspace',
        },
      ],
    },
  ],
};

export const registration = { order: 40, module: contactModule };
