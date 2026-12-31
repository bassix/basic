import { DOCUMENT } from '@angular/common';
import { Injectable, type Signal, computed, inject, signal } from '@angular/core';
import { DEFAULT_LOCALE, type Locale, isKnownLocale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { ADMIN_LOCALE_KEY, requestedAdminLocale, resolveAdminLocale } from './admin-locale';

/**
 * The language of the admin (R-32-03): one language with the website. At start it is the website's language that every
 * link of the website hands over as `?lang=` (R-32-16), else the remembered choice in `localStorage`, else the browser
 * languages; the language menu switches it. `?lang=` and the menu remember the choice. After login the account decides
 * only when the person fixed the language in the profile (R-32-33); otherwise the website's language stays.
 */
@Injectable({ providedIn: 'root' })
export class AdminLanguage {
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly current = signal<Locale>(DEFAULT_LOCALE);
  /** Counts the activations; an activation that a newer one has overtaken while its texts load is dropped. */
  private latest = 0;
  /** The language was handed over by the website or chosen in this browser, not only guessed from the browser. */
  private given = false;

  public readonly locale: Signal<Locale> = this.current.asReadonly();
  /**
   * The website in the language of the page, for a plain `href`: the website is another app, and an absolute path is
   * neither resolved against the base `/admin/` nor taken over by the router.
   */
  public readonly website: Signal<string> = computed(() => `/${this.current()}`);

  /** Activates the start language; the app initializer waits for it, so the first render is in that language. */
  public init(): Promise<void> {
    const view = this.document.defaultView;
    const requested = view ? requestedAdminLocale(view.location) : null;

    if (view && requested !== null) {
      // taken over and remembered: the address no longer carries it, so a reload keeps a later choice of the menu
      const address = new URL(view.location.href);

      address.searchParams.delete('lang');
      view.history.replaceState(
        view.history.state,
        '',
        address.pathname + address.search + address.hash,
      );

      return this.choose(requested);
    }

    const stored = this.storage(store => store.getItem(ADMIN_LOCALE_KEY));

    this.given = isKnownLocale(stored);

    return this.apply(resolveAdminLocale(stored, view?.navigator.languages ?? []));
  }

  /** A manual choice or the website's language: remembered, then activated. */
  public choose(locale: Locale): Promise<void> {
    this.given = true;
    this.storage(store => store.setItem(ADMIN_LOCALE_KEY, locale));

    return this.apply(locale);
  }

  /** The language of the signed-in account (`User.locale`, R-32-33): activated, the stored choice stays as it was. */
  public follow(locale: Locale): Promise<void> {
    return this.apply(locale);
  }

  /**
   * The account after sign-in, a restored session or a profile change (R-32-33): a language fixed in the profile wins;
   * otherwise the admin keeps the language the website handed over or this browser remembers, and takes the account's
   * only when there is neither.
   */
  public followAccount(locale: Locale, chosen: boolean): Promise<void> {
    return chosen || !this.given ? this.apply(locale) : Promise.resolve();
  }

  private async apply(locale: Locale): Promise<void> {
    const ticket = ++this.latest;

    await firstValueFrom(this.transloco.load(locale));

    if (ticket !== this.latest) {
      return;
    }

    this.transloco.setActiveLang(locale);
    this.document.documentElement.setAttribute('lang', locale);
    this.current.set(locale);
  }

  /** Storage access; blocked storage (privacy setting, sandbox) counts as no choice and keeps the choice in memory. */
  private storage<T>(use: (store: Storage) => T): T | null {
    try {
      const store = this.document.defaultView?.localStorage;

      return store ? use(store) : null;
    } catch {
      return null;
    }
  }
}
