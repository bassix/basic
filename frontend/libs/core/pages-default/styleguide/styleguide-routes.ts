import { type Routes } from '@angular/router';

/**
 * Keep the existing children API used by build-outs. The catalogue has no barrel export:
 * its registry and component imports cross this lazy boundary without relying on tree shaking.
 */
export const styleguideRoutes: Routes = [
  {
    path: '',
    loadChildren: () => import('./styleguide-catalogue').then(module => module.styleguideRoutes),
  },
];
