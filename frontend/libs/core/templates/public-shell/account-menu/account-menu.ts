import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationSkipped, Router } from '@angular/router';
import { Avatar, Icon, MenuButton, type NavigationItem, UniqueId } from '@basic/components';
import { accountEntries } from '@basic/contexts/accounts/session';
import { type Locale, pageSegments } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { Button } from '../../../components/button/button';
import { Drawer } from '../../../components/drawer/drawer';
import { Navigation } from '../../../components/navigation/navigation';
import { administrationAddress } from '../account-addresses';
import { AccountState } from '../account-state';

/** Signed-in header controls, loaded only after the browser discovers a session. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Avatar, Button, Drawer, Icon, MenuButton, Navigation, NgTemplateOutlet, TranslocoPipe],
  host: { '(click)': 'closeDrawerOnLink($event)' },
  selector: 'bx-account-menu',
  styleUrl: './account-menu.scss',
  templateUrl: './account-menu.html',
})
export class AccountMenu {
  public readonly locale = input.required<Locale>();
  public readonly editHref = input<string | null>(null);
  public readonly compact = input(false, { transform: booleanAttribute });
  public readonly signOutRequested = output<void>();

  protected readonly account = inject(AccountState);
  private readonly transloco = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);
  private focusHeadingOnClose = false;
  protected readonly profile = computed(() => '/admin/profile?lang=' + this.locale());
  protected readonly administration = computed(() => administrationAddress(this.locale()));
  protected readonly drawerOpen = signal(false);
  protected readonly entries = computed(() => {
    const locale = this.locale();
    const translate = (key: string): string => this.transloco.translate(key, {}, locale);
    const links: NavigationItem[] = this.account.permissions().includes('account.access')
      ? accountEntries(this.account.me()).map(section => ({
          label: translate(section.id === 'profile' ? 'account.area.title' : section.label),
          href: '/' + locale + '/' + pageSegments(section.page, locale).join('/'),
        }))
      : [];
    if (this.account.mayEnterAdmin()) {
      links.push({
        label: translate('shell.account.profile'),
        href: this.profile(),
        external: true,
      });
      links.push({
        label: translate('shell.account.administration'),
        href: this.administration(),
        external: true,
        newTab: true,
      });
      if (this.account.permissions().includes('admin.access'))
        links.push({
          label: translate('shell.account.styleGuide'),
          href: '/' + locale + '/styleguide',
          external: true,
          newTab: true,
        });
    }
    return links;
  });
  protected readonly uid = inject(UniqueId).next('bx-account-entry');

  constructor() {
    const router = inject(Router);
    let path = router.url.split(/[?#]/)[0];

    router.events
      .pipe(
        filter(event => event instanceof NavigationEnd || event instanceof NavigationSkipped),
        takeUntilDestroyed(),
      )
      .subscribe(event => {
        const nextPath = router.url.split(/[?#]/)[0];
        const changed = event instanceof NavigationEnd && path !== nextPath;
        this.focusHeadingOnClose = this.drawerOpen() && changed;
        this.drawerOpen.set(false);
        path = nextPath;
      });
  }

  protected drawerClosed(): void {
    if (!this.focusHeadingOnClose) return;
    this.focusHeadingOnClose = false;
    const heading = this.document.querySelector<HTMLElement>('main h1');
    if (heading !== this.document.activeElement) heading?.focus();
  }

  protected closeDrawerOnLink(event: MouseEvent): void {
    // Router links close on navigation completion; native links leave this application or open a new tab.
    if (
      !event.defaultPrevented &&
      event.target instanceof Element &&
      event.target.closest('bx-drawer a') !== null
    )
      this.drawerOpen.set(false);
  }
}
