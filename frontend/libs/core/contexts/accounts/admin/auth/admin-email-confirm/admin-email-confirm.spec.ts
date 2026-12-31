import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminSite } from '@basic/contexts/website/admin/site';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoService } from '@jsverse/transloco';

import { configureAccount, openAccount } from '../../../shared/account-testing';
import { AdminLogin } from '../admin-login';
import { AdminSession } from '../admin-session';
import { guestOnly } from '../guest-guard';

import { AdminEmailConfirm } from './admin-email-confirm';

async function openStaffLink(account: typeof FAKE_ADMIN | null) {
  const { email } = configureAccount(account);
  const update = jest.fn(() => Promise.resolve());
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: signal(account),
          load: () => Promise.resolve(account),
          generation: () => 0,
          update,
        },
      },
      { provide: AdminSite, useValue: { name: signal('Demo') } },
      { provide: AdminLanguage, useValue: { website: signal('/en'), locale: signal('en') } },
    ],
  });
  const catalogue = await import('@basic/i18n/en/admin.json');
  TestBed.inject(TranslocoService).setTranslation({ admin: catalogue.default }, 'en', {
    merge: true,
  });
  const router = TestBed.inject(Router);
  router.resetConfig([
    { path: 'login', component: AdminLogin, canActivate: [guestOnly] },
    { path: 'email', component: AdminEmailConfirm, data: { entry: 'admin' } },
    ...router.config,
  ]);
  const { submit, root } = await openAccount('/email?token=synthetic-staff-token');
  return { email, update, router, submit, root };
}

it('confirms without a session and asks staff to sign in with the new address', async () => {
  const { email, update, router, submit, root } = await openStaffLink(null);
  expect(router.url).toBe('/email');
  expect(root.innerHTML).not.toContain('synthetic-staff-token');
  expect(email.check).toHaveBeenCalledWith(
    'admin',
    expect.objectContaining({ token: 'synthetic-staff-token' }),
  );
  expect(email.confirm).not.toHaveBeenCalled();
  await submit('bx-admin-email-confirm form');
  expect(email.confirm).toHaveBeenCalledWith(
    'admin',
    expect.objectContaining({ token: 'synthetic-staff-token' }),
  );
  expect(update).not.toHaveBeenCalled();
  expect(router.url).toBe('/login?notice=emailChanged');
  expect(root.querySelector('bx-admin-login bx-alert')?.textContent).toContain(
    'Please sign in with the new address.',
  );
  expect(root.innerHTML).not.toContain('synthetic-staff-token');
});

it('refreshes the profile after confirmation with a matching staff session', async () => {
  const { update, router, submit } = await openStaffLink({
    ...FAKE_ADMIN,
    email: 'new@example.invalid',
  });
  await submit('bx-admin-email-confirm form');
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@example.invalid' }));
  expect(router.url).toBe('/profile');
});
