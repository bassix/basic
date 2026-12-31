import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { isLocale } from '@basic/i18n';

/** A completed unsubscribe survives language switches, never reloads or departure from its task. */
@Injectable({ providedIn: 'root' })
export class UnsubscribeVisit {
  public completed = false;

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe(event => {
        if (!(event instanceof NavigationStart)) return;
        const [, locale, ...parts] = event.url.split(/[?#]/)[0]?.split('/') ?? [];
        if (!isLocale(locale) || parts.join('/') !== 'newsletter/unsubscribe')
          this.completed = false;
      });
  }
}
