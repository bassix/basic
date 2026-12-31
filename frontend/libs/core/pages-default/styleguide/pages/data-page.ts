import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideContact } from '../contact/styleguide-contact';
import { StyleguideContentPage } from '../content-page/styleguide-content-page';
import { StyleguideDisplay } from '../display/styleguide-display';
import { StyleguideContentOptions } from '../examples/styleguide-content-options';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideRichText } from '../rich-text/styleguide-rich-text';
import { StyleguideRank } from '../styleguide-rank/styleguide-rank';
import { StyleguideTrend } from '../styleguide-trend/styleguide-trend';

/** `/:lang/styleguide/components/data`: cards, lists, table, status, formats, chart, ranking, text, page, contact. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StyleguideContact,
    StyleguideContentPage,
    StyleguideContentOptions,
    StyleguideDisplay,
    StyleguideLayout,
    StyleguideRank,
    StyleguideRichText,
    StyleguideTrend,
  ],
  selector: 'bx-styleguide-data-page',
  template: `<bx-styleguide-layout page="data">
    <bx-styleguide-display />
    <bx-styleguide-trend />
    <bx-styleguide-rank />
    <bx-styleguide-rich-text />
    <bx-styleguide-content-page />
    <bx-styleguide-contact />
    <bx-styleguide-content-options />
  </bx-styleguide-layout>`,
})
export class DataPage {}
