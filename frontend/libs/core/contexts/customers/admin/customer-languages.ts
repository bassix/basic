import { computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { KNOWN_LOCALES } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

/** Keep the language of a customer distinct from the language staff use to read its name. */
export class CustomerLanguages {
  private readonly lang = toSignal(inject(TranslocoService).langChanges$);
  private readonly names = computed(
    () => new Intl.DisplayNames([this.lang() ?? 'en'], { type: 'language' }),
  );
  public readonly options = computed(() =>
    KNOWN_LOCALES.map(value => ({ value, label: this.name(value) })),
  );
  public name(locale: string): string {
    return this.names().of(locale) ?? locale;
  }
}
