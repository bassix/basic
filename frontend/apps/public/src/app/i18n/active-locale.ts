import { Injectable, type Signal, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

/** The active language as a signal, driven by Transloco (switched by the route resolver). */
@Injectable({ providedIn: 'root' })
export class ActiveLocale {
  public readonly locale: Signal<Locale>;

  constructor() {
    const transloco = inject(TranslocoService);
    const lang = toSignal(transloco.langChanges$, { initialValue: transloco.getActiveLang() });

    this.locale = computed(() => {
      const value = lang();

      return isLocale(value) ? value : DEFAULT_LOCALE;
    });
  }
}
