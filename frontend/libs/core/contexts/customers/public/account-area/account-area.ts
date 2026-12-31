import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { isOriginRefused } from '@basic/api';
import {
  Alert,
  Button,
  ErrorState,
  type NavigationItem,
  Skeleton,
  ToastService,
} from '@basic/components';
import { focusResult } from '@basic/contexts/accounts/forms';
import { accountEntries, PasswordConfirmationDialog } from '@basic/contexts/accounts/shared';
import { AccountLayout } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { CustomerPolicy } from '../customer-policy';

/** The SSR frame stays anonymous. After hydration, access loss immediately removes every personal child view. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccountLayout,
    Alert,
    Button,
    ErrorState,
    PasswordConfirmationDialog,
    RouterOutlet,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-account-area',
  templateUrl: './account-area.html',
  styleUrl: './account-area.scss',
})
export class AccountArea {
  protected readonly account = inject(AccountState);
  protected readonly policy = inject(CustomerPolicy);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly navigationEnd = toSignal(
    this.router.events.pipe(filter(event => event instanceof NavigationEnd)),
  );
  protected readonly section = computed(() => {
    this.navigationEnd();
    return this.route.snapshot.data['section'] as string;
  });
  protected readonly navigation = computed<readonly NavigationItem[]>(() =>
    accountEntries(this.account.me()).map(section => ({
      label: this.texts.translate(section.label, {}, this.policy.locale()),
      href: this.policy.path(section.page),
      current: this.section() === section.id,
    })),
  );
  protected readonly heading = computed(() => {
    this.policy.locale();
    return this.texts.translate('account.area.nav.' + this.section());
  });
  protected readonly breadcrumbs = computed(() => [
    {
      label: this.texts.translate('shell.home', {}, this.policy.locale()),
      href: '/' + this.policy.locale(),
    },
    {
      label: this.texts.translate('account.area.title'),
      href: this.section() === 'profile' ? undefined : this.policy.path('account/profile'),
    },
    ...(this.section() === 'profile' ? [] : [{ label: this.heading() }]),
  ]);

  constructor() {
    if (this.account.ready() && this.account.signedIn()) void this.account.loadAdminAccess();
    afterNextRender(() => {
      if (
        this.router.lastSuccessfulNavigation()?.extras.info !== 'saved-profile-language' &&
        !this.host.ownerDocument.querySelector('bx-account-menu dialog[open]')
      )
        this.focusHeading();
    });
    effect(() => {
      if (this.account.ready() && !this.account.signedIn() && !this.account.failed()) {
        untracked(
          () =>
            void this.router.navigateByUrl(
              this.policy.path('account/sign-in') +
                '?notice=' +
                this.account.endNotice() +
                '&returnTo=' +
                encodeURIComponent(this.router.url),
            ),
        );
      }
    });
  }

  protected async signOut(): Promise<void> {
    try {
      await this.account.signOut();
    } catch (error: unknown) {
      if (isOriginRefused(error)) return;
      this.toasts.show(this.texts.translate('shell.account.signOutFailed'), { kind: 'error' });
    }
  }

  private focusHeading(): void {
    focusResult(this.host, this.destroy, 'h1');
  }
}
