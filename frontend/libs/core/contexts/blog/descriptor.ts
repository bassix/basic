import type { Routes } from '@angular/router';
import type { PlatformBindings } from '@basic/features/admin-layout/admin-modules';

const settings = {
  path: 'content/blog-settings',
  permission: 'settings.content.read',
  title: 'admin.moduleSettings.blog',
} as const;

export const blogModule = {
  routeSlot: 'beforeLegacy',
  platformPages: ({ adminPage, confirmLeave }: PlatformBindings): Routes => [
    {
      path: settings.path,
      pathMatch: 'full',
      loadComponent: () => import('./admin/blog-settings/blog-settings').then(m => m.BlogSettings),
      canDeactivate: [confirmLeave],
      data: adminPage({
        title: settings.title,
        layout: 'form',
        permission: settings.permission,
        module: 'blog',
      }),
    },
  ],
  handbook: 'blog',
  id: 'blog',
  taxonomy: [
    { route: '/content/categories', title: 'admin.pages.area.blogCategories' },
    { route: '/content/tags', title: 'admin.pages.area.blogTags' },
  ],
  taxonomyPages(
    adminPage: PlatformBindings['adminPage'],
    confirmLeave: PlatformBindings['confirmLeave'],
  ): Routes {
    return this.taxonomy.map(({ route, title }) => {
      const path = route.slice('/content/'.length);
      return {
        path,
        loadComponent: () => import('./admin/blog').then(m => m.AdminBlogTaxonomy),
        canDeactivate: [confirmLeave],
        data: {
          ...adminPage({
            title,
            list: true,
            module: this.id,
            layout: 'workspace',
            permission: this.entry.permission,
          }),
          taxonomyKind: path,
        },
      };
    });
  },
  policy: { noMail: true, noErase: true, cascade: 'comments' },
  settings,
  entry: {
    title: 'admin.nav.posts',
    route: '/content/posts',
    permissionV4: 'page.read',
    permission: 'blog.read',
    module: 'blog',
    also: [
      { route: '/content/pages', query: { editorType: 'post' } },
      { route: '/content', query: { kind: 'post' } },
      { route: '/content/tags' },
      { route: '/content/categories' },
    ],
  },
} as const;

export const registration = { order: 10, parent: 'content', module: blogModule };
