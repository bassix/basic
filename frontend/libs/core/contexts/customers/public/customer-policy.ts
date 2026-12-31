import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SiteApi, type SitePublic } from '@basic/api';
import { DEFAULT_LOCALE, isLocale, pageSegments } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, of } from 'rxjs';

/** A missing or unreadable public policy never opens registration. */
@Injectable({ providedIn: 'root' })
export class CustomerPolicy {
  private readonly api = inject(SiteApi);
  private readonly snapshot = toSignal(this.api.get().pipe(catchError(() => of(null))));
  private readonly refreshed = signal<SitePublic | null | undefined>(undefined);
  private readonly site = computed(() =>
    this.refreshed() === undefined ? this.snapshot() : this.refreshed(),
  );
  private readonly texts = inject(TranslocoService);
  private readonly language = toSignal(this.texts.langChanges$, {
    initialValue: this.texts.getActiveLang(),
  });
  public readonly locale = computed(() => {
    const lang = this.language();
    return isLocale(lang) ? lang : DEFAULT_LOCALE;
  });
  public readonly mainLanguage = computed(() => this.site()?.defaultLocale ?? DEFAULT_LOCALE);
  public readonly loading = computed(() => this.site() === undefined);
  public readonly customersActive = computed(
    () => this.site()?.modules?.includes('customers') === true,
  );
  public readonly mode = computed(() => this.site()?.account?.registration);
  public readonly open = computed(() => this.mode() === 'open');

  public async refresh(): Promise<void> {
    this.refreshed.set(await firstValueFrom(this.api.refresh()).catch(() => null));
  }

  public path(page: string): string {
    return '/' + this.locale() + '/' + pageSegments(page, this.locale()).join('/');
  }
}
