import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { RichText } from '../rich-text/rich-text';

import { type BlockComponent, type PublicBlock, blockHtml } from './block';

/** The `text` block (R-32-02): sanitised Markdown HTML in the prose typography of `bx-rich-text`. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText],
  selector: 'bx-text-block',
  template: `<bx-rich-text [html]="html()" [responsiveMedia]="true" />`,
  styles: ':host { display: block; }',
})
export class TextBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  protected readonly html = computed(() => blockHtml(this.block(), 'body'));
}
