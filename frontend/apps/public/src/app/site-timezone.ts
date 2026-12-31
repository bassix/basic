import {
  type EnvironmentProviders,
  Injectable,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  signal,
} from '@angular/core';
import { SiteApi } from '@basic/api';
import { provideTimezone } from '@basic/components';

/** Per-application state: concurrent SSR requests must never share a mutable timezone. */
@Injectable({ providedIn: 'root' })
class SiteTimezone {
  private readonly site = inject(SiteApi);
  public readonly value = signal<string | undefined>(undefined);

  public init(): void {
    this.site.get().subscribe({
      next: site => this.value.set(site.timezone),
      error: () => this.value.set(undefined),
    });
  }
}

/** Load alongside the page; SSR waits for the bounded HTTP request and components react before HTML is serialized. */
export function provideSiteTimezone(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideAppInitializer(() => inject(SiteTimezone).init()),
    provideTimezone(() => inject(SiteTimezone).value),
  ]);
}
