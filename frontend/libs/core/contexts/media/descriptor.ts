import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

export const mediaModule: AdminModuleDescriptor = {
  routeSlot: 'beforeStructureRedirects',
  platformPages: ({ adminPage, confirmLeave }) => [
    {
      path: 'media',
      loadComponent: () => import('./admin/media').then(m => m.AdminMedia),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: 'admin.nav.media',
        list: true,
        layout: 'workspace',
        permission: 'media.read',
      }),
    },
  ],
  handbook: 'media',
  id: 'media',
  kpi: { media: 'media.read' },
  search: [{ group: 'admin.moduleNames.media', provider: 'media', list: '/media', parameter: 'q' }],
  actions: [
    {
      label: 'palette.upload',
      icon: 'attach_file',
      permission: 'media.upload',
      route: '/media#upload',
      list: '/media',
    },
  ],
  label: 'admin.moduleNames.media',
  icon: 'photo_library',
  slot: 'work',
  order: 30,
  opens: { title: 'admin.moduleNames.media', route: '/media', permission: 'media.read' },
};

export const registration = { order: 20, module: mediaModule };
