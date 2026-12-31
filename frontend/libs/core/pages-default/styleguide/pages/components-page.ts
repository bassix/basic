import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideCards } from '../cards/styleguide-cards';
import { StyleguideGuides } from '../guides/styleguide-guides';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideLibrary } from '../library/styleguide-library';
import { STYLEGUIDE_PAGES } from '../styleguide-pages';

import { MediaPickerDemo } from './media-picker-demo';

/**
 * `/:lang/styleguide/components`: the component groups, the library of every component with its group and where it is
 * used, and how to add a component of your own.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MediaPickerDemo,
    StyleguideCards,
    StyleguideGuides,
    StyleguideLayout,
    StyleguideLibrary,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-components-page',
  templateUrl: './components-page.html',
})
export class ComponentsPage {
  protected readonly groups = STYLEGUIDE_PAGES.filter(page => page.parent === 'components');
}
