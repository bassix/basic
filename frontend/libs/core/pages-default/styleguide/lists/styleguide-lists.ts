import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';

/** Basics: nested lists, ordered lists with a start value and definition lists (R-22-03). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-lists',
  styleUrl: './styleguide-lists.scss',
  templateUrl: './styleguide-lists.html',
})
export class StyleguideLists {
  protected readonly items = [1, 2, 3];
  protected readonly listCode = `<ul><li>Item<ul><li>Nested item</li></ul></li></ul>
<ol start="3"><li>Third step</li></ol>
<dl><dt>Term</dt><dd>Description</dd></dl>`;
}
