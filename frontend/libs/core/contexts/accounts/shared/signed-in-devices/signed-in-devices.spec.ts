import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { of, Subject, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { configureAccount, enter, openAccount } from '../account-testing';
import { PasswordConfirmation } from '../password-confirmation';

describe('SignedInDevices', () => {
  it('holds the confirmation open until the answer', async () => {
    const { api } = configureAccount();
    const answer = new Subject<never>();
    api.endDevice.mockReturnValue(answer);
    const { root, quiet } = await openAccount('/en/account/security');
    find(root, '.device:last-child button').click();
    await quiet();
    find(document.body, 'bx-dialog bx-button[variant="danger"] button').click();
    await quiet();
    const close = (): HTMLButtonElement =>
      find<HTMLButtonElement>(root, 'dialog[open] header button');
    expect(close().disabled).toBe(true);

    answer.error(new ApiError(500));
    await quiet();
    expect(close().disabled).toBe(false);
  });

  it('hides single-page pagination and focuses the next device after ending one', async () => {
    const { api } = configureAccount();
    const devices = Array.from({ length: 5 }, (_, index) => ({
      id: 'device-' + index,
      label: 'Device ' + index,
      current: index === 0,
      createdAt: '2026-11-30T12:00:00Z',
      lastUsedAt: '2026-11-30T12:00:00Z',
      rememberedUntil: null,
    }));
    api.devices
      .mockReturnValueOnce(of({ items: devices, page: 1, pages: 1, total: 5 }))
      .mockReturnValue(
        of({
          items: devices.filter(device => device.id !== 'device-1'),
          page: 1,
          pages: 1,
          total: 4,
        }),
      );
    const { root, quiet } = await openAccount('/en/account/security');
    expect(root.querySelector('bx-signed-in-devices bx-pagination')).toBeNull();
    find(root, '[data-device-id="device-1"] button').click();
    await quiet();
    find(root, 'dialog footer bx-button:last-child button').click();
    await quiet();
    expect(document.activeElement).toBe(root.querySelector('[data-device-id="device-2"] button'));
  });
  it('lists this session and remembered devices and requires confirmation before ending another one', async () => {
    const { api } = configureAccount();
    const { root, quiet } = await openAccount('/en/account/security');
    expect(root.textContent).toContain('This device');
    expect(root.textContent).toContain('Remembered until:');
    find(root, '.device:last-child button').click();
    await quiet();
    expect(api.endDevice).not.toHaveBeenCalled();
    find(document.body, 'bx-dialog bx-button[variant="danger"] button').click();
    await quiet();
    expect(api.endDevice).toHaveBeenCalledWith('elsewhere');
  });

  it('opens the shared remembered-session password prompt and replays only after success', async () => {
    const { api } = configureAccount();
    api.endOtherDevices.mockReturnValueOnce(
      throwError(() => new ApiError(403, { code: 'password_confirmation_required' })),
    );
    const { root, quiet } = await openAccount('/en/account/security');
    find(root, 'bx-signed-in-devices bx-button[variant="secondary"] button').click();
    await quiet();
    find(document.body, 'bx-dialog bx-button[variant="danger"] button').click();
    await quiet();
    const prompt = TestBed.inject(PasswordConfirmation);
    expect(prompt.open()).toBe(true);
    expect(api.endOtherDevices).toHaveBeenCalledTimes(1);
    enter(document.body, 'bx-password-confirmation-dialog input', 'current password');
    find(document.body, 'bx-password-confirmation-dialog form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await quiet();
    expect(api.confirmPassword).toHaveBeenCalledWith('current password');
    expect(api.endOtherDevices).toHaveBeenCalledTimes(2);
    expect(prompt.password()).toBe('');
  });

  it('offers retry on a device load failure and never reuses old rows', async () => {
    const { api } = configureAccount();
    api.devices.mockReturnValueOnce(throwError(() => new ApiError(503)));
    const { root, quiet } = await openAccount('/en/account/security');
    expect(root.textContent).toContain('Devices could not be loaded or changed.');
    expect(root.querySelector('.device')).toBeNull();
    find(root, 'bx-signed-in-devices bx-button[variant="secondary"] button').click();
    await quiet();
    expect(root.querySelectorAll('.device')).toHaveLength(2);
  });
});
