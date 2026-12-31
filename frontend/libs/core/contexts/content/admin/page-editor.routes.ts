import type { EnvironmentProviders } from '@angular/core';
import { inject } from '@angular/core';
import { type CanActivateFn, Router, type Routes } from '@angular/router';
import { ModuleState } from '@basic/api';
import { BlockRegistry } from '@basic/components';
import { blogModule } from '@basic/contexts/blog/metadata';
import { adminPage, confirmLeave } from '@basic/features/admin-layout';

const permittedKind: CanActivateFn = route => {
  const active = inject(ModuleState).active(blogModule.id);
  return (
    route.queryParamMap.get('kind') !== 'post' ||
    active ||
    inject(Router).createUrlTree(['/unavailable'], { queryParams: { module: blogModule.id } })
  );
};

export function editorRoutes(projectBlockProviders: readonly EnvironmentProviders[]): {
  PAGE_EDITOR_ROUTES: Routes;
} {
  /**
   * The editor of a Page. Its own lazy chunk carries the project block components (R-32-04), because only the preview
   * of the block editor renders blocks in the admin; the initial bundle of the admin stays as it was.
   */
  const PAGE_EDITOR_ROUTES: Routes = [
    {
      path: '',
      // The registry is root-provided and reads the project components when it is created, so the editor needs its own
      // instance beside them: otherwise the preview would drop every project type.
      providers: [...projectBlockProviders, BlockRegistry],
      children: [
        {
          path: 'new',
          canActivate: [permittedKind],
          loadComponent: () =>
            import('@basic/contexts/blog/admin/blog').then(m => m.AdminBlogEditor),
          canDeactivate: [confirmLeave],
          data: {
            ...adminPage({
              title: 'admin.pages.content',
              layout: 'workspace',
              permission: 'blog.write',
            }),
          },
        },
        {
          path: ':id',
          loadComponent: () =>
            import('@basic/contexts/blog/admin/blog').then(m => m.AdminBlogEditor),
          canDeactivate: [confirmLeave],
          data: {
            ...adminPage({ title: 'admin.pages.content', layout: 'workspace' }),
          },
        },
      ],
    },
  ];

  return { PAGE_EDITOR_ROUTES };
}
