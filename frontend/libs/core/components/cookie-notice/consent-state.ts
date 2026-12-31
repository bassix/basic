import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  DestroyRef,
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  REQUEST,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { SiteApi } from '@basic/api';
import { catchError, of } from 'rxjs';

import { consentCookie, readConsent } from './consent-cookie';

/** Only the website opts in; admin previews and synthetic examples keep their established behaviour. */
export const CONSENT_WEBSITE = new InjectionToken<boolean>('CONSENT_WEBSITE', {
  providedIn: 'root',
  factory: () => false,
});

/**
 * Request-local on the server, shared by notice, footer and every video in the browser. No consent API.
 * Website consent is independent of sign-in and requires no account lookup.
 */
@Injectable({ providedIn: 'root' })
export class ConsentState {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly request = inject(REQUEST, { optional: true });
  private readonly website = inject(CONSENT_WEBSITE);
  private readonly site = toSignal(
    this.website
      ? inject(SiteApi)
          .get()
          .pipe(catchError(() => of(null)))
      : of(null),
  );
  private readonly router = inject(Router, { optional: true });
  private readonly path = signal(
    this.router?.currentNavigation()?.finalUrl?.toString() ??
      this.router?.currentNavigation()?.extractedUrl.toString() ??
      this.request?.url ??
      this.router?.url ??
      '',
  );
  private readonly raw = signal(this.read());
  private readonly reopened = signal(false);
  public readonly editing = signal(false);
  public readonly selection = signal(false);
  public readonly policy = computed(() => this.site()?.cookieNotice);
  public readonly enabled = computed(() => this.website && this.policy()?.enabled === true);
  public readonly eligible = computed(
    () => this.enabled() && !/(?:^|\/)styleguide(?:[/?#]|$)/.test(this.path()),
  );
  public readonly choice = computed(() => readConsent(this.raw(), this.policy()?.version ?? ''));
  public readonly external = computed(
    () =>
      !this.website ||
      (this.site() !== undefined && this.site() !== null && !this.enabled()) ||
      this.choice() === true,
  );
  public readonly visible = computed(
    () => this.eligible() && (this.choice() === null || this.reopened()),
  );
  /** A new decision invalidates a one-video permission too, so withdrawal removes every loaded frame. */
  public readonly revision = signal(0);

  constructor() {
    if (!this.website) return;
    const destroy = inject(DestroyRef);
    const subscription = this.router?.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        this.path.set(event.urlAfterRedirects);
        this.sync();
      }
    });
    destroy.onDestroy(() => subscription?.unsubscribe());
    afterNextRender(() => {
      const view = this.document.defaultView;
      const sync = (): void => this.sync();
      view?.addEventListener('focus', sync);
      view?.addEventListener('pageshow', sync);
      this.document.addEventListener('visibilitychange', sync);
      destroy.onDestroy(() => {
        view?.removeEventListener('focus', sync);
        view?.removeEventListener('pageshow', sync);
        this.document.removeEventListener('visibilitychange', sync);
      });
    });
  }

  public open(): void {
    this.sync();
    this.selection.set(this.choice() === true);
    this.editing.set(true);
    this.reopened.set(true);
  }

  public save(external: boolean): void {
    const policy = this.policy();
    if (!this.browser || !this.enabled() || !policy) return;
    const cookie = consentCookie(policy.version, external);
    try {
      this.document.cookie = cookie;
    } catch {
      // Storage can be blocked; this view still honours the choice.
    }
    this.raw.set(cookie);
    this.reopened.set(false);
    this.editing.set(false);
    this.revision.update(value => value + 1);
  }

  public sync(): void {
    const raw = this.read();
    if (readConsent(raw, this.policy()?.version ?? '') !== this.choice()) {
      this.raw.set(raw);
      this.reopened.set(false);
      this.editing.set(false);
      this.selection.set(false);
      this.revision.update(value => value + 1);
    }
  }

  private read(): string {
    try {
      return (this.browser ? this.document.cookie : this.request?.headers.get('cookie')) ?? '';
    } catch {
      return '';
    }
  }
}
