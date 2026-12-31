import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  EMBED_PLACEHOLDER,
  type BlockSample,
  BlockPreviewFrame,
  BlockSamples,
  Blocks,
  Button,
  ButtonGroup,
  PREVIEW_WIDTHS,
  type PreviewWidth,
  ThemeService,
  injectLocale,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { filter, merge } from 'rxjs';

import { StyleguideSection } from '../section/styleguide-section';
import { ThemeStage } from '../themes/theme-stage';

/** Named CMS specimens share the editor's synthetic catalogue and the public renderer. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BlockPreviewFrame,
    Blocks,
    Button,
    ButtonGroup,
    StyleguideSection,
    ThemeStage,
    TranslocoPipe,
  ],
  providers: [{ provide: EMBED_PLACEHOLDER, useValue: true }, BlockSamples],
  selector: 'bx-styleguide-blocks',
  styleUrl: './styleguide-blocks.scss',
  templateUrl: './styleguide-blocks.html',
})
export class StyleguideBlocks {
  private readonly text = inject(TranslocoService);
  private readonly catalogue = inject(BlockSamples);
  private readonly texts = toSignal(
    merge(
      this.text.langChanges$,
      this.text.events$.pipe(filter(event => event.type === 'translationLoadSuccess')),
    ),
  );
  protected readonly locale = injectLocale();
  protected readonly theme = inject(ThemeService);
  protected readonly schemes = ['light', 'dark'] as const;
  protected readonly previewWidths = PREVIEW_WIDTHS;
  // 390 shows the narrowest layout before a wider preview is selected.
  protected readonly previewWidth = signal<PreviewWidth>(390);
  protected readonly samples = computed(() => {
    this.texts();
    return this.catalogue.samples(this.locale());
  });

  /** The width option: a heading and a gallery on the wide column, a block without the option below them. */
  protected readonly widthExample = computed(() =>
    ['text', 'gallery', 'quote'].flatMap(type => {
      const block = this.samples().find(sample => sample.type === type)?.block;
      if (block === undefined) return [];
      return type === 'quote'
        ? [block]
        : [{ ...block, fields: { ...block.fields, width: 'wide' } }];
    }),
  );
  protected readonly widthCode =
    `<!-- framed: every block takes the column of its width -->\n<bx-blocks [blocks]="[{ type: 'gallery', fields: { width: 'wide', … } }, …]" [framed]="true" />`;

  protected anchor(type: string): string {
    return type === 'text' ? 'blocks' : `blocks-${type}`;
  }

  protected code(sample: BlockSample): string {
    const blocks =
      sample.variants.length === 0
        ? [sample.block]
        : sample.variants.map(variant => ({ ...sample.block, variant }));
    return `// Public projection; each variant uses the same sample.\nconst examples = ${JSON.stringify(blocks, null, 2)};\n<bx-blocks [blocks]="[examples[0]]" />`;
  }
}
