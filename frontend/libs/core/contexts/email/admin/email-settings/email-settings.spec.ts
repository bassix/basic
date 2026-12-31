import { TestBed } from '@angular/core/testing';
import { type AdminMe, MailAccountApi } from '@basic/api';
import { FAKE_ADMIN, FakeMailAccountApi, FakeSettingsAdminApi } from '@basic/api/fake';
import { firstValueFrom, of } from 'rxjs';

import { find } from '../../../../testing/dom';
import {
  button,
  control,
  field,
  host,
  renderSettings,
  texts,
  type,
  update,
} from '../../../../testing/settings';

import { EmailSettingsPage } from './email-settings';

const reader = (...permissions: string[]): AdminMe => ({ ...FAKE_ADMIN, permissions });

const render = (account = FAKE_ADMIN): ReturnType<typeof renderSettings> =>
  renderSettings(EmailSettingsPage, 'email/settings', {
    account,
    providers: [{ provide: MailAccountApi, useClass: FakeMailAccountApi }],
  });

describe('EmailSettingsPage', () => {
  it('has the three sections in one navigation under the header of every module', async () => {
    await render();

    expect(find(host, 'bx-module-settings-header').textContent).toContain('Always on');
    expect(texts('.cards > * > h2')).toEqual(['Sender account', 'Incoming mail', 'Sending limit']);
    expect(texts('bx-section-nav nav :is(p, a)')).toEqual([
      'Sender account',
      'Account identity',
      'Outgoing mail (SMTP)',
      'SMTP verification',
      'Send a test message',
      'Sending and reply policy',
      'Signatures by language',
      'Incoming mail',
      'Incoming mail (IMAP)',
      'Verify IMAP and folders',
      'Sent copy',
      'Sending limit',
      'Limit for the whole website',
    ]);
    for (const link of host.querySelectorAll('bx-section-nav a')) {
      const id = link.getAttribute('href')?.split('#')[1] ?? '';
      expect(find(host, `[id="${id}"]`).tagName).toBe('H3');
    }
  });

  it('saves the sending limit alone and leaves the other security settings untouched', async () => {
    const api = await render();
    const patch = jest.spyOn(api, 'patch');

    await type(control('Sent mails per hour'), '0');
    find(host, '#mail-limit').dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }),
    );
    await update();
    expect(patch).not.toHaveBeenCalled();
    expect(field('Sent mails per hour').textContent).toContain('This value is not valid.');

    await type(control('Sent mails per hour'), '40');
    expect(host.querySelectorAll('bx-section-nav [role="img"]')).toHaveLength(1);
    find(host, '#mail-limit').dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }),
    );
    await update();
    expect(patch.mock.calls.map(call => call.slice(0, 3))).toEqual([
      ['security', 'form-protection', { antispam: { budgets: { mailsPerHour: 40 } } }],
    ]);
    expect(host.querySelectorAll('bx-section-nav [role="img"]')).toHaveLength(0);
  });

  it('saves with the keyboard the part that holds the focus when both are changed', async () => {
    // A complete account: an incomplete one shows its missing fields and is not sent.
    const empty = await firstValueFrom(new FakeMailAccountApi().get());
    const access = { host: 'mail.example.test', username: 'info@example.test' };
    const get = jest.spyOn(FakeMailAccountApi.prototype, 'get').mockReturnValue(
      of({
        ...empty,
        fromName: 'Studio',
        smtp: { ...empty.smtp, ...access },
        imap: { ...empty.imap, ...access },
      }),
    );
    const account = jest.spyOn(FakeMailAccountApi.prototype, 'save');
    const limit = jest.spyOn(await render(), 'patch');
    const saved = (): number[] => [account.mock.calls.length, limit.mock.calls.length];
    try {
      for (const [name, expected] of [
        ['Sent mails per hour', [0, 1]],
        ['Sender name', [1, 1]],
      ] as const) {
        await type(control('Sender name'), 'Workshop');
        await type(control('Sent mails per hour'), name === 'Sender name' ? '50' : '40');
        control(name).dispatchEvent(
          new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }),
        );
        await update();
        expect(saved()).toEqual(expected);
      }
    } finally {
      [get, account].forEach(spy => spy.mockRestore());
    }
  });

  it('asks before it drops a changed limit or a changed account', async () => {
    await render();
    const unload = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(unload()).toBe(false);
    await type(control('Sent mails per hour'), '40');
    expect(unload()).toBe(true);
    button('Discard').click();
    await update();
    expect(unload()).toBe(false);
    await type(control('Sender name'), 'Workshop');
    expect(unload()).toBe(true);
  });

  it('answers the leave guard for the limit as well as for the account', async () => {
    await render();
    const fixture = TestBed.createComponent(EmailSettingsPage);
    const settle = async (): Promise<void> => {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
    };
    await settle();
    const page = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.canLeave()).toBe(true);

    for (const selector of ['bx-mail-limit input', 'bx-admin-mail-account input']) {
      const input = find<HTMLInputElement>(page, selector);
      const before = input.value;
      input.value = '7';
      input.dispatchEvent(new Event('input'));
      await settle();
      const answer = fixture.componentInstance.canLeave();
      await settle();
      const dialog = find(page, 'dialog[open]');
      expect(dialog.textContent).toContain('Discard unsaved changes?');
      Array.from(dialog.querySelectorAll('button'))
        .find(item => item.textContent?.trim() === 'Keep editing')
        ?.click();
      expect(await answer).toBe(false);
      input.value = before;
      input.dispatchEvent(new Event('input'));
      await settle();
    }
  });

  it.each([
    ['mail.accounts.read', ['Sender account', 'Incoming mail'], [1, 0]],
    ['settings.security.read', ['Sending limit'], [0, 1]],
  ])('with %s alone shows and reads only its own part', async (right, parts, reads) => {
    const spies = [FakeMailAccountApi, FakeSettingsAdminApi].map(api =>
      jest.spyOn(api.prototype as { get(): unknown }, 'get'),
    );
    try {
      await render(reader('me.read', right));

      expect(texts('.cards > * > h2')).toEqual(parts);
      expect(spies.map(spy => spy.mock.calls.length)).toEqual(reads);
      expect(host.querySelector('bx-section-footer')).toBeNull();
      // A notice puts its text on the page one frame after itself, for screen readers.
      await new Promise(resolve => requestAnimationFrame(resolve));
      await update();
      expect(host.textContent).toContain('You can view these settings but not change them.');
    } finally {
      spies.forEach(spy => spy.mockRestore());
    }
  });
});
