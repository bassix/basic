import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { isLocale, pagePaths } from '@basic/i18n';

/** An unconsumed link survives a language switch, never a reload or departure from its task. */
@Injectable({ providedIn: 'root' })
export class LinkMemory {
  private current: {
    readonly purpose: string;
    readonly token: string;
    readonly paths: readonly string[];
  } | null = null;

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe(event => {
        if (!(event instanceof NavigationStart) || this.current === null) return;
        const [, locale, ...parts] = event.url.split(/[?#]/)[0]?.split('/') ?? [];
        if (!isLocale(locale) || !this.current.paths.includes(parts.join('/'))) this.current = null;
      });
  }

  /** Other tasks supply their clean paths; customer links use the localized account paths. */
  public read(
    purpose: string,
    token: string,
    paths: readonly string[] = pagePaths('account/' + purpose),
  ): string {
    if (token !== '') this.current = { purpose, token, paths };
    return this.current?.purpose === purpose ? this.current.token : '';
  }

  /** A completed request may consume only the entry it was sent with. */
  public clear(purpose: string, token: string): void {
    if (this.current?.purpose === purpose && this.current.token === token) this.current = null;
  }
}
