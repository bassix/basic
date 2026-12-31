import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { RichText } from '../rich-text/rich-text';

import {
  type BlockComponent,
  type PublicBlock,
  blockHtml,
  blockImage,
  blockPicture,
  blockText,
} from './block';
import { ImageRatio } from './image-ratio';
import { injectPictureScheme, schemePicture } from './scheme-picture';

/**
 * The `textImage` block (R-32-02): Markdown text beside one image; `variant` puts the image on the right or the
 * left, never a style.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, ImageRatio],
  selector: 'bx-text-image-block',
  styleUrl: './text-image-block.scss',
  host: { '[attr.data-variant]': 'block().variant ?? "right"' },
  template: `<div class="text"><bx-rich-text [html]="html()" [responsiveMedia]="true" /></div>
    @if (image(); as image) {
      <picture class="image">
        @for (source of image.sources; track (source.media ?? '') + source.mime) {
          <source [type]="source.mime" [attr.media]="source.media" [srcset]="source.srcset"
            sizes="(min-width: 68rem) 32rem, 100vw" />
        }
        <img [src]="image.url" [alt]="image.alt" [width]="image.width" [height]="image.height"
          [bxImageRatio]="image.ratio" loading="lazy" />
      </picture>
    }`,
})
export class TextImageBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  private readonly theme = injectPictureScheme();
  protected readonly html = computed(() => blockHtml(this.block(), 'body'));
  protected readonly image = computed(() =>
    schemePicture(
      blockPicture(blockImage(this.block(), 'media'), blockText(this.block(), 'alt')),
      blockPicture(blockImage(this.block(), 'darkMedia'), ''),
      this.theme.choice(),
      this.theme.dark(),
    ),
  );
}
