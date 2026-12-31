import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type BlockImage, ImageCarousel } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideMotion } from '../motion/motion';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

/** Self-contained public rendition fixtures: no media lookup and no dependency on seeded commerce data. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImageCarousel, StyleguideLayout, StyleguideMotion, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-media',
  styleUrl: './styleguide-media.scss',
  templateUrl: './styleguide-media.html',
})
export class StyleguideMedia {
  protected readonly code =
    '<bx-image-carousel [images]="images" label="Example images" [(index)]="index" />';
  private readonly texts = inject(TranslocoService);
  private readonly alt = toSignal(
    this.texts.selectTranslate<string>(
      'imageCarousel.alt',
      { position: '{{position}}' },
      STYLEGUIDE_SCOPE,
    ),
  );
  protected readonly fixtures = computed(() => {
    const alt = this.alt() ?? '';
    const samples = [
      { url: '/assets/block-samples/carousel-chair.svg', width: 800, height: 800 },
      { url: '/assets/block-samples/carousel-workbench.svg', width: 1600, height: 900 },
      { url: '/assets/block-samples/carousel-entrance.svg', width: 800, height: 1200 },
    ] as const;
    const image = (index: number): BlockImage => {
      const sample = samples[index % samples.length] ?? samples[0];
      return {
        alt: alt.replace('{{position}}', String(index + 1)),
        variants: [
          {
            ...sample,
            mime: 'image/svg+xml',
          },
        ],
      };
    };
    const five = Array.from({ length: 5 }, (_, index) => image(index));
    const failed = {
      ...image(1),
      variants: [
        // Invalid content exercises the native error event without a missing-resource request or console 404.
        { url: 'data:image/svg+xml,broken', width: 800, height: 800, mime: 'image/svg+xml' },
      ],
    };
    return [
      { key: 'one', images: [image(0)] },
      { key: 'five', images: five },
      { key: 'forty', images: Array.from({ length: 40 }, (_, index) => image(index)) },
      { key: 'failed', images: [failed, image(0)] },
    ];
  });
}
