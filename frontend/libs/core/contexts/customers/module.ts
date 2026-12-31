import { inject } from '@angular/core';
import {
  type CanActivateFn,
  type CanDeactivateFn,
  RedirectCommand,
  Router,
  type Routes,
} from '@angular/router';
import { AuthApi, HttpAuthApi, publicModuleActive } from '@basic/api';
import { type AccountDetails, loadAccountDetails } from '@basic/contexts/accounts/forms';
import { ACCOUNT_SECTIONS, accountPage } from '@basic/contexts/accounts/session';
import { slugOfLanguage } from '@basic/contexts/website';
import {
  ACCOUNT_REDIRECTS,
  accountDestination,
  isLocale,
  LEGACY_ACCOUNT_ROOTS,
  migratedAccountPath,
  pagePaths,
} from '@basic/i18n';

import { AccountState } from '../../templates/public-shell/account-state';

import { CloseReceipt } from './public/close-receipt';
import { CustomerPolicy } from './public/customer-policy';

const justClosed: CanActivateFn = () =>
  inject(CloseReceipt).enter() ||
  inject(Router).parseUrl(inject(CustomerPolicy).path('account/sign-in'));

/** Only explicit account paths choose the focused frame; an empty group would swallow the home route. */
const leaveDetails: CanDeactivateFn<AccountDetails> = page =>
  inject(AccountState).me() === null || (page?.canLeave() ?? true);
const providers = [{ provide: AuthApi, useClass: HttpAuthApi }];
function redirectAccount(target?: string): CanActivateFn {
  return (route, state) => {
    const locale = route.parent?.paramMap.get('lang') ?? route.paramMap.get('lang');
    if (!isLocale(locale)) return false;
    const path =
      target === undefined ? migratedAccountPath(state.url) : accountDestination(target, locale);
    return (
      path !== null && new RedirectCommand(inject(Router).parseUrl(path), { replaceUrl: true })
    );
  };
}

export const customerAccountRoutes: Routes = [
  {
    matcher: segments =>
      Object.values(LEGACY_ACCOUNT_ROOTS).includes(segments[0]?.path ?? '')
        ? { consumed: segments }
        : null,
    canActivate: [redirectAccount()],
    children: [],
  },
  ...Object.entries(ACCOUNT_REDIRECTS).flatMap(([page, target]) =>
    pagePaths(page).map(path => ({
      path,
      pathMatch: 'full' as const,
      canActivate: [redirectAccount(target)],
      children: [],
    })),
  ),
  ...([...ACCOUNT_SECTIONS, 'addresses'] as const).flatMap(section =>
    pagePaths(accountPage(section)).map(path => ({
      path,
      providers,
      pathMatch: 'full' as const,
      ...(section === 'addresses' ? { canMatch: [publicModuleActive('customers')] } : {}),
      canActivate: [slugOfLanguage],
      data: { section, seo: { titleKey: 'account.area.titles.' + section, indexable: false } },
      loadComponent: () => import('./public/account-area/account-area').then(m => m.AccountArea),
      children: [
        {
          path: '',
          ...(section === 'profile' || section === 'addresses'
            ? { canDeactivate: [leaveDetails] }
            : {}),
          loadComponent: () =>
            section === 'addresses'
              ? import('./public/addresses/addresses').then(m => m.Addresses)
              : section === 'profile'
                ? loadAccountDetails()
                : section === 'security'
                  ? import('./public/account-security/account-security').then(
                      m => m.AccountSecurity,
                    )
                  : import('./public/account-data/account-data').then(m => m.AccountData),
        },
      ],
    })),
  ),
  ...pagePaths('account/closed').map(path => ({
    path,
    providers,
    canActivate: [slugOfLanguage, justClosed],
    data: {
      frame: 'focused',
      seo: { titleKey: 'account.closed.title', indexable: false },
    },
    loadComponent: () =>
      import('./public/account-closed/account-closed').then(m => m.AccountClosed),
  })),
  ...pagePaths('account/confirm-email').map(path => ({
    path,
    providers,
    canActivate: [slugOfLanguage],
    data: {
      frame: 'focused',
      secretQueryParams: ['token'],
      seo: { titleKey: 'account.link.email.title', indexable: false },
    },
    loadComponent: () =>
      import('./public/customer-email-confirm/customer-email-confirm').then(
        m => m.CustomerEmailConfirm,
      ),
  })),
  ...(['sign-in', 'register', 'confirm', 'forgot', 'reset', 'invite'] as const).flatMap(page =>
    pagePaths('account/' + page).map(path => ({
      path,
      providers,
      canActivate: [slugOfLanguage],
      data: {
        frame: 'focused',
        form: page,
        purpose: page === 'confirm' ? 'confirm' : page === 'invite' ? 'invite' : 'reset',
        secretQueryParams: ['confirm', 'reset', 'invite'].includes(page) ? ['token'] : [],
        seo: {
          titleKey:
            page === 'sign-in'
              ? 'auth.login.title'
              : page === 'register'
                ? 'account.register.title'
                : page === 'confirm'
                  ? 'account.link.confirm.title'
                  : page === 'forgot'
                    ? 'auth.forgot.title'
                    : page === 'invite'
                      ? 'auth.link.invite.title'
                      : 'auth.link.reset.title',
          indexable: false,
        },
      },
      loadComponent: () =>
        page === 'sign-in'
          ? import('./public/customer-sign-in/customer-sign-in').then(m => m.CustomerSignIn)
          : page === 'register'
            ? import('./public/customer-register/customer-register').then(m => m.CustomerRegister)
            : page === 'forgot'
              ? import('./public/customer-forgot-password/customer-forgot-password').then(
                  m => m.CustomerForgotPassword,
                )
              : import('./public/customer-set-password/customer-set-password').then(
                  m => m.CustomerSetPassword,
                ),
    })),
  ),
];
