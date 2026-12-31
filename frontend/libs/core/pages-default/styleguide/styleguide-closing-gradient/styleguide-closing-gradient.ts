import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ContactCta, PAGE_FRAME_OPTIONS, type PageFrameOptions } from '@basic/components';

/** The page head and closing band share the checked dark-gradient endpoints. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContactCta],
  providers: [
    {
      provide: PAGE_FRAME_OPTIONS,
      useValue: {
        closing: {
          titleKey: 'page.cta.title',
          textKey: 'page.cta.text',
          tone: 'dark-gradient',
        },
      } satisfies PageFrameOptions,
    },
  ],
  selector: 'bx-styleguide-closing-gradient',
  template: '<bx-contact-cta />',
})
export class StyleguideClosingGradient {}
