import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { Subject, throwError } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { find } from '../../../../testing/dom';
import { CUSTOMER, configureAccount, openAccount } from '../account-testing';

afterEach(() => document.body.replaceChildren());

describe('AccountArea', () => {
  it('ends the session with the signed-out notice and no remaining account cards', async () => {
    const { sessions } = configureAccount();
    const { root, quiet, router } = await openAccount();
    find(root, '.aside bx-button button').click();
    await quiet();
    expect(sessions.logout).toHaveBeenCalledTimes(1);
    expect(router.parseUrl(router.url).queryParams['notice']).toBe('signedOut');
    expect(root.querySelector('bx-page-card')).toBeNull();
  });
  it('sends an anonymous visitor to sign-in with the requested section', async () => {
    const { sessions } = configureAccount(null);
    const { router, root } = await openAccount('/en/account/security');
    expect(router.parseUrl(router.url).queryParams).toEqual({
      notice: 'account',
      returnTo: '/en/account/security',
    });
    expect(root.textContent).not.toContain(CUSTOMER.email);
    expect(sessions.me).not.toHaveBeenCalled();
  });

  it('shows the signed-in staff identity without Customers', async () => {
    configureAccount(FAKE_ADMIN, false);
    const { root, router } = await openAccount();
    expect(router.url).toBe('/en/account/profile');
    expect(root.textContent).toContain(FAKE_ADMIN.email);
    expect(root.querySelector('bx-page-card')).toBeNull();
  });

  it('retries an unavailable account and immediately clears personal views on session loss', async () => {
    const { sessions } = configureAccount();
    sessions.me.mockReturnValueOnce(throwError(() => new ApiError(503)));
    const { root, quiet } = await openAccount();
    expect(root.textContent).toContain('Your account could not be loaded.');
    find(root, 'bx-error-state button').click();
    await quiet();
    expect(root.textContent).toContain(CUSTOMER.email);
    TestBed.inject(AccountState).forget();
    await quiet();
    expect(root.textContent).not.toContain(CUSTOMER.displayName);
    expect(root.querySelector('bx-page-card')).toBeNull();
  });

  it('ignores a late account answer after sign-out', async () => {
    const { sessions } = configureAccount();
    const delayed = new Subject<typeof CUSTOMER>();
    sessions.me.mockReturnValue(delayed);
    const { root, quiet } = await openAccount();
    TestBed.inject(AccountState).forget();
    delayed.next(CUSTOMER);
    await quiet();
    expect(root.textContent).not.toContain(CUSTOMER.displayName);
  });

  it('renders anonymous skeletons on the server without session or personal requests', async () => {
    const runtime = globalThis as { ngServerMode?: boolean };
    runtime.ngServerMode = true;
    try {
      const { sessions, api } = configureAccount();
      const { root } = await openAccount('/en/account/security');
      expect(root.querySelector('bx-skeleton')).not.toBeNull();
      expect(root.innerHTML).not.toContain(CUSTOMER.email);
      expect(sessions.me).not.toHaveBeenCalled();
      expect(sessions.get).not.toHaveBeenCalled();
      expect(api.devices).not.toHaveBeenCalled();
    } finally {
      delete runtime.ngServerMode;
    }
  });

  it.each([
    ['details', 'profile'],
    ['email', 'profile#email'],
    ['password', 'profile#password'],
    ['your-data', 'privacy'],
  ])('redirects %s without Customers', async (old, target) => {
    configureAccount(CUSTOMER, false);
    const { root, router } = await openAccount('/en/account/' + old);
    expect(router.url).toBe('/en/account/' + target);
    expect(root.querySelector('input[type=password]:not(dialog:not([open]) *)')).toBeNull();
    expect(root.querySelector('bx-not-found-page')).toBeNull();
  });
});
