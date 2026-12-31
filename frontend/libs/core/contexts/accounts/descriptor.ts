import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

export const accountsModule: AdminModuleDescriptor = {
  routeSlot: 'afterModules',
  platformPages: ({ adminPage, confirmLeave }) => [
    {
      path: 'users/:id',
      loadComponent: () => import('@basic/contexts/accounts/admin/users').then(m => m.AdminUsers),
      data: adminPage({
        title: 'admin.nav.users',
        layout: 'workspace',
        permission: 'users.read',
      }),
      canDeactivate: [confirmLeave],
    },
    {
      path: 'users',
      loadComponent: () => import('@basic/contexts/accounts/admin/users').then(m => m.AdminUsers),
      data: adminPage({
        title: 'admin.nav.users',
        list: true,
        layout: 'workspace',
        permission: 'users.read',
      }),
      canDeactivate: [confirmLeave],
    },
    {
      path: 'profile',
      loadComponent: () =>
        import('@basic/contexts/accounts/admin/profile').then(m => m.AdminProfile),
      data: adminPage({ title: 'admin.nav.profile', layout: 'form', permission: 'me.update' }),
      canDeactivate: [confirmLeave],
    },
  ],
  handbook: 'accounts',
  id: 'users',
  fixedSettings: { path: '/users', permission: 'users.read' },
  manifestId: 'admin',
  search: [
    {
      group: 'admin.nav.users',
      provider: 'users',
      list: '/users',
      parameter: 'private',
      privateHit: true,
    },
  ],
  actions: [
    {
      label: 'palette.invite',
      icon: 'add',
      permission: 'users.invite',
      route: '/users?invite=1',
      list: '/users',
    },
  ],
  label: 'admin.nav.users',
  icon: 'group',
  slot: 'foot',
  order: 20,
  opens: { title: 'admin.nav.users', route: '/users', permission: 'users.read' },
};

export const registration = { order: 30, module: accountsModule };
