import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideBlocks } from '../blocks/styleguide-blocks';
import { StyleguideLayout } from '../layout/styleguide-layout';

/** `/:lang/styleguide/components/cms`: the catalogue of public CMS blocks. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideBlocks, StyleguideLayout],
  selector: 'bx-styleguide-cms-page',
  template: '<bx-styleguide-layout page="cms"><bx-styleguide-blocks /></bx-styleguide-layout>',
})
export class CmsPage {}
