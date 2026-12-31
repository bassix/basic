import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { NavigationApi, SiteApi } from '@basic/api';
import { SkipLink, ToastRegion } from '@basic/components';
import { DEFAULT_LOCALE } from '@basic/i18n';
import { LegalLinks, PublicShell, navigationLinks, shellLinks } from '@basic/templates';
import { NAV_ITEMS, SITE_NAME } from '@project/site';
import { catchError, filter, map, of, timeout } from 'rxjs';

import { ActiveLocale } from '../i18n/active-locale';

// Match the existing SSR theme/account/legal budget; a late API must not keep the render alive.
const NAVIGATION_TIMEOUT_MS = 4000;

/**
 * Page of the public app: skip link, the shared public shell around the routed content, and the toast region. The
 * shell sits outside the routed content, so a route change never hides the toggle or resets the theme. Site name,
 * navigation come from the project (`@project/site`), the legal links from the core (`LegalLinks`: the
 * terms only while they are switched on).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PublicShell, RouterOutlet, SkipLink, ToastRegion],
  selector: 'bx-public-layout',
  styleUrl: './public-layout.scss',
  templateUrl: './public-layout.html',
})
export class PublicLayout {
  protected readonly focused = computed(() => {
    this.url();
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild !== null) {
      if (route.data['frame'] === 'focused') return true;
      route = route.firstChild;
    }
    return route.data['frame'] === 'focused';
  });
  protected readonly active = inject(ActiveLocale).locale;
  protected readonly siteName = SITE_NAME;
  protected readonly navItems = NAV_ITEMS;
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  private readonly navigation = toSignal(
    inject(NavigationApi)
      .get()
      .pipe(
        timeout({ first: NAVIGATION_TIMEOUT_MS }),
        catchError(() => of(null)),
      ),
  );
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(
        timeout({ first: NAVIGATION_TIMEOUT_MS }),
        catchError(() => of(null)),
      ),
  );
  protected readonly navigationItems = computed(() => {
    const menu = this.navigation();
    // `undefined`: still loading (an empty row, as server-rendered); `null`: the request failed or the menu is not
    // initialised, so the shell falls back to the project's NAV_ITEMS instead of clearing the row (issue 1235).
    if (menu === undefined) {
      return [];
    }
    return menu?.initialized === true
      ? navigationLinks(
          menu.items,
          this.active(),
          this.site()?.defaultLocale ?? DEFAULT_LOCALE,
          this.url(),
        )
      : null;
  });
  private readonly fallbackLinks = shellLinks(
    () => this.navItems,
    () => this.active(),
  );
  // A failed request (`null`) shows the project links in the footer too; an initialised menu keeps its own footer
  // entries, empty or not, and a pending request an empty row (issue 1235).
  protected readonly footerItems = computed(() => {
    const menu = this.navigation();
    return menu === null
      ? this.fallbackLinks()
      : navigationLinks(
          menu?.footer ?? [],
          this.active(),
          this.site()?.defaultLocale ?? DEFAULT_LOCALE,
          this.url(),
        );
  });
  protected readonly legalLinks = inject(LegalLinks).links;
}
