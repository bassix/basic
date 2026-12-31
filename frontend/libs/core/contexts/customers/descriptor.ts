import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

const readCustomers = 'customers.read';
const areaHandbook = 'customer-area';
const settings = {
  path: 'customers/settings',
  requiresModule: 'customer_account',
  handbook: areaHandbook,
  permission: 'settings.identity.read',
  title: 'admin.moduleSettings.customers',
  pathMatch: 'full',
  loadComponent: () =>
    import('./admin/customers-settings/customers-settings').then(m => m.CustomersSettingsPage),
  confirmLeave: true,
  layout: 'form',
} as const;

export const customersModule: AdminModuleDescriptor = {
  handbook: 'customers',
  id: 'customers',
  policy: { retained: { read: 'customers.read', grant: 'customers.delete' } },
  // The customer area (plan 31) has no home of its own. Its data on the Modules page are the registrations nobody has
  // confirmed; its accounts go with their customers, one by one or with the data of this module.
  parts: { customer_account: { handbook: areaHandbook } },
  search: [
    {
      group: 'admin.moduleNames.customers',
      provider: 'customers',
      list: '/customers',
      parameter: 'private',
    },
  ],
  fields: [
    {
      route: '/' + settings.path,
      permission: settings.permission,
      module: 'customer_account',
      labels: [
        'admin.settings.identity.accountHeaderLink',
        'admin.settings.identity.customers.registration',
      ],
    },
  ],
  label: 'admin.moduleNames.customers',
  icon: 'account_circle',
  slot: 'work',
  order: 70,
  module: 'customers',
  entries: [
    {
      title: 'admin.customers.title',
      route: '/customers',
      permission: readCustomers,
      module: 'customers',
      also: [{ route: '/customers/registrations' }],
    },
  ],
  settings,
  pages: [
    settings,
    {
      path: 'customers',
      loadComponent: () => import('./admin').then(m => m.CustomersPage),
      confirmLeave: true,
      title: 'admin.customers.title',
      list: true,
      layout: 'workspace',
      permission: readCustomers,
    },
    {
      // Before `customers/:id`, which would take the address for a customer. Its API answers 404 without the module.
      path: 'customers/registrations',
      handbook: areaHandbook,
      loadComponent: () => import('./admin').then(m => m.RegistrationsPage),
      title: 'admin.registrations.title',
      list: true,
      layout: 'workspace',
      permission: readCustomers,
      retained: false,
    },
    {
      path: 'customers/legacy/:id',
      handbook: areaHandbook,
      loadComponent: () => import('./admin').then(m => m.CustomerDetail),
      confirmLeave: true,
      title: 'admin.customers.customer',
      layout: 'form',
      permission: readCustomers,
    },
    {
      path: 'customers/:id',
      namedDetail: true,
      loadComponent: () => import('./admin').then(m => m.CustomerPage),
      confirmLeave: true,
      title: 'admin.customers.customer',
      layout: 'form',
      permission: readCustomers,
    },
  ],
};

export const registration = { order: 70, module: customersModule };
