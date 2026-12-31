import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

import { Lightbox, type LightboxItem } from '../lightbox/lightbox';
import { preventLiveDefault } from '../prevent-live-default';

import {
  type BlockComponent,
  type PublicBlock,
  blockItems,
  blockPicture,
  itemImage,
} from './block';
import { ImageRatio } from './image-ratio';
import { injectPictureScheme, schemePicture } from './scheme-picture';

/**
 * The `gallery` block (R-32-02): two to 24 images of the library as a grid or a strip, each with its reserved size,
 * its own alt text and an optional caption of the language. An image that is withdrawn is left out; no image at all
 * renders nothing.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Lightbox, ImageRatio],
  selector: 'bx-gallery-block',
  styleUrl: './gallery-block.scss',
  host: { '[attr.data-variant]': 'block().variant ?? "grid"' },
  template: `@if (pictures().length > 0) {
    <ul class="images">
        @for (picture of pictures(); track $index) {
          <li>
            <figure>
              <a [href]="picture.largest" (click)="open($event, $index)">
              <picture>
                @for (source of picture.sources; track (source.media ?? '') + source.mime) {
                  <source [type]="source.mime" [attr.media]="source.media" [srcset]="source.srcset"
                    sizes="(min-width: 68rem) 22rem, 50vw" />
                }
                <img [src]="picture.url" [alt]="picture.alt" [width]="picture.width" [height]="picture.height"
                  [bxImageRatio]="picture.ratio" loading="lazy" />
              </picture>
              </a>
              @if (picture.caption) {
                <figcaption>{{ picture.caption }}</figcaption>
              }
            </figure>
          </li>
        }
    </ul>
    <bx-lightbox [items]="viewerItems()" [(index)]="viewerIndex" [(open)]="viewerOpen" />
  }`,
})
export class GalleryBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  private readonly theme = injectPictureScheme();
  protected readonly viewerOpen = signal(false);
  protected readonly viewerIndex = signal(0);
  protected readonly viewerItems = computed<readonly LightboxItem[]>(() =>
    this.pictures().map(picture => ({ src: picture.largest, alt: picture.caption || picture.alt })),
  );
  protected readonly pictures = computed(() =>
    blockItems(this.block(), 'images').flatMap(item => {
      const alt = typeof item['alt'] === 'string' ? item['alt'] : '';
      const picture = schemePicture(
        blockPicture(itemImage(item, 'media'), alt),
        blockPicture(itemImage(item, 'darkMedia'), ''),
        this.theme.choice(),
        this.theme.dark(),
      );
      const caption = typeof item['caption'] === 'string' ? item['caption'] : '';

      return picture === null ? [] : [{ ...picture, caption }];
    }),
  );

  /**
   * Every image is a link to its largest rendition, which works without scripts; a plain click opens the viewer
   * (`bx-lightbox`: previous, next, Escape, focus back to the opener). Clicks with a modifier keep the link.
   */
  protected open(event: MouseEvent, index: number): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    preventLiveDefault(event);
    this.viewerIndex.set(index);
    this.viewerOpen.set(true);
  }
}
