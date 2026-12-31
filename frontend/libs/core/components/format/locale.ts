import { type Signal, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

/** The active language as a signal; call in an injection context. */
export function injectLocale(): Signal<Locale> {
  const transloco = inject(TranslocoService);
  const lang = toSignal(transloco.langChanges$, { initialValue: transloco.getActiveLang() });

  return computed(() => {
    const value = lang();

    return isLocale(value) ? value : DEFAULT_LOCALE;
  });
}
