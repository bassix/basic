import { Directive, input } from '@angular/core';

/** Paired artworks reserve the light image's ratio; the dimensions are content data, not a design token. */
@Directive({
  selector: 'img[bxImageRatio]',
  host: {
    '[class.scheme-image]': 'bxImageRatio() !== undefined',
    '[style.--bx-image-ratio]': 'bxImageRatio() ?? null',
  },
})
export class ImageRatio {
  public readonly bxImageRatio = input<string>();
}
