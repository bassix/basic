import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import {
  type BlockComponent,
  type PublicBlock,
  blockHref,
  blockText,
  isExternalHref,
} from './block';

/** The `quote` block (R-32-02): a quotation, its author and a source link that follows the link rule (R-32-61). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-quote-block',
  styleUrl: './quote-block.scss',
  template: `<figure>
    <blockquote>
      <p>{{ quote() }}</p>
    </blockquote>
    @if (author() || source()) {
      <figcaption>
        {{ author() }}
        @if (source(); as href) {
          <a [href]="href" [attr.rel]="external() ? 'noopener noreferrer' : null">{{ href }}</a>
        }
      </figcaption>
    }
  </figure>`,
})
export class QuoteBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  protected readonly quote = computed(() => blockText(this.block(), 'quote'));
  protected readonly author = computed(() => blockText(this.block(), 'author'));
  protected readonly source = computed(() => blockHref(this.block().fields['source']));
  protected readonly external = computed(() => isExternalHref(this.source()));
}
