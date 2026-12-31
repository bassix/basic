import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import {
  type BlockComponent,
  type PublicBlock,
  blockImage,
  blockPicture,
  blockText,
} from './block';
import { ImageRatio } from './image-ratio';
import { injectPictureScheme, schemePicture } from './scheme-picture';

/**
 * The `image` block (R-32-02): a figure with the released renditions of the server, their pixel size reserved (no
 * layout shift) and the alt text of the language. A missing or withdrawn image renders nothing, never an error.
 * `variant` is `full` (page width) or `measure` (the width of a text column).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImageRatio],
  selector: 'bx-image-block',
  styleUrl: './image-block.scss',
  template: `@if (image(); as image) {
    <figure [class.measure]="block().variant === 'measure'">
      <picture>
        @for (source of image.sources; track (source.media ?? '') + source.mime) {
          <source [type]="source.mime" [attr.media]="source.media" [srcset]="source.srcset"
            sizes="(min-width: 68rem) 68rem, 100vw" />
        }
        <img [src]="image.url" [alt]="image.alt" [width]="image.width" [height]="image.height"
          [bxImageRatio]="image.ratio" loading="lazy" />
      </picture>
      @if (caption()) {
        <figcaption>{{ caption() }}</figcaption>
      }
    </figure>
  }`,
})
export class ImageBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  private readonly theme = injectPictureScheme();
  protected readonly caption = computed(() => blockText(this.block(), 'caption'));
  protected readonly image = computed(() =>
    schemePicture(
      blockPicture(blockImage(this.block(), 'media'), blockText(this.block(), 'alt')),
      blockPicture(blockImage(this.block(), 'darkMedia'), ''),
      this.theme.choice(),
      this.theme.dark(),
    ),
  );
}
