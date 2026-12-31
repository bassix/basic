import { Directive, InjectionToken, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { type Locale } from '@basic/i18n';
import { TRANSLOCO_LOADER, type TranslocoLoader, TranslocoService } from '@jsverse/transloco';

/** The app supplies public catalogues without making a core component import project files. */
export const BLOCK_PREVIEW_LOADER = new InjectionToken<TranslocoLoader>('BLOCK_PREVIEW_LOADER');

/** Public text and its language are local to the preview; admin controls keep their own catalogue. */
@Directive({
  selector: '[bxBlockPreviewTexts]',
  exportAs: 'bxBlockPreviewTexts',
  providers: [
    TranslocoService,
    {
      provide: TRANSLOCO_LOADER,
      useFactory: (): TranslocoLoader =>
        inject(BLOCK_PREVIEW_LOADER, { optional: true }) ??
        inject(TRANSLOCO_LOADER, { skipSelf: true }),
    },
  ],
})
export class BlockPreviewTexts {
  public readonly bxBlockPreviewTexts = input.required<Locale>();
  private readonly text = inject(TranslocoService);
  private readonly catalogue = rxResource({
    params: () => this.bxBlockPreviewTexts(),
    stream: ({ params }) => {
      this.text.setActiveLang(params);
      return this.text.load(params);
    },
  });
  public readonly ready = computed(() => this.catalogue.hasValue());
  public readonly failed = computed(() => this.catalogue.error() !== undefined);
}
