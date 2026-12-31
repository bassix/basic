import { TestBed } from '@angular/core/testing';
import { ApiError, type FormToken } from '@basic/api';
import { LinkMemory } from '@basic/contexts/accounts/forms';
import { of, Subject, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { CUSTOMER, configureAccount, openAccount } from '../account-testing';

describe('CustomerEmailConfirm', () => {
  it('does not open a confirmation form or show a second alert on an origin refusal', async () => {
    const { email } = configureAccount();
    email.check.mockReturnValue(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    const { root } = await openAccount('/en/account/confirm-email?token=synthetic-secret');
    expect(email.check).toHaveBeenCalledTimes(1);
    expect(root.querySelector('form, bx-alert')).toBeNull();
    expect(root.innerHTML).not.toContain('synthetic-secret');
  });

  it('reads and removes the token, checks without redeeming and confirms only on submit', async () => {
    const { email, auth, sessions } = configureAccount();
    sessions.me.mockReturnValue(of({ ...CUSTOMER, email: 'new@example.invalid' }));
    const { root, router, submit } = await openAccount(
      '/en/account/confirm-email?token=synthetic-secret',
    );
    expect(router.url).toBe('/en/account/confirm-email');
    expect(auth.formToken).toHaveBeenCalledWith('email-change', undefined);
    expect(email.check).toHaveBeenCalledWith(
      'account',
      expect.objectContaining({ token: 'synthetic-secret' }),
    );
    expect(root.innerHTML).not.toContain('synthetic-secret');
    expect(root.textContent).toContain('new@example.invalid');
    expect(email.confirm).not.toHaveBeenCalled();
    await submit();
    expect(email.confirm).toHaveBeenCalledTimes(1);
    expect(router.url).toBe('/en/account/profile');
    expect(find(root, '#email + .row span').textContent).toBe('new@example.invalid');
    expect(TestBed.inject(LinkMemory).read('confirm-email', '')).toBe('');
  });

  it('ignores a completed confirmation after departure and preserves the next link', async () => {
    const { email, sessions } = configureAccount();
    const pending = new Subject<void>();
    email.confirm.mockReturnValue(pending);
    const { harness, router, submit, quiet } = await openAccount(
      '/en/account/confirm-email?token=first-link',
    );
    await submit();
    await harness.navigateByUrl('/pl/konto/potwierdz-e-mail?token=second-link');
    await quiet();
    const reads = sessions.me.mock.calls.length;
    pending.next();
    pending.complete();
    await quiet();
    expect(router.url).toBe('/pl/konto/potwierdz-e-mail');
    expect(TestBed.inject(LinkMemory).read('confirm-email', '')).toBe('second-link');
    expect(sessions.me).toHaveBeenCalledTimes(reads);
  });

  it('does not send a check when its form token arrives after departure', async () => {
    const { email, auth } = configureAccount();
    const pending = new Subject<FormToken>();
    auth.formToken.mockReturnValueOnce(pending);
    const { harness, quiet } = await openAccount('/en/account/confirm-email?token=first-link');
    expect(email.check).not.toHaveBeenCalled();
    await harness.navigateByUrl('/en/account/sign-in');
    pending.next({ ts0: 1, ts: 1, nonce: 'synthetic', sig: 'signed' });
    pending.complete();
    await quiet();
    expect(email.check).not.toHaveBeenCalled();
  });

  it('keeps task memory across language switches without a token in a link', async () => {
    const { email } = configureAccount();
    const { harness, router, quiet } = await openAccount(
      '/en/account/confirm-email?token=language-secret',
    );
    await harness.navigateByUrl('/pl/konto/potwierdz-e-mail');
    await quiet();
    expect(email.check).toHaveBeenLastCalledWith(
      'account',
      expect.objectContaining({ token: 'language-secret' }),
    );
    expect(router.url).not.toContain('language-secret');
  });

  it.each([410, 503, 429])(
    'handles check refusal %s without disclosing an address',
    async status => {
      const { email } = configureAccount();
      email.check.mockReturnValueOnce(throwError(() => new ApiError(status)));
      const { root } = await openAccount('/en/account/confirm-email?token=synthetic-secret');
      expect(root.textContent).not.toContain('new@example.invalid');
      expect(root.textContent).toContain(
        status === 410
          ? 'Link invalid or expired'
          : status === 429
            ? 'Too many requests'
            : 'The link could not be checked',
      );
      expect(email.confirm).not.toHaveBeenCalled();
    },
  );

  it('sends an outside-session confirmation to sign-in with its notice', async () => {
    configureAccount(null);
    const { router, submit } = await openAccount(
      '/en/account/confirm-email?token=synthetic-secret',
    );
    await submit();
    expect(router.url).toBe('/en/account/sign-in?notice=emailChanged');
  });

  it('shows a missing link as dead without checking it', async () => {
    const { email } = configureAccount();
    const { root } = await openAccount('/en/account/confirm-email');
    expect(root.textContent).toContain('Link invalid or expired');
    expect(email.check).not.toHaveBeenCalled();
    expect(find(root, 'h1').textContent).toContain('Link invalid or expired');
  });
});
