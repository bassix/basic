import { type EnvironmentProviders } from '@angular/core';
import { provideBlockComponents } from '@basic/components';

/**
 * The block components of this project (R-32-04). A build-out registers one per backend block type of
 * `backend/src/Project/` (name `x-<name>`):
 *
 *   export const projectBlockProviders: EnvironmentProviders[] = [
 *     provideBlockComponents({ 'x-hero': { loadComponent: () => import('./hero-block').then(m => m.HeroBlock) } }),
 *   ];
 *
 * Prefer lazy registration for every build-out block to keep the initial bundle small. Even above the fold,
 * the block is rendered into the server HTML before the response is sent.
 *
 * A component takes one `block` input (`BlockComponent`), reads `block.fields` and renders them with design-system
 * parts; see docs/extension-points.md "Block types". `x-demo` is the example of the starter
 * (`backend/src/Project/Content/DemoBlock.php`, shown in the style guide): copy it for the first project type and
 * delete it when the project has its own.
 */
export const projectBlockProviders: EnvironmentProviders[] = [
  provideBlockComponents({
    'x-demo': {
      loadComponent: () => import('./demo-block/demo-block').then(m => m.DemoBlock),
      labelKey: 'project.blocks.demo.label',
      descriptionKey: 'project.blocks.demo.description',
    },
  }),
];
