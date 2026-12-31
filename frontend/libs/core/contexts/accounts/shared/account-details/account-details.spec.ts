import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, Subject, throwError } from 'rxjs';

import { fieldLocks, find, frame } from '../../../../testing/dom';
import { CUSTOMER, configureAccount, enter, openAccount } from '../account-testing';
import { ProfileEditing } from '../profile-editing';

describe('AccountDetails', () => {
  it('locks the language choice until the answer and keeps it after a failure', async () => {
    const { api } = configureAccount();
    const answer = new Subject<typeof CUSTOMER>();
    api.update.mockReturnValueOnce(answer);
    const { root, submit, quiet } = await openAccount();
    find(root, '.change-language button').click();
    await quiet();
    enter(root, 'select', 'de');
    const sending = submit('section:has(select) form');
    await quiet();
    expect(fieldLocks(find(root, 'section:has(select) form'))).toEqual([true]);

    answer.error(new ApiError(500));
    await sending;
    await quiet();
    expect(fieldLocks(find(root, 'section:has(select) form'))).toEqual([false]);
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('de');
  });

  it('omits unavailable editing actions for a read-only account', async () => {
    configureAccount({ ...CUSTOMER, permissions: ['account.access', 'me.read'] });
    const { root } = await openAccount();
    expect(find<HTMLInputElement>(root, 'input[name=name]').readOnly).toBe(true);
    expect(root.querySelector('.change-password, .change-email, .change-language')).toBeNull();
  });

  it('leaves an origin refusal to the page and keeps the account open', async () => {
    const { api } = configureAccount();
    api.update.mockReturnValueOnce(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    const { root, submit, router } = await openAccount('/en/account/profile');
    enter(root, 'input[autocomplete="name"]', 'New display name');
    await submit();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(router.url).toBe('/en/account/profile');
  });

  it('hides the language hint while saving and restores it if the draft survives', async () => {
    const { api } = configureAccount();
    const pending = new Subject<typeof CUSTOMER>();
    api.update.mockReturnValueOnce(pending);
    const { root, submit, quiet } = await openAccount();
    const editing = TestBed.inject(ProfileEditing);
    enter(root, 'input[autocomplete="name"]', 'New display name');
    await quiet();
    expect(editing.blocked()).toBe(true);
    await submit();
    expect(editing.blocked()).toBe(false);
    pending.error(new ApiError(500));
    await quiet();
    expect(editing.blocked()).toBe(true);
  });

  it('saves the displayed version and applies the saved language', async () => {
    const { api } = configureAccount();
    const { root, router, submit, quiet } = await openAccount();
    await firstValueFrom(TestBed.inject(TranslocoService).load('de'));
    enter(root, 'input[autocomplete="name"]', '  Ada L.  ');
    await quiet();
    expect(find<HTMLButtonElement>(root, '.change-language button').disabled).toBe(true);
    await submit();
    expect(api.update).toHaveBeenCalledWith({ displayName: 'Ada L.', version: CUSTOMER.version });
    expect(
      TestBed.inject(ToastService)
        .toasts()
        .map(t => t.message),
    ).toContain('Your name has been saved.');
    find(root, '.change-language button').click();
    await quiet();
    enter(root, 'select', 'de');
    await submit('section:has(select) form');
    expect(api.update).toHaveBeenLastCalledWith({
      locale: 'de',
      localeChosen: true,
      version: 'version-two',
    });
    expect(router.url).toBe('/de/konto/profil');
    expect(root.querySelector('bx-account-details')).toBeNull();
    expect(
      TestBed.inject(ToastService)
        .toasts()
        .map(t => t.message),
    ).toContain('Ihre Sprache wurde gespeichert.');
  });

  it('keeps unsaved details when leaving is cancelled and discards only after confirmation', async () => {
    configureAccount();
    const { root, harness, router } = await openAccount('/en/account/profile');
    enter(root, 'input[autocomplete="name"]', 'Draft name');
    const navigation = harness.navigateByUrl('/en/account/security');
    await frame();
    harness.fixture.detectChanges();
    find(document.body, 'bx-dialog bx-button[variant="secondary"] button').click();
    await navigation;
    expect(router.url).toBe('/en/account/profile');
    expect(find<HTMLInputElement>(root, 'input[autocomplete="name"]').value).toBe('Draft name');
    const leaving = harness.navigateByUrl('/en/account/security');
    await frame();
    harness.fixture.detectChanges();
    find(document.body, 'bx-dialog bx-button[variant="danger"] button').click();
    await leaving;
    expect(router.url).toBe('/en/account/security');
  });

  it('refuses long names locally, requires reload after a version conflict and asks before it', async () => {
    const { api } = configureAccount();
    const { root, submit, quiet, harness } = await openAccount('/en/account/profile');
    enter(root, 'input[autocomplete="name"]', 'x'.repeat(101));
    await submit();
    expect(api.update).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(find(root, 'input[autocomplete="name"]'));
    enter(root, 'input[autocomplete="name"]', 'Changed');
    api.update.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'version_conflict' })),
    );
    await submit();
    expect(root.textContent).toContain('Your account changed elsewhere.');
    expect(find<HTMLButtonElement>(root, 'button[type="submit"]').disabled).toBe(true);
    const reload = async (answer: string): Promise<void> => {
      find(root, '.outcome button').click();
      await frame();
      harness.fixture.detectChanges();
      find(root, 'dialog[open] bx-button[variant="' + answer + '"] button').click();
      await quiet();
    };
    await reload('secondary');
    expect(find<HTMLInputElement>(root, 'input[autocomplete="name"]').value).toBe('Changed');
    expect(root.textContent).toContain('Your account changed elsewhere.');
    await reload('danger');
    expect(find<HTMLInputElement>(root, 'input[autocomplete="name"]').value).toBe(
      CUSTOMER.displayName,
    );
    expect(root.textContent).not.toContain('Your account changed elsewhere.');
  });
});
