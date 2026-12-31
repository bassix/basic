import type { EnvironmentProviders } from '@angular/core';
import { type Routes } from '@angular/router';
import { BlockRegistry } from '@basic/components';
import { confirmLeave } from '@basic/features/admin-layout/leave-guard';

export function editorRoutes(projectBlockProviders: readonly EnvironmentProviders[]): {
  LIST_ROUTES: Routes;
  PAGE_ROUTES: Routes;
  CONTENT_ROUTES: Routes;
} {
  /** Lists need the same label metadata as editors, without resolving any block renderer. */
  const LIST_ROUTES: Routes = [
    {
      path: '',
      providers: [...projectBlockProviders, BlockRegistry],
      loadComponent: () =>
        import('@basic/contexts/content/admin/page-list').then(m => m.AdminPageList),
    },
  ];

  /** V4 editors resolve project blocks locally, behind the same lazy boundary as the v3 editor. */
  const PAGE_ROUTES: Routes = [
    {
      path: '',
      providers: [...projectBlockProviders, BlockRegistry],
      loadComponent: () =>
        import('@basic/contexts/content/admin/content-editor').then(m => m.AdminPageEditorRoute),
      canDeactivate: [confirmLeave],
    },
  ];

  const CONTENT_ROUTES: Routes = [
    {
      path: '',
      providers: [...projectBlockProviders, BlockRegistry],
      loadComponent: () =>
        import('@basic/contexts/content/admin/content-editor').then(m => m.AdminContentDetail),
      canDeactivate: [confirmLeave],
    },
  ];

  return { LIST_ROUTES, PAGE_ROUTES, CONTENT_ROUTES };
}
