import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The link to the largest image for visitors without JavaScript. A browser with scripting parses the content of
 * `noscript` as text, which differs from the elements the server rendered and fails hydration (NG0500); so this one
 * small component is excluded from hydration and rendered again in the browser, where it stays hidden.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { ngSkipHydration: 'true' },
  imports: [TranslocoPipe],
  selector: 'bx-image-carousel-noscript',
  styleUrl: './image-carousel-noscript.scss',
  template: `<noscript
    ><a [href]="href()">{{ 'imageCarousel.larger' | transloco }}</a></noscript
  >`,
})
export class ImageCarouselNoscript {
  public readonly href = input.required<string>();
}
