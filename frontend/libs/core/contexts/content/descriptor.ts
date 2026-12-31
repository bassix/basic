import type { Routes } from '@angular/router';
import type {
  AdminModuleDescriptor,
  PlatformBindings,
} from '@basic/features/admin-layout/admin-modules';

type NestedModule = NonNullable<AdminModuleDescriptor['nested']> & {
  taxonomyPages(
    adminPage: PlatformBindings['adminPage'],
    confirmLeave: PlatformBindings['confirmLeave'],
  ): Routes;
};

export const contentModule = (blogModule: NestedModule): AdminModuleDescriptor => ({
  routeSlot: 'beforeNavigationRedirect',
  platformPages: ({
    adminPage,
    confirmLeave,
    PAGES_EDITOR,
    AdminNavigationApi,
    contentV4,
    canCreate,
    listByKind,
    legacy,
    editorial,
    editor,
  }) => [
    {
      path: 'content/structure',
      providers: [{ provide: PAGES_EDITOR, useValue: true }, AdminNavigationApi],
      data: adminPage({
        title: 'admin.pages.structureTitle',
        list: true,
        layout: 'workspace',
        permission: 'navigation.write',
        permissionV4: 'structure.read',
      }),
      children: [
        {
          path: '',
          loadComponent: () =>
            import('@basic/contexts/content/admin/navigation').then(m => m.AdminNavigation),
          canDeactivate: [confirmLeave],
        },
      ],
    },
    {
      path: 'content/pages',
      pathMatch: 'full',
      canMatch: [contentV4],
      loadChildren: () => editorial().then(m => m.LIST_ROUTES),
      data: adminPage({
        title: 'admin.nav.pages',
        list: true,
        contentModel: 'v4',
        layout: 'workspace',
        permission: 'page.read',
      }),
    },
    {
      path: 'content/pages/new',
      canMatch: [contentV4, canCreate('page')],
      loadChildren: () => editorial().then(m => m.PAGE_ROUTES),
      data: adminPage({
        title: 'admin.pages.editor.create',
        layout: 'workspace',
        permission: 'page.read',
      }),
    },
    {
      path: 'content/pages/:id',
      canMatch: [contentV4],
      loadChildren: () => editorial().then(m => m.PAGE_ROUTES),
      data: adminPage({
        title: 'admin.pages.editor.edit',
        layout: 'workspace',
        permission: 'page.read',
      }),
    },
    {
      path: 'content/blocks',
      pathMatch: 'full',
      canMatch: [contentV4],
      loadChildren: () => editorial().then(m => m.LIST_ROUTES),
      data: {
        ...adminPage({
          title: 'admin.nav.contents',
          list: true,
          contentModel: 'v4',
          layout: 'workspace',
          permission: 'content.read',
        }),
        editorialKind: 'content',
      },
    },
    {
      path: 'content/blocks/new',
      canMatch: [contentV4, canCreate('content')],
      loadChildren: () => editorial().then(m => m.CONTENT_ROUTES),
      data: adminPage({
        title: 'admin.content.list.new',
        contentModel: 'v4',
        layout: 'workspace',
        permission: 'content.read',
      }),
    },
    {
      path: 'content/blocks/:id',
      canMatch: [contentV4],
      loadChildren: () => editorial().then(m => m.CONTENT_ROUTES),
      data: adminPage({
        title: 'admin.content.detail.title',
        contentModel: 'v4',
        layout: 'workspace',
        permission: 'content.read',
      }),
    },
    // Reserve Blocks on v3 as well, so the legacy :id editor cannot consume the list name.
    legacy('content/blocks', '/'),
    {
      path: 'content/pages',
      pathMatch: 'full',
      providers: [{ provide: PAGES_EDITOR, useValue: true }, AdminNavigationApi],
      loadComponent: () =>
        import('@basic/contexts/content/admin/content').then(m => m.AdminContent),
      data: {
        ...adminPage({
          title: 'admin.nav.pages',
          list: true,
          layout: 'workspace',
          permission: 'blog.read',
        }),
        fixedKind: 'page',
      },
    },
    {
      path: 'content/posts',
      pathMatch: 'full',
      canMatch: [contentV4],
      loadChildren: () => editorial().then(m => m.LIST_ROUTES),
      data: {
        ...adminPage({
          title: 'admin.nav.posts',
          list: true,
          layout: 'workspace',
          contentModel: 'v4',
          permission: 'page.read',
          module: blogModule.id,
        }),
        fixedKind: 'post',
      },
    },
    {
      path: 'content/posts',
      pathMatch: 'full',
      providers: [{ provide: PAGES_EDITOR, useValue: true }, AdminNavigationApi],
      loadComponent: () =>
        import('@basic/contexts/content/admin/content').then(m => m.AdminContent),
      data: {
        ...adminPage({
          title: 'admin.nav.posts',
          list: true,
          layout: 'workspace',
          permission: 'blog.read',
          permissionV4: 'page.read',
          module: blogModule.id,
        }),
        fixedKind: 'post',
      },
    },
    {
      path: 'content',
      providers: [{ provide: PAGES_EDITOR, useValue: true }, AdminNavigationApi],
      data: adminPage({
        title: 'admin.pages.contentTitle',
        list: true,
        layout: 'workspace',
        permission: 'blog.read',
      }),
      children: [
        ...blogModule.taxonomyPages(adminPage, confirmLeave),
        ...['', 'new', ':id'].map(path => ({
          path,
          pathMatch: 'full' as const,
          canMatch: [contentV4, listByKind],
          children: [],
        })),
        {
          path: '',
          pathMatch: 'full',
          canMatch: [listByKind],
          data: { legacyList: true },
          loadComponent: () =>
            import('@basic/contexts/content/admin/content').then(m => m.AdminContent),
        },
        // the editor routes sit in their own chunk with the project block components, which only its preview needs
        {
          path: '',
          loadChildren: () => editor().then(m => m.PAGE_EDITOR_ROUTES),
        },
      ],
    },
  ],
  handbook: 'content',
  id: 'content',
  kpi: { content: 'blog.read' },
  manifestId: 'pages',
  nested: blogModule,
  search: [
    {
      group: 'palette.content',
      provider: 'pages',
      scope: 'admin.nav.pages',
      parameterV4: 'search',
      list: '/content/pages',
      parameter: 'q',
    },
    {
      group: 'palette.content',
      provider: 'posts',
      parameterV4: 'search',
      scope: 'admin.nav.posts',
      list: '/content/posts',
      parameter: 'q',
    },
  ],
  actions: [
    {
      label: 'admin.pages.editor.create',
      icon: 'add',
      permission: 'blog.write',
      route: '/content/new?kind=page',
      list: '/content/pages',
      model: 'v3',
    },
    {
      label: 'admin.pages.editor.create',
      icon: 'add',
      permission: 'page.write',
      route: '/content/pages/new',
      list: '/content/pages',
      model: 'v4',
    },
    {
      label: 'admin.pages.area.newPost',
      icon: 'add',
      permission: 'blog.write',
      route: '/content/new?kind=post',
      model: 'v3',
      list: '/content/posts',
    },
    {
      label: 'admin.pages.area.newPost',
      icon: 'add',
      permission: 'page.write',
      route: '/content/posts?create=post',
      model: 'v4',
      list: '/content/posts',
    },
  ],
  fields: [
    {
      route: '/' + blogModule.settings.path,
      permission: blogModule.settings.permission,
      labels: ['admin.moduleSettings.view'],
    },
  ],
  label: 'admin.moduleNames.pages',
  icon: 'edit_note',
  slot: 'work',
  order: 20,
  entries: [
    {
      title: 'admin.nav.pages',
      route: '/content/pages',
      also: [{ route: '/content', query: { kind: 'page' } }],
      permission: 'blog.read',
      contentModel: 'v3',
    },
    {
      title: 'admin.nav.pages',
      route: '/content/pages',
      permission: 'page.read',
      contentModel: 'v4',
    },
    blogModule.entry,
    {
      title: 'admin.nav.contents',
      route: '/content/blocks',
      permission: 'content.read',
      contentModel: 'v4',
    },
    {
      title: 'admin.pages.structureTitle',
      route: '/content/structure',
      permission: 'navigation.write',
      permissionV4: 'structure.read',
    },
  ],
});

export const registration = { order: 10, module: contentModule };
