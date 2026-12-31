import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  booleanAttribute,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { isOriginRefused } from '@basic/api';
import { Icon, ToastService } from '@basic/components';
import { accountDestination, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { administrationSignInAddress, signInAddress } from '../account-addresses';
import { AccountMenu } from '../account-menu/account-menu';
import { AccountState } from '../account-state';

/**
 * The account entry of the website (R-91-05): a link to the sign-in page, in the HTML of the server, so it works
 * without JavaScript; for a signed-in person, once the browser knows, the name with "My account", "Administration" and
 * "Sign out". `compact` is the form of the header bar, a silhouette at the far right that opens a menu; the other form
 * lists the same entries in the menu overlay. Signing out stays on the page and the entry turns back.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountMenu, Icon, NgTemplateOutlet, TranslocoPipe],
  selector: 'bx-account-entry',
  styleUrl: './account-entry.scss',
  templateUrl: './account-entry.html',
})
export class AccountEntry {
  /** Language of the page: sign-in, profile and administration open in it. */
  public readonly locale = input.required<Locale>();
  /** The form of the header bar: a silhouette with a hidden name, a menu for a signed-in person. */
  public readonly editHref = input<string | null>(null);
  public readonly compact = input(false, { transform: booleanAttribute });

  protected readonly account = inject(AccountState);
  protected readonly signIn = computed(() => {
    const active = this.account.customersActive();
    if (active === null) return signInAddress(this.locale());
    return active
      ? accountDestination('account/sign-in', this.locale())
      : administrationSignInAddress(this.locale());
  });
  private readonly injector = inject(Injector);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly link = viewChild<ElementRef<HTMLAnchorElement>>('link');

  protected async signOut(): Promise<void> {
    try {
      await this.account.signOut();
    } catch (error: unknown) {
      if (isOriginRefused(error)) return;
      this.toasts.show(this.transloco.translate('shell.account.signOutFailed'), { kind: 'error' });

      return;
    }

    // the menu button that held focus is gone; the overlay gives focus back by itself
    afterNextRender(() => this.link()?.nativeElement.focus(), { injector: this.injector });
  }
}
