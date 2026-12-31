import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError, MeApi } from '@basic/api';
import { of, Subject, throwError } from 'rxjs';

import { AdminSession } from './admin-session';
import { PasswordConfirmation } from './password-confirmation';

function setup(generation = signal(0)): { prompt: PasswordConfirmation; confirm: jest.Mock } {
  const confirm = jest.fn().mockReturnValue(of(undefined));
  TestBed.configureTestingModule({
    providers: [
      { provide: MeApi, useValue: { confirmPassword: confirm } },
      { provide: AdminSession, useValue: { generation } },
    ],
  });
  return { prompt: TestBed.inject(PasswordConfirmation), confirm };
}

describe('PasswordConfirmation', () => {
  it('never replays an action from a session that ended while its password prompt was open', async () => {
    const generation = signal(0);
    const { prompt, confirm } = setup(generation);
    const pending = prompt.request(generation);
    generation.set(1);
    await prompt.confirm();
    await expect(pending).resolves.toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(prompt.password()).toBe('');
  });

  it('shares one prompt, confirms once and immediately clears the password', async () => {
    const { prompt, confirm } = setup();
    const first = prompt.request(() => 0);
    expect(prompt.request(() => 0)).toBe(first);
    prompt.password.set('synthetic password');
    await prompt.confirm();
    await expect(first).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect([prompt.open(), prompt.password(), prompt.busy()]).toEqual([false, '', false]);
  });

  it('keeps a failed attempt open and cancellation never authorizes the waiting action', async () => {
    const { prompt, confirm } = setup();
    confirm.mockReturnValue(throwError(() => new ApiError(429)));
    const pending = prompt.request(() => 0);
    prompt.password.set('synthetic password');
    await prompt.confirm();
    expect([prompt.open(), prompt.failed()]).toEqual([true, true]);
    prompt.cancel();
    await expect(pending).resolves.toBe(false);
    expect(prompt.password()).toBe('');
  });

  it('never lets an answer for a cancelled prompt authorize a later one', async () => {
    const { prompt, confirm } = setup();
    const delayed = new Subject<void>();
    confirm.mockReturnValue(delayed);
    const first = prompt.request(() => 0);
    const sending = prompt.confirm();
    prompt.cancel();
    const next = prompt.request(() => 0);
    delayed.next();
    await sending;
    await expect(first).resolves.toBe(false);
    expect(prompt.open()).toBe(true);
    prompt.cancel();
    await expect(next).resolves.toBe(false);
  });
});
