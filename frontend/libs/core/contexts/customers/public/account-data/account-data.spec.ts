import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { Subject, of, throwError } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { fieldLocks, find } from '../../../../testing/dom';
import { useLanguage } from '../../../../testing/texts';
import { CUSTOMER, configureAccount, enter, openAccount } from '../account-testing';

afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

describe('AccountData', () => {
  it('locks the password of the closing dialog until the answer and opens it again', async () => {
    const { data } = configureAccount();
    const answer = new Subject<undefined>();
    data.close.mockReturnValueOnce(answer);
    const { root, quiet, submit } = await openAccount('/en/account/privacy');
    find(root, 'section:nth-child(2) button').click();
    await quiet();
    enter(root, 'bx-account-data input[type=password]', 'my password');
    const sending = submit('dialog form');
    await quiet();
    expect(fieldLocks(find(root, 'dialog form'))).toEqual([true]);
    expect(find<HTMLButtonElement>(root, 'dialog header button').disabled).toBe(true);
    expect(find<HTMLButtonElement>(root, 'dialog .keep button').disabled).toBe(true);

    answer.error(new ApiError(500));
    await sending;
    await quiet();
    expect(fieldLocks(find(root, 'dialog form'))).toEqual([false]);
  });

  it.each([true, false])(
    'reflects Customers availability in the closing note (%s)',
    async active => {
      configureAccount(CUSTOMER, active);
      const { root } = await openAccount('/en/account/privacy');
      expect(root.textContent?.includes('Your account moves to the trash')).toBe(active);
      expect(root.textContent?.includes('Saved addresses are permanently deleted')).toBe(active);
      expect(root.textContent?.includes('Newsletter subscriptions and comments')).toBe(active);
    },
  );

  it('saves an indented file using the account language while the page uses another language', async () => {
    const { data } = configureAccount();
    data.export.mockReturnValueOnce(
      of({
        language: 'pl',
        messages: [{ kind: 'account-confirm', sentAt: '2031-03-01T10:00:00+00:00' }],
      }),
    );
    const { root, quiet } = await openAccount('/en/account/privacy');
    await useLanguage('de');
    await quiet();
    const view = document.defaultView;
    if (view === null) throw new Error('Missing test browser');
    let saved: Blob | undefined;
    view.URL.createObjectURL = jest.fn((blob: Blob) => {
      saved = blob;
      return 'blob:localized-account';
    });
    view.URL.revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    find(root, 'section button').click();
    await quiet();
    const blob = saved;
    if (blob === undefined) throw new Error('Missing download');
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    expect(content).toContain('\n  "language": "pl",\n');
    const parsed = JSON.parse(content) as { messages: { kind: string }[] };
    expect(parsed.messages[0]?.kind).toBe('Potwierdzenie konta');
    expect(content).not.toContain('account-confirm');
  });

  it('focuses the safe action, keeps a refused dialog open, clears the password and returns focus on cancel', async () => {
    const { data } = configureAccount();
    data.close.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'password', code: 'invalid' }],
          }),
      ),
    );
    const { root, quiet, submit } = await openAccount('/en/account/privacy');
    expect(
      find(root, '[aria-labelledby=account-close-title] .note').textContent?.replace(/\s+/g, ' '),
    ).toContain('To have your data erased, contact us.');
    const opener = find<HTMLButtonElement>(root, 'section:nth-child(2) button');
    opener.focus();
    opener.click();
    await quiet();
    expect(document.activeElement).toBe(find(root, '.keep button'));
    enter(root, 'bx-account-data input[type=password]', 'wrong password');
    await submit('dialog form');
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(true);
    expect(find<HTMLInputElement>(root, 'bx-account-data input[type=password]').value).toBe('');
    expect(root.textContent).toContain('The current password is not correct.');
    expect(document.activeElement).toBe(find(root, 'bx-account-data input[type=password]'));
    enter(root, 'bx-account-data input[type=password]', 'another password');
    find(root, '.keep button').click();
    await quiet();
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(false);
    expect(root.querySelector('bx-account-data input[type=password]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.click();
    await quiet();
    expect(find<HTMLInputElement>(root, 'bx-account-data input[type=password]').value).toBe('');
  });

  it('announces preparation and the download, retries a failure and releases the temporary object URL', async () => {
    const { data } = configureAccount();
    const pending = new Subject<unknown>();
    data.export.mockReturnValueOnce(pending);
    const { root, quiet } = await openAccount('/en/account/privacy');
    const view = document.defaultView;
    if (view === null) throw new Error('Missing test browser');
    view.URL.createObjectURL = jest.fn(() => 'blob:account-data');
    view.URL.revokeObjectURL = jest.fn();
    let filename = '';
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      filename = this.download;
    });
    find(root, 'section button').click();
    await quiet();
    expect(find(root, '[role=status]').textContent).toContain('Preparing your download…');
    pending.error(new ApiError(503));
    await quiet();
    expect(root.textContent).toContain('Your data could not be downloaded. Please try again.');
    expect(view.URL.createObjectURL).not.toHaveBeenCalled();
    find(root, '.download-error button').click();
    await quiet();
    expect(data.export).toHaveBeenCalledTimes(2);
    expect(filename).toBe('account.json');
    expect(find(root, 'bx-account-data [role=status]').textContent).toContain(
      'Your download has started.',
    );
    expect(view.URL.revokeObjectURL).toHaveBeenCalledWith('blob:account-data');
    expect(root.querySelector('a[download]')).toBeNull();
  });

  it('shows the closed page only after confirmed closing and clears all personal state', async () => {
    const { data } = configureAccount();
    const { root, quiet, submit, router } = await openAccount('/en/account/privacy');
    find(root, 'section:nth-child(2) button').click();
    await quiet();
    enter(root, 'bx-account-data input[type=password]', 'my password');
    await submit('dialog form');
    expect(data.close).toHaveBeenCalledWith('my password');
    expect(router.url).toBe('/en/account/closed');
    expect(find(root, 'h1').textContent).toContain('Your account is closed');
    expect(document.activeElement).toBe(find(root, 'h1'));
    expect(TestBed.inject(AccountState).me()).toBeNull();
    expect(root.innerHTML).not.toContain(CUSTOMER.email);
    expect(root.innerHTML).not.toContain(CUSTOMER.displayName);
  });

  it('discards an export that arrives after the session has ended', async () => {
    const { data } = configureAccount();
    const pending = new Subject<unknown>();
    data.export.mockReturnValueOnce(pending);
    const { root, quiet } = await openAccount('/en/account/privacy');
    const view = document.defaultView;
    if (view === null) throw new Error('Missing test browser');
    view.URL.createObjectURL = jest.fn();
    find(root, 'section button').click();
    TestBed.inject(AccountState).forget();
    pending.next({ email: CUSTOMER.email });
    await quiet();
    expect(view.URL.createObjectURL).not.toHaveBeenCalled();
    expect(root.querySelector('bx-account-data')).toBeNull();
    expect(root.innerHTML).not.toContain(CUSTOMER.email);
  });

  it('clears personal state after a confirmed close even if the destination cannot load', async () => {
    configureAccount();
    const { root, quiet, submit, router, harness } = await openAccount('/en/account/privacy');
    jest.spyOn(router, 'navigateByUrl').mockRejectedValueOnce(new Error('Unavailable page chunk'));
    find(root, 'section:nth-child(2) button').click();
    await quiet();
    enter(root, 'bx-account-data input[type=password]', 'my password');
    await submit('dialog form');
    expect(TestBed.inject(AccountState).me()).toBeNull();
    expect(root.querySelector('bx-account-data')).toBeNull();
    expect(root.innerHTML).not.toContain(CUSTOMER.email);
    expect(root.innerHTML).not.toContain(CUSTOMER.displayName);
    await harness.navigateByUrl('/en/account/closed');
    expect(router.url).toBe('/en/account/sign-in');
    expect(root.querySelector('bx-account-closed')).toBeNull();
  });

  it('clears the customer view while retaining a valid staff session after customer access ends', async () => {
    const mixed = { ...CUSTOMER, profiles: ['ROLE_ADMIN', 'ROLE_CUSTOMER'] as const };
    const { data, sessions } = configureAccount(mixed);
    data.export.mockReturnValueOnce(throwError(() => new ApiError(403)));
    const { root, quiet } = await openAccount('/en/account/privacy');
    sessions.me.mockReturnValueOnce(
      of({ ...mixed, profiles: ['ROLE_ADMIN'], permissions: ['admin.access', 'me.read'] }),
    );
    find(root, 'section button').click();
    await quiet();
    expect(TestBed.inject(AccountState).signedIn()).toBe(true);
    expect(TestBed.inject(AccountState).me()?.profiles).toEqual(['ROLE_ADMIN']);
    expect(root.querySelector('bx-account-data')).toBeNull();
    expect(root.textContent).toContain('You do not have permission to use this section.');
    expect(sessions.logout).not.toHaveBeenCalled();
  });

  it('offers the truthful staff action and preserves the refusal for retry', async () => {
    const { data } = configureAccount({ ...CUSTOMER, profiles: ['ROLE_ADMIN', 'ROLE_CUSTOMER'] });
    data.close.mockReturnValueOnce(throwError(() => new ApiError(503)));
    const { root, quiet, submit } = await openAccount('/en/account/privacy');
    expect(root.textContent).toContain('Your access to the administration stays.');
    expect(root.textContent).toContain('All customer sessions end');
    expect(root.textContent).not.toContain('moves to the trash');
    find(root, 'section:nth-child(2) button').click();
    await quiet();
    enter(root, 'bx-account-data input[type=password]', 'my password');
    await submit('dialog form');
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(true);
    expect(find<HTMLInputElement>(root, 'bx-account-data input[type=password]').value).toBe(
      'my password',
    );
    data.close.mockReturnValueOnce(of(undefined));
    await submit('dialog form');
    expect(find(root, 'h1').textContent).toContain('Your customer access has ended');
    expect(root.textContent).toContain('Your access to the administration stays.');
  });
});
