import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SiteApi } from '@basic/api';
import { ContactCta, injectLocale, injectPageFrame } from '@basic/components';
import { NewsletterSection } from '@basic/contexts/newsletter';
import { GreetingWelcome } from '@basic/features/greeting';
import { localizeSegments } from '@basic/i18n';
import {
  BrandBanner,
  ContentSection,
  FOOTER_OPTIONS,
  Tile,
  TileGrid,
  administrationSignInAddress,
} from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { StatementArt } from './statement-art';

/**
 * Start page of the starter (R-23-14): the brand banner as the demo hero (R-21-40), the welcome section with the
 * greeting, three statements and three tiles. The texts come from `home.*` of the project
 * catalogue (`libs/project/i18n/<locale>/pages.json`). Title and description come from the route
 * data (`data.seo`, apps/public/src/app/seo/page-meta.ts).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ContactCta,
    NewsletterSection,
    BrandBanner,
    ContentSection,
    GreetingWelcome,
    StatementArt,
    Tile,
    TileGrid,
    TranslocoPipe,
  ],
  selector: 'bx-start-page',
  styleUrl: './start-page.scss',
  templateUrl: './start-page.html',
})
export class StartPage {
  protected readonly closing = injectPageFrame().closing;
  protected readonly newsletter = (
    inject(FOOTER_OPTIONS).newsletter?.placements ?? ['home', 'contact']
  ).includes('home');
  /** The statements from top to bottom; the text side alternates. */
  protected readonly statements = [
    { key: 'code', side: 'left' },
    { key: 'languages', side: 'right' },
    { key: 'colors', side: 'left' },
  ] as const;
  protected readonly locale = injectLocale();
  /** The settings every page reads already (one request, handed over by the server render). */
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(catchError(() => of(null))),
  );
  /**
   * Blog opens the public Blog listing of this language and is left out without one (issue 2710); contact opens its
   * page, admin the administration sign-in address.
   */
  protected readonly tiles = computed(() => {
    const locale = this.locale();
    const blog = this.site()?.blog?.paths?.[locale];
    const tiles = [
      { key: 'news', icon: 'inbox', href: blog, external: false },
      { key: 'contact', icon: 'send', href: this.address('contact'), external: false },
      {
        key: 'admin',
        icon: 'check_circle',
        href: administrationSignInAddress(locale),
        external: true,
      },
    ] as const;

    return tiles.filter(tile => tile.href !== undefined);
  });

  /** The address of a page of the site in the language of the page (`/de/kontakt`, issue 423). */
  private address(path: string): string {
    return ['', this.locale(), ...localizeSegments(path.split('/'), this.locale())].join('/');
  }
}
