import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { RichText } from '../rich-text/rich-text';

import {
  type BlockComponent,
  type PublicBlock,
  blockHref,
  blockHtml,
  blockText,
  isExternalHref,
} from './block';

/**
 * The `cta` block (R-32-02): a heading, a short text and one button whose link follows the link rule; without a
 * valid link the label remains as plain text.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText],
  selector: 'bx-cta-block',
  styleUrl: './cta-block.scss',
  host: { '[attr.data-variant]': 'block().variant ?? "primary"' },
  template: `<section>
    <h2>{{ heading() }}</h2>
    @if (html()) {
      <bx-rich-text [html]="html()" />
    }
    @if (href(); as href) {
      <a class="action" [href]="href" [attr.rel]="external(href) ? 'noopener noreferrer' : null">{{
        label()
      }}</a>
    } @else {
      {{ label() }}
    }
  </section>`,
})
export class CtaBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  protected readonly heading = computed(() => blockText(this.block(), 'heading'));
  protected readonly html = computed(() => blockHtml(this.block(), 'text'));
  protected readonly label = computed(() => blockText(this.block(), 'label'));
  protected readonly external = isExternalHref;
  protected readonly href = computed(() => blockHref(this.block().fields['href']));
}
