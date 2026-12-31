import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideNavigation } from '../navigation/styleguide-navigation';

/**
 * `/:lang/styleguide/components/navigation`: site navigation, breadcrumbs, pagination, tabs, accordion, language and
 * header menus, skip link.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideLayout, StyleguideNavigation],
  selector: 'bx-styleguide-navigation-page',
  template: `<bx-styleguide-layout page="navigation">
    @defer (on idle; hydrate on interaction) {
      <bx-styleguide-navigation />
    }
  </bx-styleguide-layout>`,
})
export class NavigationPage {}
